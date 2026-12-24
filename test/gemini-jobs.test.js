import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { attachments, createCtl, readReply, sidebar } from "../scripts/gemini-ctl.mjs";
import { checkFiles, createJobs, MAX_RUNNING, pickWindow } from "../scripts/gemini-jobs.mjs";
import { main } from "../scripts/gapp.mjs";
import { createHandler, TOOLS } from "../scripts/gemini-mcp.mjs";

const tmp = (t) => {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "gemini-jobs-")));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
};

function fake({ locked = false, neverDone = false } = {}) {
  const f = { chats: [{ id: "user", title: "使用者的對話", selected: true, running: false }], log: [], next: 1 };
  const select = (id) => { f.chats = f.chats.map((c) => ({ ...c, selected: c.id === id })); };
  f.ctl = {
    screenLocked: () => locked, place() {}, chats: () => f.chats, allChats: async () => f.chats,
    status: () => ({ model: "自動", mode: "chat", busy: false }),
    async newChat(o) { f.log.push(["new", o]); select(null); },
    async openId(id) { f.log.push(["open", id]); if (!f.chats.some((c) => c.id === id)) throw Object.assign(new Error("沒有"), { exitCode: 4 }); select(id); },
    async mode(m) { f.log.push(["mode", m]); },
    async model(m) { f.log.push(["model", m]); return m; },
    async attachFiles(files) { f.log.push(["attach", files]); return { restored: true, flashMs: 70 }; },
    async deleteId(id) { f.log.push(["delete", id]); f.chats = f.chats.filter((c) => c.id !== id); },
    screenWindows: () => [{ id: 7, app: "Finder", title: "下載" }],
    async send(p) {
      f.log.push(["send", p]);
      if (!f.chats.some((c) => c.selected)) { const id = `c${f.next++}`; f.chats = [{ id, title: p, selected: true, running: true }, ...f.chats]; }
      return { seen: 0 };
    },
    progress: (p) => ({ busy: false, reply: neverDone ? null : `答：${p}` }),
  };
  f.finish = () => { f.chats = f.chats.map((c) => ({ ...c, running: false })); };
  f.selected = () => f.chats.find((c) => c.selected)?.id;
  return f;
}
const make = (t, f, o = {}) => createJobs({ ctl: f.ctl, lock: async (fn) => fn(), dir: path.join(tmp(t), "jobs"), sleep: async () => {}, launch() {}, ...o });

test("平行：前一個還在跑就能送下一個，各自取回，最後回到使用者的對話", async (t) => {
  const f = fake(), jobs = make(t, f);
  const a = await jobs.start({ prompt: "A", model: "Neon", mode: "task" });
  const b = await jobs.start({ prompt: "B" });
  assert.notEqual(a.chat, b.chat);
  assert.equal(a.model, "Neon");
  assert.equal(b.model, "自動");
  assert.deepEqual(f.log[0], ["new", { whileBusy: true }]);
  assert.equal(f.selected(), "user");
  assert.equal((await jobs.poll(a.id)).state, "running");
  f.finish();
  assert.equal((await jobs.wait(b.id)).reply, "答：B");
  assert.equal((await jobs.wait(a.id)).reply, "答：A");
  assert.equal(f.selected(), "user");
});

test("同時最多五個，螢幕鎖定就不動作", async (t) => {
  const f = fake(), jobs = make(t, f);
  for (let i = 0; i < MAX_RUNNING; i++) await jobs.start({ prompt: `P${i}` });
  await assert.rejects(jobs.start({ prompt: "多的", queueMs: 0 }), /個對話在跑/);
  await assert.rejects(make(t, fake({ locked: true })).start({ prompt: "A" }), /鎖定/);
});

test("接續舊對話不開新對話；沒有回覆時逾時仍可再取", async (t) => {
  const f = fake({ neverDone: true }), jobs = make(t, f);
  const a = await jobs.start({ prompt: "A" });
  f.finish();
  assert.equal((await jobs.wait(a.id, { timeoutMs: 0 })).state, "running");
  f.log.length = 0;
  const b = await jobs.start({ prompt: "再問", chat: a.id });
  assert.equal(b.chat, a.chat);
  assert.ok(!f.log.some(([k]) => k === "new" || k === "mode"));
  await assert.rejects(jobs.start({ prompt: "x", chat: a.id, mode: "task" }), /不能換模式/);
});

