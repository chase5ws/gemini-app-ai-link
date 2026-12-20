#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseGeminiAppUsage } from "./usage.mjs";

const SOURCE = path.join(path.dirname(fileURLToPath(import.meta.url)), "gemini-ctl.swift");
const MAIN_TITLE = /^Gemini/;
const MODEL_SUFFIX = /，選取模型$|, select model$/i;
const DISCLOSURE = /^(已收合|已展開|Collapsed|Expanded)$/i;
const NOT_REPLY =/^(顯示思路|顯示思考過程|隱藏思路|Show thinking|Hide thinking)$/i;

export const USAGE = `用法：gemini-ctl <子命令>
  status                       視窗、螢幕、模式、模型、是否忙碌
  place                        視窗移到副螢幕
  new                          開新對話
  mode chat|task               切換對話／任務（只有新對話能切）
  model next|prev|<名稱>       切換模型（名稱例：Hydrogen、Neon、Carbon、自動）
  ask <文字> [--timeout 秒]    送到目前對話，回覆印到 stdout
  open <對話名>                開啟側欄或「對話」選單裡的對話
  quota --allow-focus          讀 5 小時／每週用量（開設定視窗會讓 Gemini 跳到前景）`;

export function buildHelper({ source = SOURCE, dir = process.env.GEMINI_CTL_CACHE || path.join(os.homedir(), "Library/Caches/gemini-ctl") } = {}) {
  const hash = crypto.createHash("sha256").update(fs.readFileSync(source)).digest("hex").slice(0, 12);
  const bin = path.join(dir, `gemini-ctl-${hash}`);
  if (!fs.existsSync(bin)) {
    fs.mkdirSync(dir, { recursive: true });
    execFileSync("xcrun", ["swiftc", "-O", source, "-o", bin], { stdio: ["ignore", "ignore", "pipe"], timeout: 180_000 });
  }
  return bin;
}

let helper = "";
function runHelper(req) {
  helper ||= process.env.GEMINI_CTL_HELPER || buildHelper();
  return JSON.parse(execFileSync(helper, [JSON.stringify(req)], { encoding: "utf8", timeout: 60_000, maxBuffer: 32 << 20 }));
}

const fail = (exitCode, message) => Object.assign(new Error(message), { exitCode });

const HINTS = {
  not_trusted: "沒有輔助使用權限：請自己到 系統設定 → 隱私權與安全性 → 輔助使用 打開執行這支指令的程式（這支程式不會代按）",
  not_running: "Gemini app 沒有在執行",
  no_window: "Gemini app 沒有開著的視窗",
};

export function secondScreen(screens) {
  if (!screens || screens.length < 2) throw fail(4, "只有一個螢幕，沒有副螢幕可放 Gemini 視窗");
  return screens[1];
}

const onScreen = (w, s) => w.x + w.w / 2 >= s.x && w.x + w.w / 2 < s.x + s.w && w.y + w.h / 2 >= s.y && w.y + w.h / 2 < s.y + s.h;

const byId = (nodes, id) => nodes.find((n) => n.id === id);
const textArea = (nodes) => nodes.find((n) => n.role === "AXTextArea");
const isBusy = (nodes) => Boolean(byId(nodes, "stop_button"));

export function currentMode(nodes) {
  for (const [mode, id] of [["chat", "chat-input-mode-ask"], ["task", "chat-input-mode-assign"]]) {
    if (byId(nodes, id)?.selected === "1") return mode;
  }
  const desc = textArea(nodes)?.desc || "";
  if (/指派任務|接下來要做什麼|Assign a task/i.test(desc)) return "task";
  if (/問問 Gemini|Ask Gemini/i.test(desc)) return "chat";
  return "unknown";
}

export const currentModel = (nodes) => (byId(nodes, "tab_stop_model_selector")?.desc || "").replace(MODEL_SUFFIX, "");

export function modelChoices(nodes) {
  const at = nodes.findIndex((n) => n.id === "tab_stop_model_selector");
  const out = [];
  for (let i = at + 1; at >= 0 && i < nodes.length && nodes[i].d > nodes[at].d; i++) {
    const n = nodes[i];
    if (n.role === "AXButton" && n.desc && !/^(思考程度|Thinking level)$/i.test(n.desc)) out.push(n.desc);
  }
  return out;
}

