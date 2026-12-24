import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createCtl, withLock } from "../scripts/gemini-ctl.mjs";
import { createServer } from "../scripts/mcp.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const FAKE = path.join(root, "test/fake-helper.mjs");
fs.chmodSync(FAKE, 0o755);

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "gctl-"));
const fakeEnv = (dir) => ({ ...process.env, GEMINI_CTL_HELPER: FAKE, GEMINI_CTL_LOCK: path.join(dir, "lock"), FAKE_HELPER_LOG: path.join(dir, "ops") });

async function connect(t, deps) {
  const client = new Client({ name: "test", version: "0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await createServer(deps).connect(b);
  await client.connect(a);
  t.after(() => client.close());
  return (name, args = {}) => client.callTool({ name, arguments: args });
}

test("stdio 伺服器列出八個工具，status 走假 helper", async (t) => {
  const dir = tmp();
  const client = new Client({ name: "test", version: "0" });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(root, "scripts/mcp.mjs")], env: fakeEnv(dir) }));
  t.after(() => client.close());
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((x) => x.name).sort(), ["ask", "mode", "model", "new", "open", "place", "quota", "status"]);
  const res = await client.callTool({ name: "status", arguments: {} });
  assert.equal(JSON.parse(res.content[0].text).mode, "chat");
});

test("quota 預設與 allow_focus: false 只讀取視窗清單，不操作 app", async (t) => {
  const ops = [];
  const call = await connect(t, { ctl: createCtl({ run: (req) => { ops.push(req.op); return { windows: [], screens: [{ x: 0, y: 0, w: 100, h: 100 }] }; } }), lock: (fn) => fn() });
  for (const args of [{}, { allow_focus: false }]) {
    const res = await call("quota", args);
    assert.equal(res.isError, true);
    assert.match(res.content[0].text, /allow_focus/);
  }
  assert.ok(ops.every((op) => op === "info"));
});

test("同時只允許一個操作", async (t) => {
  const file = path.join(tmp(), "lock");
  let release;
  const gate = new Promise((r) => { release = r; });
  let started;
  const running = new Promise((r) => { started = r; });
  const ctl = { ask: async () => { started(); await gate; return "好"; }, status: () => ({}) };
  const call = await connect(t, { ctl, lock: (fn) => withLock(fn, file) });
  const first = call("ask", { text: "測試" });
  await running;
  const second = await call("status");
  assert.equal(second.isError, true);
  assert.match(second.content[0].text, /正在操作/);
  release();
  assert.equal((await first).content[0].text, "好");
  assert.equal((await call("status")).isError, undefined);
});

test("透過 bin 的符號連結執行 CLI", () => {
  const dir = tmp();
  const bin = path.join(dir, "gemini-ctl");
  fs.symlinkSync(path.join(root, "scripts/gemini-ctl.mjs"), bin);
  const out = execFileSync(process.execPath, [bin, "status"], { env: fakeEnv(dir), encoding: "utf8" });
  assert.equal(JSON.parse(out).window, "Gemini - 新對話");
  assert.throws(() => execFileSync(process.execPath, [bin, "quota"], { env: fakeEnv(dir), stdio: "pipe" }), /--allow-focus/);
});
