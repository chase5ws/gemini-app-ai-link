#!/usr/bin/env node
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { createCtl, withLock } from "./gemini-ctl.mjs";

const { version } = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"));

export function createServer({ ctl = createCtl(), lock = withLock } = {}) {
  const server = new McpServer({ name: "gemini-ctl", version });
  const tool = (name, description, inputSchema, action) =>
    server.registerTool(name, { description, inputSchema }, async (args) => {
      try {
        const text = await lock(() => action(args));
        return { content: [{ type: "text", text }] };
      } catch (e) {
        return { content: [{ type: "text", text: e.message }], isError: true };
      }
    });

  tool("status", "Read the Gemini Mac app state: window, screen, mode, model, busy, draft. Changes nothing.", {},
    () => JSON.stringify(ctl.status()));
  tool("place", "Move the Gemini window to the second screen.", {},
    () => JSON.stringify(ctl.place()));
  tool("new", "Start a new Gemini conversation.", {},
    async () => { await ctl.newChat(); return "已開新對話"; });
  tool("mode", "Switch between chat and task mode (only possible in a new conversation).", { mode: z.enum(["chat", "task"]) },
    async ({ mode }) => { await ctl.mode(mode); return `模式：${mode}`; });
  tool("model", "Switch model: next, prev, or a model name.", { model: z.string().trim().min(1) },
    async ({ model }) => `模型：${await ctl.model(model)}`);
  tool("ask", "Send a message to the current Gemini conversation and return the reply. This sends real content. If it times out after sending, do not resend blindly. Never presses permission/Allow buttons.",
    { text: z.string().trim().min(1), timeout_seconds: z.number().int().min(1).max(600).default(180) },
    ({ text, timeout_seconds }) => ctl.ask(text, { timeoutMs: timeout_seconds * 1000 }));
  tool("open", "Open a conversation by its name (or unique name prefix).", { name: z.string().trim().min(1) },
    ({ name }) => ctl.open(name));
  tool("quota", "Read 5-hour and weekly usage. Opens the settings window, which brings Gemini to the foreground; does nothing unless allow_focus is true. Only set it when the user agreed.",
    { allow_focus: z.boolean().default(false) },
    async ({ allow_focus }) => JSON.stringify(await ctl.quota({ allowFocus: allow_focus })));

  return server;
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await createServer().connect(new StdioServerTransport());
}