export function pickModel(choices, name) {
  const want = name.trim().toLowerCase();
  const keys = choices.map((c) => [c, c.toLowerCase().split("、")]);
  const exact = keys.filter(([, parts]) => parts.includes(want));
  const hit = exact.length ? exact : keys.filter(([, parts]) => parts.some((p) => p.split(" ").includes(want)));
  return hit.length === 1 ? hit[0][0] : null;
}

const squash = (t) => String(t || "").replace(/\s+/g, "");

function promptHeadings(nodes, prompt) {
  const want = squash(prompt);
  return nodes.flatMap((n, i) => {
    if (n.role !== "AXHeading") return [];
    const got = squash(n.desc || n.title || n.value);
    return got && (got === want || (got.length >= 40 && want.startsWith(got.replace(/…$/, "")))) ? [i] : [];
  });
}

function replyText(nodes, start, copy) {
  let bar = copy - 1;
  while (bar > start && nodes[bar].d >= nodes[copy].d) bar--;
  const parts = nodes.slice(start + 1, bar).flatMap((n) => {
    if (n.role === "AXStaticText" && n.value) return [n.value];
    if (n.role === "AXButton" && n.d === nodes[bar].d && n.desc && !NOT_REPLY.test(n.desc) && !DISCLOSURE.test(n.value || "")) return [n.desc];
    return [];
  });
  return parts.join("\n").trimEnd() || null;
}

export function readReply(nodes, prompt) {
  const start = promptHeadings(nodes, prompt).at(-1);
  if (start === undefined) return null;
  const copy = nodes.findIndex((n, i) => i > start && n.id === "copy-button");
  return copy < 0 ? null : replyText(nodes, start, copy);
}

export function readBlocks(nodes) {
  const out = [];
  let start = -1;
  nodes.forEach((n, i) => {
    if (n.role === "AXHeading" && !n.id) start = i;
    else if (n.id === "copy-button" && start >= 0) {
      const q = nodes[start];
      out.push(...[q.desc || q.title || q.value, replyText(nodes, start, i)].filter(Boolean));
      start = -1;
    }
  });
  const composer = nodes.findIndex((n) => n.role === "AXTextArea");
  if (composer >= 0 && start > composer) {
    out.push(...[nodes[start], ...nodes.slice(start + 1).filter((n) => n.role === "AXStaticText")].map((n) => n.desc || n.title || n.value).filter(Boolean));
  }
  return out;
}

const folderChosen = (nodes, name) => nodes.some((n, i) => n.role === "AXButton" && !n.id && n.desc === name && /^(移除|Remove)/i.test(nodes[i - 1]?.desc || ""));

// 任務對話在側欄的名稱會帶狀態字尾（例：「，已有結果」），視窗標題沒有
const titled = (listed, name) => listed === name || listed.startsWith(`${name}，`);

export function pickConversation(nodes, menuTitles, name) {
  const side = nodes.filter((n) => n.id?.startsWith("sidebar.conversation.")).map((n) => ({ title: n.desc || n.title || "", match: { id: n.id } }));
  const menu = menuTitles.filter((t) => t && !/^(近期|查看所有對話|搜尋)$/.test(t)).map((t) => ({ title: t, menu: ["對話", t] }));
  for (const list of [side, menu]) {
    const exact = list.filter((c) => titled(c.title, name));
    const hit = exact.length ? exact : list.filter((c) => c.title.startsWith(name));
    if (hit.length > 1 && !exact.length) throw Object.assign(fail(2, `「${name}」開頭的對話不只一個：${hit.map((c) => c.title).join("、")}`), { reason: "ambiguous" });
    if (hit.length) return hit[0];
  }
  return null;
}

