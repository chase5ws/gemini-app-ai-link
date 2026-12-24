#!/usr/bin/env node
import path from "node:path";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { createJobs, view } from "./gemini-jobs.mjs";

export const USAGE = `用法：gapp -p "提示詞" [選項]      在背景用 Gemini App 跑一個新對話並等回覆
  --model <名稱>        Neon、Hydrogen、Carbon、自動…（不給就用目前的）
  --mode chat|task      對話／任務，預設 chat
  --file <路徑>         分享本機檔案，可重複
  --screen main|second  分享整個螢幕的截圖
  --window <App 名稱>   只分享某個視窗的截圖
  --chat <編號>         接續之前的對話
  --no-wait             送出就回傳編號，用來平行跑多個
  --timeout <秒>        預設 300
  --json                輸出 JSON
gapp result <編號> [--timeout 秒]   取回覆
gapp list                          最近的工作
gapp delete <編號>…                 刪除 gapp 自己開的對話（無法復原，刪不到使用者的對話）
gapp status                        目前模型、模式、是否忙碌`;

const OPTIONS = {
  prompt: { type: "string", short: "p" }, model: { type: "string" }, mode: { type: "string" }, file: { type: "string", multiple: true },
  screen: { type: "string" }, window: { type: "string" }, chat: { type: "string" }, "no-wait": { type: "boolean" },
  timeout: { type: "string" }, json: { type: "boolean" }, help: { type: "boolean", short: "h" },
};

export async function main(argv, { jobs, out = (s) => process.stdout.write(`${s}\n`), err = (s) => process.stderr.write(`${s}\n`) } = {}) {
  let parsed;
  try { parsed = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true }); } catch (e) { err(`${e.message}\n${USAGE}`); return 1; }
  const { values: v, positionals: [cmd, arg, ...more] } = parsed;
  if (v.help) { out(USAGE); return 0; }
  const timeoutMs = (Number(v.timeout) || 300) * 1000;
  const show = (job) => {
    const o = view(job);
    if (v.json) out(JSON.stringify(o));
    else if (o.reply) { err(`[${o.model || "?"}｜${o.mode}｜${o.seconds} 秒｜${o.id}]`); out(o.reply); }
    else out(o.id);
    if (!v.json && o.warning) err(o.warning);
    return job.state;
  };
  const finish = (job) => {
    if (show(job) === "done") return 0;
    err(`還沒完成，之後用 gapp result ${job.id} 取回覆（不要重送）`);
    return 5;
  };
  jobs ||= createJobs();
  try {
    if (v.prompt !== undefined && !cmd) {
      const job = await jobs.start({ prompt: v.prompt, model: v.model, mode: v.mode, files: v.file, screen: v.screen, window: v.window, chat: v.chat });
      if (v["no-wait"]) { show(job); return 0; }
      return finish(await jobs.wait(job.id, { timeoutMs }));
    }
    if (cmd === "result" && arg) return finish(await jobs.wait(arg, { timeoutMs }));
    if (cmd === "delete" && arg) {
      const gone = new Set();
      for (const id of [arg, ...more]) if (!gone.has(id)) for (const d of (await jobs.remove(id)).deleted) { gone.add(d); out(`已刪除 ${d}`); }
      return 0;
    }
    if (cmd === "status") { out(JSON.stringify(jobs.status(), null, 2)); return 0; }
    if (cmd === "list") {
      const rows = jobs.list().slice(0, 20);
      out(v.json ? JSON.stringify(rows.map(view)) : rows.map((j) => `${j.id}  ${j.state}  ${j.model || "?"}  ${j.prompt.replace(/\s+/g, " ").slice(0, 50)}`).join("\n") || "沒有工作");
      return 0;
    }
    err(USAGE);
    return 1;
  } catch (e) { err(e.message); return e.exitCode || 2; }
}

if (process.argv[1] && realpathSync(path.resolve(process.argv[1])) === fileURLToPath(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