test("畫面分享：視窗與螢幕截圖，用完刪掉暫存圖", async (t) => {
  const f = fake(), shots = [];
  const jobs = make(t, f, { shoot: (args, file) => { shots.push([args, file]); fs.writeFileSync(file, "png"); } });
  await jobs.start({ prompt: "看", window: "finder" });
  await jobs.start({ prompt: "看", screen: "second" });
  assert.deepEqual(shots.map((s) => s[0]), [["-o", "-l", "7"], ["-D", "2"]]);
  assert.ok(shots.every((s) => !fs.existsSync(s[1])));
  assert.throws(() => pickWindow([{ id: 1, app: "Safari", title: "" }], "Mail"), /Safari/);
});

test("金鑰、登入資料、資料夾和指向金鑰的捷徑都不分享", (t) => {
  const d = tmp(t);
  fs.mkdirSync(path.join(d, ".ssh"));
  for (const f of ["a.txt", ".env", ".env.local", "server.pem", "id_ed25519", ".ssh/config"]) fs.writeFileSync(path.join(d, f), "x");
  fs.symlinkSync(path.join(d, ".env"), path.join(d, "ok.txt"));
  assert.deepEqual(checkFiles(["a.txt"], d), [path.join(d, "a.txt")]);
  for (const f of [".env", ".env.local", "server.pem", "id_ed25519", ".ssh/config", "ok.txt"]) assert.throws(() => checkFiles([f], d), /不分享/);
  assert.throws(() => checkFiles([".ssh"], d), /資料夾/);
  assert.throws(() => checkFiles(["none"], d), /找不到/);
});

test("側欄狀態、附件上傳中、帶附件的提問都讀得到", () => {
  assert.deepEqual(sidebar([{ id: "sidebar.conversation.c_1", desc: "茶，進行中" }, { id: "sidebar.conversation.c_2", desc: "茶，已有結果", selected: "1" }]).map((c) => [c.id, c.running, c.selected]), [["c_1", true, false], ["c_2", false, true]]);
  const box = (extra) => [{ d: 5, role: "AXScrollArea" }, { d: 6, role: "AXStaticText", value: "a.txt", help: "a.txt" }, ...extra, { d: 5, role: "AXScrollArea" }, { d: 6, role: "AXTextArea" }];
  assert.deepEqual(attachments(box([{ d: 6, role: "AXBusyIndicator", help: "b.png" }])), { names: ["a.txt", "b.png"], uploading: true });
  assert.deepEqual(attachments([{ d: 4, role: "AXScrollArea" }, { d: 5, role: "AXTextArea" }]), { names: [], uploading: false });
  const nodes = [{ d: 8, role: "AXButton", id: "sidebar.conversation.c_1", desc: "暗號？" }, { d: 9, role: "AXButton", desc: "暗號？" }, { d: 10, role: "AXTextArea", value: "blue￼" }, { d: 9, role: "AXGroup" }, { d: 10, role: "AXButton", id: "copy-button" }];
  assert.equal(readReply(nodes, "暗號？"), "blue");
});

test("有沒送出的附件時不開新對話", async () => {
  const nodes = [{ d: 5, role: "AXScrollArea" }, { d: 6, role: "AXStaticText", value: "a", help: "a" }, { d: 5, role: "AXScrollArea" }, { d: 6, role: "AXTextArea" }];
  const run = (r) => r.op === "tree" ? { nodes } : { screens: [{ x: 0, y: 0, w: 100, h: 100 }], windows: [{ title: "Gemini", x: 0, y: 0, w: 10, h: 10 }] };
  await assert.rejects(createCtl({ run }).newChat({ whileBusy: true }), /附件/);
});

test("gapp：等回覆、不等待、逾時代碼與錯誤用法", async () => {
  const job = { id: "aaaaaaaaaa", state: "running", model: "Neon", mode: "chat", files: [], startedAt: 0, prompt: "嗨" };
  const calls = [], out = [], err = [];
  let state = { ...job, state: "done", reply: "好", finishedAt: 1000 };
  const io = { jobs: { start: async (o) => { calls.push(o); return job; }, wait: async () => state, list: () => [job], status: () => ({}) }, out: (s) => out.push(s), err: (s) => err.push(s) };
  assert.equal(await main(["-p", "嗨", "--model", "Neon", "--file", "a", "--file", "b", "--json"], io), 0);
  assert.deepEqual(calls[0].files, ["a", "b"]);
  assert.equal(JSON.parse(out.pop()).reply, "好");
  assert.equal(await main(["-p", "嗨", "--no-wait"], io), 0);
  assert.equal(out.pop(), job.id);
  state = job;
  assert.equal(await main(["result", job.id], io), 5);
  assert.equal(await main(["--nope"], io), 1);
  assert.equal(await main([], io), 1);
});