export function createCtl({ run = runHelper, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), now = Date.now } = {}) {
  const call = (req) => {
    const res = run(req);
    if (res.error) throw Object.assign(fail(2, HINTS[res.error] || `操作 Gemini app 失敗（${res.error}）：${res.message}`), { code: res.error });
    return res;
  };
  const tree = (window) => call({ op: "tree", ...(window ? { window } : {}) }).nodes;
  const press = (match, extra = {}) => call({ op: "press", match, ...extra });

  const tryPress = (match) => {
    try { press(match); } catch (e) { if (e.code !== "press_failed") throw e; }
  };

  async function until(check, message, timeoutMs = 6000, pollMs = 300) {
    const end = now() + timeoutMs;
    for (;;) {
      const got = check();
      if (got) return got;
      if (now() >= end) throw fail(5, message);
      await sleep(pollMs);
    }
  }

  function place() {
    const info = call({ op: "info" });
    const screen = secondScreen(info.screens);
    const win = info.windows.find((w) => MAIN_TITLE.test(w.title));
    if (!win) throw fail(2, HINTS.no_window);
    if (onScreen(win, screen)) return win;
    const moved = call({ op: "position", x: screen.x, y: screen.y }).window;
    if (!onScreen(moved, screen)) throw fail(2, `視窗移不到副螢幕（目前 x=${moved.x} y=${moved.y}）`);
    return moved;
  }

  function ready({ draft = true } = {}) {
    place();
    const nodes = tree();
    if (isBusy(nodes)) throw fail(3, "Gemini 正在產生回覆，可能有別的程序在用，這次不動它");
    if (draft && textArea(nodes)?.value) throw fail(3, "Gemini 輸入框裡有沒送出的草稿，這次不動它");
    return nodes;
  }

  return {
    place,

    status() {
      const info = call({ op: "info" });
      const win = info.windows.find((w) => MAIN_TITLE.test(w.title));
      const nodes = win ? tree() : [];
      return {
        window: win?.title || null,
        secondScreen: Boolean(win && info.screens[1] && onScreen(win, info.screens[1])),
        front: info.front,
        mode: currentMode(nodes),
        model: currentModel(nodes) || null,
        busy: isBusy(nodes),
        draft: Boolean(textArea(nodes)?.value),
      };
    },

    async newChat() {
      ready();
      press({ help: "新對話" });
      await until(() => byId(tree(), "chat-input-mode-toggle"), "按了「新對話」但沒有出現新對話畫面");
    },

    async mode(target) {
      const id = { chat: "chat-input-mode-ask", task: "chat-input-mode-assign" }[target];
      if (!id) throw fail(1, "mode 只接受 chat 或 task");
      const nodes = ready();
      if (!byId(nodes, id)) {
        if (currentMode(nodes) === target) return;
        throw fail(4, "這個對話沒有模式切換鈕：先執行 new 再切");
      }
      if (currentMode(nodes) === target) return;
      press({ id });
      await until(() => currentMode(tree()) === target, `按了切換鈕但沒有變成 ${target} 模式`);
    },

    async model(target) {
      const nodes = ready({ draft: false });
      const before = currentModel(nodes);
      const step = { next: "下一個模型", prev: "上一個模型" }[target];
      if (step) {
        call({ op: "menu", path: ["編輯", step] });
        return until(() => { const m = currentModel(tree()); return m !== before && m; }, `按了「${step}」但模型沒變（仍是 ${before}）`);
      }
      let choices = modelChoices(nodes);
      if (!choices.length) {
        press({ id: "tab_stop_model_selector" });
        choices = await until(() => { const c = modelChoices(tree()); return c.length && c; }, "模型清單沒有打開");
      }
      const pick = pickModel(choices, target);
      if (!pick) {
        press({ id: "tab_stop_model_selector" });
        throw fail(1, `沒有唯一符合「${target}」的模型。可選：${choices.join("；")}`);
      }
      press({ name: pick });
      const label = pick.split("、").at(-1).split(" ").at(-1);
      const auto = /^(自動|Auto)/i.test(pick);
      await sleep(500);
      return until(() => { const m = currentModel(tree()); return m && (auto || m.includes(label)) && m; }, `選了「${pick}」但模型顯示沒變`);
    },

    async send(text) {
      if (!text.trim()) throw fail(1, "ask 需要文字");
      const nodes = ready();
      const seen = promptHeadings(nodes, text).length;
      const match = { role: "AXTextArea" };
      const written = call({ op: "set", match, value: text }).value;
      if (written !== text) {
        call({ op: "set", match, value: "" });
        throw fail(2, "寫進輸入框的內容和原文不同，已清掉、沒有送出");
      }
      try {
        await until(() => byId(tree(), "send_button"), "沒有出現送出鈕，已清掉、沒有送出");
      } catch (e) {
        call({ op: "set", match, value: "" });
        throw e;
      }
      tryPress({ id: "send_button" });
      await until(() => { const t = tree(); return !textArea(t)?.value || promptHeadings(t, text).length > seen; }, "按了送出鈕但文字還在輸入框，沒有送出");
      return { seen, nodes };
    },

    progress(text, seen) {
      const nodes = tree();
      const echoed = promptHeadings(nodes, text).length > seen;
      return { nodes, echoed, busy: isBusy(nodes), reply: echoed ? readReply(nodes, text) : null };
    },

    async waitReply(text, seen, { timeoutMs = 180_000, pollMs = 1000 } = {}) {
      let last = null;
      return until(() => {
        const now_ = tree();
        const reply = !isBusy(now_) && promptHeadings(now_, text).length > seen ? readReply(now_, text) : null;
        const done = reply !== null && reply === last;
        last = reply;
        return done && reply;
      }, `等了 ${Math.round(timeoutMs / 1000)} 秒回覆沒有完成（已送出，請勿直接重送）`, timeoutMs, pollMs);
    },

    async ask(text, opts) {
      const { seen } = await this.send(text);
      return this.waitReply(text, seen, opts);
    },

    read(n = 8) {
      return readBlocks(tree()).slice(-n);
    },

    async attachFolder(dir) {
      const name = path.basename(dir);
      const shown = dir.startsWith(`${os.homedir()}/`) ? `~${dir.slice(os.homedir().length)}` : dir;
      const nodes = ready({ draft: false });
      if (folderChosen(nodes, name)) return;
      const button = nodes.find((n) => n.role === "AXButton" && /^(資料夾|Folder)$/i.test(n.desc || ""));
      if (!button) throw fail(4, "輸入框下方沒有「資料夾」按鈕（要在任務模式的新對話）");
      const open = { role: "AXButton", name: button.desc };
      tryPress(open);
      try {
        await until(() => tree().some((n) => n.role === "AXMenuItem" && n.value === shown), `「資料夾」清單裡沒有 ${shown}`);
      } catch (e) {
        tryPress(open);
        throw e;
      }
      tryPress({ role: "AXMenuItem", value: shown });
      await until(() => folderChosen(tree(), name), `選了 ${shown} 但輸入框下方沒有顯示它`);
    },

    async open(name) {
      if (!name.trim()) throw fail(1, "open 需要對話名");
      const nodes = ready();
      const titles = call({ op: "menuList", path: ["對話"] }).items.map((i) => i.title);
      const hit = pickConversation(nodes, titles, name);
      if (!hit) throw Object.assign(fail(4, `側欄和「對話」選單都沒有「${name}」開頭的對話`), { reason: "no_conversation" });
      try {
        if (hit.menu) call({ op: "menu", path: hit.menu });
        else press(hit.match);
      } catch (e) {
        // 側欄對話鈕的 AXPress 會回 -25205 但其實有開，以視窗標題為準
        if (e.code !== "press_failed") throw e;
      }
      await until(() => call({ op: "info" }).windows.some((w) => w.title.startsWith("Gemini - ") && titled(hit.title, w.title.slice("Gemini - ".length))), `按了「${hit.title}」但視窗標題沒有換過去`);
      return hit.title;
    },

    async quota({ allowFocus = false } = {}) {
      if (!allowFocus) throw fail(4, "預設不讀用量：只有設定視窗有數字，而打開它會讓 Gemini 跳到前景。可接受的話加 --allow-focus（MCP：allow_focus: true）");
      const others = () => call({ op: "info" }).windows.filter((w) => w.title && !MAIN_TITLE.test(w.title));
      const screen = secondScreen(call({ op: "info" }).screens);
      let win = others()[0];
      const opened = !win;
      if (opened) {
        call({ op: "menu", path: ["Gemini", "設定"] });
        win = await until(() => others()[0], "設定視窗沒有打開");
      }
      let title = `^${win.title}$`;
      try {
        if (opened) call({ op: "position", window: title, x: screen.x + 200, y: screen.y + 100 });
        call({ op: "selectRow", window: title, match: { name: "用量限制" } });
        return await until(() => {
          const now_ = others()[0];
          if (!now_) return null;
          title = `^${now_.title}$`;
          const texts = tree(title).filter((n) => n.role === "AXStaticText" && n.value).map((n) => n.value);
          const windows = parseGeminiAppUsage(texts, now());
          return windows.length === 2 && windows;
        }, "「用量限制」頁讀不到 5 小時與每週兩個數字");
      } finally {
        if (opened) try { press({ subrole: "AXCloseButton" }, { window: title }); } catch {}
      }
    },
  };
}

export function withLock(fn, file = process.env.GEMINI_CTL_LOCK || path.join(os.homedir(), ".local/state/gemini-ctl.lock")) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const take = () => fs.writeFileSync(file, String(process.pid), { flag: "wx" });
  try { take(); } catch (e) {
    if (e.code !== "EEXIST") throw e;
    const pid = Number(fs.readFileSync(file, "utf8"));
    let alive = true;
    try { process.kill(pid, 0); } catch (err) { alive = err.code === "EPERM"; }
    if (pid && alive) throw fail(3, `另一個 gemini-ctl（pid ${pid}）正在操作 Gemini app`);
    fs.rmSync(file, { force: true });
    take();
  }
  return Promise.resolve().then(fn).finally(() => fs.rmSync(file, { force: true }));
}

export const actions = {
  status: { needsArg: false, run: ({ ctl, out }) => out(JSON.stringify(ctl.status(), null, 2)) },
  place: { needsArg: false, run: ({ ctl, out }) => { const w = ctl.place(); out(`副螢幕 x=${w.x} y=${w.y} ${w.w}x${w.h}`); } },
  new: { needsArg: false, run: async ({ ctl, out }) => { await ctl.newChat(); out("已開新對話"); } },
  mode: { needsArg: true, run: async ({ ctl, out, arg }) => { await ctl.mode(arg); out(`模式：${arg}`); } },
  model: { needsArg: true, run: async ({ ctl, out, arg }) => out(`模型：${await ctl.model(arg)}`) },
  ask: { needsArg: true, run: async ({ ctl, out, arg, seconds }) => out(await ctl.ask(arg, { timeoutMs: seconds * 1000 })) },
  open: { needsArg: true, run: async ({ ctl, out, arg }) => out(`已開啟：${await ctl.open(arg)}`) },
  quota: { needsArg: false, run: async ({ ctl, out, allowFocus }) => out(JSON.stringify(await ctl.quota({ allowFocus }))) },
};

export async function main(argv, { ctl = createCtl(), lock = withLock, out = (s) => process.stdout.write(`${s}\n`) } = {}) {
  const [cmd, ...rest] = argv;
  const flag = (name) => { const i = rest.indexOf(name); return i < 0 ? false : Boolean(rest.splice(i, 1)); };
  const option = (name) => { const i = rest.indexOf(name); return i < 0 ? undefined : rest.splice(i, 2)[1]; };
  const seconds = Number(option("--timeout")) || 180;
  const allowFocus = flag("--allow-focus");
  const arg = rest.join(" ");
  const action = Object.hasOwn(actions, cmd) ? actions[cmd] : null;
  if (!action || (action.needsArg && !arg)) throw fail(1, USAGE);
  await lock(() => action.run({ ctl, out, arg, seconds, allowFocus }));
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { await main(process.argv.slice(2)); } catch (e) {
    process.stderr.write(`${e.message}\n`);
    process.exit(e.exitCode || 2);
  }
}