test("MCP：握手、列工具、呼叫、錯誤不會中斷連線", async () => {
  const job = { id: "aaaaaaaaaa", state: "running", mode: "chat", files: [], startedAt: 0 };
  const handle = createHandler({ start: async () => job, wait: async () => ({ ...job, state: "done", reply: "好" }), list: () => [job], status: () => ({ model: "Neon" }) });
  const call = (name, args) => handle({ id: 1, method: "tools/call", params: { name, arguments: args } });
  assert.equal((await handle({ id: 0, method: "initialize", params: { protocolVersion: "2025-06-18" } })).result.serverInfo.name, "gemini-app");
  assert.equal(await handle({ method: "notifications/initialized" }), null);
  assert.equal((await handle({ id: 1, method: "tools/list" })).result.tools.length, TOOLS.length);
  assert.equal(JSON.parse((await call("gemini_run", { prompt: "嗨" })).result.content[0].text).reply, "好");
  assert.equal(JSON.parse((await call("gemini_run", { prompt: "嗨", wait: false })).result.content[0].text).state, "running");
  assert.equal(JSON.parse((await call("gemini_status")).result.content[0].text).model, "Neon");
  assert.equal((await call("gemini_run", { prompt: "嗨", files: ["a.txt"] })).result.isError, true);
  assert.equal((await call("constructor")).error.code, -32602);
});

test("對話捲到畫面外時先捲過去再按，最後把側欄捲回原位", async () => {
  let scrolled = 0, open = "c_a";
  const log = [];
  const run = (r) => {
    log.push(r);
    if (r.op === "info") return { screens: [{ x: 0, y: 0, w: 100, h: 100 }], windows: [{ title: "Gemini", x: 0, y: 0, w: 10, h: 10 }] };
    if (r.op === "tree") return { nodes: ["c_a", "c_z"].map((id) => ({ d: 9, role: "AXButton", id: `sidebar.conversation.${id}`, desc: id, ...(open === id ? { selected: "1" } : {}) })) };
    if (r.op === "reveal") { const was = scrolled; scrolled = r.value ?? 0.8; return { ok: true, was }; }
    if (r.op === "press") { if (!scrolled) return { error: "press_failed", message: "AXPress error -25202" }; open = "c_z"; return { ok: true }; }
  };
  await createCtl({ run, sleep: async () => {} }).openId("c_z");
  assert.equal(open, "c_z");
  assert.equal(scrolled, 0);
});

test("刪除只動自己開的對話，還在跑的不刪，接續的紀錄一起清掉", async (t) => {
  const f = fake(), jobs = make(t, f);
  const a = await jobs.start({ prompt: "A" });
  await assert.rejects(jobs.remove(a.id), /還在產生/);
  f.finish();
  const b = await jobs.start({ prompt: "B", chat: a.id });
  assert.deepEqual((await jobs.remove(a.id)).deleted.sort(), [a.id, b.id].sort());
  assert.deepEqual(f.chats.map((c) => c.id), ["user"]);
  assert.equal(f.selected(), "user");
  await assert.rejects(jobs.remove("user"), /格式不對/);
  await assert.rejects(jobs.remove("abcdefghij"), /沒有這個工作/);
});

test("刪除途中對話被切走就停手", async () => {
  let selected = "c_1";
  const pressed = [];
  const run = (r) => {
    if (r.op === "info") return { screens: [{ x: 0, y: 0, w: 100, h: 100 }], windows: [{ title: "Gemini", x: 0, y: 0, w: 10, h: 10 }] };
    if (r.op === "press") { pressed.push(r.match); if (r.match.id === "more_button") selected = "c_2"; return { ok: true }; }
    return { nodes: [...["c_1", "c_2"].map((id) => ({ d: 9, role: "AXButton", id: `sidebar.conversation.${id}`, desc: id, ...(selected === id ? { selected: "1" } : {}) })), { d: 3, role: "AXMenuItem", title: "刪除" }, { d: 3, role: "AXButton", title: "刪除" }] };
  };
  await assert.rejects(createCtl({ run, sleep: async () => {} }).deleteId("c_1"), /沒有刪/);
  assert.deepEqual(pressed, [{ id: "more_button" }]);
});
