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
export const LABELS = {
  newChat: ["新對話", "New chat"],
  chatsMenu: ["對話", "Chats"],
  skipChats: /^(近期|查看所有對話|搜尋|Recent|View All Chats|Search)$/i,
  folders: /^(資料夾|Folders?)$/i,
  remove: /^(移除|Remove)/i,
  addFolder: /^(新增資料夾|Add new folder)/i,
  allow: /^(允許|Allow)$/i,
  rename: /^(重新命名|Rename)/i,
  renameField: /重新命名|Rename/i,
  deleteChat: /^(刪除|Delete)$/i,
  confirm: /^(確認|確定|Confirm)$/i,
  settingsMenu: ["設定", "Settings"],
  usageRow: ["用量限制", "Usage limits"],
};
const NOT_REPLY =/^(顯示思路|顯示思考過程|隱藏思路|Show thinking|Hide thinking)$/i;

export const USAGE = `用法：gemini-ctl <子命令>
  status                       視窗、螢幕、模式、模型、是否忙碌
  place                        視窗移到副螢幕（只有一個螢幕就留在主螢幕）
  new                          開新對話
  mode chat|task               切換對話／任務（只有新對話能切）
  model next|prev|<名稱>       切換模型（名稱例：Hydrogen、Neon、Carbon、自動）
  ask <文字> [--timeout 秒]    送到目前對話，回覆印到 stdout
  open <對話名>                開啟側欄或「對話」選單裡的對話
  workbench                    找不到「Lazy 工作台」就背景建立（任務模式、.gemini-app、Neon、改名）
  quota [--allow-focus]        讀 5 小時／每週用量（開設定視窗會讓 Gemini 跳到前景）`;

export function buildHelper({ source = SOURCE, dir = process.env.GEMINI_CTL_CACHE || path.join(os.homedir(), "Library/Caches/easy-mcp") } = {}) {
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

export const LOCKED_MESSAGE = "Mac 螢幕鎖定中，Gemini App 無法操作，已排隊";

const fail = (exitCode, message) => Object.assign(new Error(message), { exitCode });

const HINTS = {
  not_trusted: "沒有輔助使用權限：請自己到 系統設定 → 隱私權與安全性 → 輔助使用 打開執行這支指令的程式（這支程式不會代按）",
  not_running: "Gemini app 沒有在執行",
  no_window: "Gemini app 沒有開著的視窗",
};

export function aiDisplay(file = process.env.AI_DISPLAY_FILE || path.join(os.homedir(), ".easy-mcp/ai-display")) {
  try { return fs.readFileSync(file, "utf8").trim(); } catch { return ""; }
}

export function workScreen(screens, name = aiDisplay()) {
  if (!screens?.length) throw fail(4, "找不到螢幕，沒有地方放 Gemini 視窗");
  return (name && screens.find((s) => s.name === name)) || screens[1] || screens[0];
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

const PART_COPY = /table|表格|資料表|code|程式碼/i;
const isReplyCopy = (n) => n.id === "copy-button" && !PART_COPY.test(n.desc || "");
const BLANK = /^[\s\uFFFC]*$/;

const squash = (t) => String(t || "").replace(/\s+/g, "");

// 帶附件的提問會顯示成按鈕，不是標題
const isPrompt = (n) => n.role === "AXHeading" || (n.role === "AXButton" && !n.id);

function promptHeadings(nodes, prompt) {
  const want = squash(prompt);
  return nodes.flatMap((n, i) => {
    if (!isPrompt(n)) return [];
    const got = squash(n.desc || n.title || n.value);
    return got && (got === want || (got.length >= 40 && want.startsWith(got.replace(/…$/, "")))) ? [i] : [];
  });
}

function replyText(nodes, start, copy) {
  let bar = copy - 1;
  while (bar > start && nodes[bar].d >= nodes[copy].d) bar--;
  const parts = nodes.slice(start + 1, bar).flatMap((n) => {
    if (n.role === "AXStaticText" && n.value) return [n.value];
    if (n.role === "AXTextArea") { const t = n.value || n.desc || ""; return BLANK.test(t) ? [] : [t]; }
    if (n.role === "AXButton" && n.d === nodes[bar].d && n.desc && !NOT_REPLY.test(n.desc) && !DISCLOSURE.test(n.value || "")) return [n.desc];
    return [];
  });
  return parts.join("\n").replace(/￼/g, "").trimEnd() || null;
}

export function readReply(nodes, prompt) {
  const start = promptHeadings(nodes, prompt).at(-1);
  if (start === undefined) return null;
  const copy = nodes.findIndex((n, i) => i > start && isReplyCopy(n));
  return copy < 0 ? null : replyText(nodes, start, copy);
}

export function readBlocks(nodes) {
  const out = [];
  let start = -1;
  nodes.forEach((n, i) => {
    if (n.role === "AXHeading" && !n.id) start = i;
    else if (isReplyCopy(n) && start >= 0) {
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

const SIDE = "sidebar.conversation.";
const RUNNING = /，(進行中|執行中|In progress|Running)$/i;
export const sidebar = (nodes) => nodes.filter((n) => n.id?.startsWith(SIDE)).map((n) => ({
  id: n.id.slice(SIDE.length), title: n.desc || n.title || "", selected: n.selected === "1", running: RUNNING.test(n.desc || n.title || ""),
}));

export function attachments(nodes) {
  const area = nodes.findIndex((n) => n.role === "AXTextArea");
  const box = area - 1;
  if (box < 0 || nodes[box].role !== "AXScrollArea") return { names: [], uploading: false };
  let i = box - 1;
  while (i >= 0 && nodes[i].d > nodes[box].d) i--;
  if (i < 0 || nodes[i].role !== "AXScrollArea" || nodes[i].d !== nodes[box].d) return { names: [], uploading: false };
  const inside = nodes.slice(i + 1, box);
  return { names: [...new Set(inside.map((n) => n.help).filter(Boolean))], uploading: inside.some((n) => n.role === "AXBusyIndicator") };
}

const folderChosen = (nodes, name) => nodes.some((n, i) => n.role === "AXButton" && !n.id && n.desc === name && LABELS.remove.test(nodes[i - 1]?.desc || ""));

const anyOf = (variants, fn) => {
  let last;
  for (const v of variants) {
    try { return fn(v); } catch (e) { if (e.code !== "not_found") throw e; last = e; }
  }
  throw last;
};

export const newChatLabel = (nodes) => LABELS.newChat.find((l) => nodes.some((n) => n.help?.startsWith(l))) || LABELS.newChat[0];

// 任務對話在側欄的名稱會帶狀態字尾（例：「，已有結果」），視窗標題沒有
const GEMINI_PREFIX = /^Gemini\s*[-–—]\s*/;
export const stripGeminiTitle = (t) => GEMINI_PREFIX.test(t) ? t.replace(GEMINI_PREFIX, "") : null;
const titled = (listed, name) => listed === name || listed.startsWith(`${name}，`);

export function pickConversation(nodes, menuTitles, name, chats = LABELS.chatsMenu[0]) {
  const side = nodes.filter((n) => n.id?.startsWith("sidebar.conversation.")).map((n) => ({ title: n.desc || n.title || "", match: { id: n.id } }));
  const menu = menuTitles.filter((t) => t && !LABELS.skipChats.test(t)).map((t) => ({ title: t, menu: [chats, t] }));
  for (const list of [side, menu]) {
    const exact = list.filter((c) => titled(c.title, name));
    const hit = exact.length ? exact : list.filter((c) => c.title.startsWith(name));
    if (hit.length > 1 && !exact.length) throw Object.assign(fail(2, `「${name}」開頭的對話不只一個：${hit.map((c) => c.title).join("、")}`), { reason: "ambiguous" });
    if (hit.length) return hit[0];
  }
  return null;
}

export function createCtl({ run = runHelper, sleep = (ms) => new Promise((r) => setTimeout(r, Math.max(1, Math.round(ms * (Number(process.env.GEMINI_CTL_SLEEP_SCALE) || 1))))), now = Date.now } = {}) {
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
    const scale = now === Date.now ? (Number(process.env.GEMINI_CTL_SLEEP_SCALE) || 1) : 1;
    const end = now() + Math.max(1, Math.round(timeoutMs * scale));
    const step = Math.max(1, Math.round(pollMs * scale));
    for (;;) {
      const got = check();
      if (got) return got;
      if (now() >= end) throw fail(5, message);
      await sleep(step);
    }
  }

  function place() {
    const info = call({ op: "info" });
    const screen = workScreen(info.screens);
    const win = info.windows.find((w) => MAIN_TITLE.test(w.title));
    if (!win) throw fail(2, HINTS.no_window);
    if (onScreen(win, screen)) return win;
    const moved = call({ op: "position", x: screen.x, y: screen.y }).window;
    if (!onScreen(moved, screen)) throw fail(2, `視窗移不到${screen === info.screens[0] ? "主" : "副"}螢幕（目前 x=${moved.x} y=${moved.y}）`);
    return moved;
  }

  function ready({ draft = true, busy = true } = {}) {
    place();
    const nodes = tree();
    if (busy && isBusy(nodes)) throw fail(3, "Gemini 正在產生回覆，可能有別的程序在用，這次不動它");
    if (draft && textArea(nodes)?.value) throw fail(3, "Gemini 輸入框裡有沒送出的草稿，這次不動它");
    if (!busy && attachments(nodes).names.length) throw fail(3, "Gemini 輸入框裡有沒送出的附件，這次不動它");
    return nodes;
  }

  // 側欄停在中間時只讀得到附近幾列，要在頂端才讀得到完整清單
  async function sideTop() {
    const any = sidebar(tree())[0];
    if (any && run({ op: "reveal", match: { id: SIDE + any.id }, value: 0 }).was > 0) await sleep(500);
  }

  async function pressChat(id) {
    const match = { id: SIDE + id };
    const selected = () => sidebar(tree()).some((c) => c.id === id && c.selected);
    let moved = false;
    try {
      for (let i = 0; i < 4; i++) {
        const res = run({ op: "press", match });
        if (!res.error || res.message?.includes("-25205")) {
          try { return await until(() => selected() && true, "", 2500, 250); } catch (e) { if (e.exitCode !== 5) throw e; }
        }
        await sideTop();
        moved = true;
        if (run({ op: "reveal", match }).error) return false;
        await sleep(400);
      }
      return selected();
    } finally { if (moved) await sideTop(); }
  }

  return {
    place,

    screenLocked() {
      return call({ op: "info" }).locked === true;
    },

    status() {
      const info = call({ op: "info" });
      const win = info.windows.find((w) => MAIN_TITLE.test(w.title));
      const nodes = win ? tree() : [];
      return {
        window: win?.title || null,
        secondScreen: Boolean(win && info.screens[1] && onScreen(win, workScreen(info.screens))),
        front: info.front,
        locked: info.locked === true,
        mode: currentMode(nodes),
        model: currentModel(nodes) || null,
        busy: isBusy(nodes),
        draft: Boolean(textArea(nodes)?.value),
      };
    },

    // 切走時 Gemini 會在背景繼續產生，所以平行工作允許 whileBusy
    async newChat({ whileBusy = false } = {}) {
      const nodes = ready({ busy: !whileBusy });
      press({ help: newChatLabel(nodes) });
      await until(() => byId(tree(), "chat-input-mode-toggle"), "按了「新對話」但沒有出現新對話畫面");
    },

    async allChats() {
      await sideTop();
      return sidebar(tree());
    },

    chats() {
      return sidebar(tree());
    },

    async openId(id) {
      const nodes = ready({ busy: false });
      if (sidebar(nodes).some((c) => c.id === id && c.selected)) return;
      if (!(await pressChat(id))) throw Object.assign(fail(4, "側欄找不到或切換不到這個對話（被刪除、側欄收起來，或太舊沒有顯示）"), { reason: "no_conversation" });
    },

    async deleteId(id) {
      await this.openId(id);
      const isOpen = () => sidebar(tree()).some((c) => c.id === id && c.selected);
      if (!isOpen()) throw fail(4, "沒有切換到要刪除的對話，沒有刪");
      const isDelete = (role) => (n) => n.role === role && LABELS.deleteChat.test(n.title || n.desc || "");
      tryPress({ id: "more_button" });
      const item = await until(() => tree().find(isDelete("AXMenuItem")), "「⋯」選單沒有「刪除」");
      if (!isOpen()) throw fail(4, "對話被切走了，沒有刪");
      tryPress({ role: "AXMenuItem", name: item.title || item.desc });
      const ok = await until(() => tree().find(isDelete("AXButton")), "沒有跳出刪除確認");
      if (!isOpen()) throw fail(4, "對話被切走了，沒有刪");
      tryPress({ role: "AXButton", name: ok.title || ok.desc });
      await until(() => !sidebar(tree()).some((c) => c.id === id), "按了刪除但對話還在側欄", 10_000);
    },

    async attachFiles(files) {
      const had = attachments(tree()).names.length;
      const res = call({ op: "attach", files });
      const names = files.map((f) => path.basename(f));
      await until(() => { const a = attachments(tree()); return a.names.length >= had + new Set(names).size; }, `附加檔案後畫面上沒有看到：${names.join("、")}`, 15_000);
      await until(() => !attachments(tree()).uploading, "檔案上傳太久沒有完成", 90_000);
      return { restored: res.restored, flashMs: res.flashMs };
    },

    screenWindows() {
      return call({ op: "screenWindows" }).windows;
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
        await until(() => { const b = byId(tree(), "send_button"); return b && !b.disabled; }, "沒有出現送出鈕，已清掉、沒有送出");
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

    where() {
      const { screens } = call({ op: "info" });
      const s = screens?.length ? workScreen(screens) : null;
      return s && s !== screens[0] ? `副螢幕（x=${s.x} y=${s.y} ${s.w}x${s.h}；Mac mini 的副螢幕是虛擬顯卡，要用遠端桌面或螢幕共享才看得到）` : "主螢幕";
    },

    async attachFolder(dir, { openPanel = false } = {}) {
      const name = path.basename(dir);
      const shown = dir.startsWith(`${os.homedir()}/`) ? `~${dir.slice(os.homedir().length)}` : dir;
      const nodes = ready({ draft: false });
      if (folderChosen(nodes, name)) return;
      const button = nodes.find((n) => n.role === "AXButton" && LABELS.folders.test(n.desc || ""));
      if (!button) throw fail(4, "輸入框下方沒有「資料夾」按鈕（要在任務模式的新對話）");
      const open = { role: "AXButton", name: button.desc };
      const listed = (t) => t.find((n) => n.role === "AXMenuItem" && (n.value === shown || (n.title === name)));
      tryPress(open);
      let item;
      try {
        item = await until(() => listed(tree()), `「資料夾」清單裡沒有 ${shown}`);
      } catch (e) {
        const add = tree().find((n) => n.role === "AXMenuItem" && LABELS.addFolder.test(n.title || n.desc || ""));
        if (openPanel) {
          if (add) tryPress({ role: "AXMenuItem", name: add.title || add.desc });
          throw Object.assign(fail(9, `第一次要使用者授權資料夾：請在 ${this.where()}的 Gemini app，點輸入框下方「資料夾 → 新增資料夾」（Folders → Add new folder…）選 ${dir}（隱藏資料夾，按 ⇧⌘. 顯示；背景打不進路徑）。接著 app 會跳「允許 Gemini 存取 ${name} 的檔案」，請按「允許」（Allow，這支程式不會代按）。做完重跑同一個指令`), { reason: "needs_user" });
        }
        tryPress(open);
        throw e;
      }
      tryPress(item.value === shown ? { role: "AXMenuItem", value: shown } : { role: "AXMenuItem", name });
      try {
        await until(() => folderChosen(tree(), name), `選了 ${shown} 但輸入框下方沒有顯示它`);
      } catch (e) {
        if (openPanel && tree().some((n) => n.role === "AXButton" && LABELS.allow.test(n.desc || n.title || ""))) {
          throw Object.assign(fail(9, `${this.where()}跳出「允許 Gemini 存取 ${name} 的檔案」，請按「允許」（這支程式不會代按）。做完重跑同一個指令`), { reason: "needs_user" });
        }
        throw e;
      }
    },

    async renameChat(name) {
      ready({ draft: false });
      tryPress({ id: "more_button" });
      const item = await until(() => tree().find((n) => n.role === "AXMenuItem" && LABELS.rename.test(n.title || n.desc || "")), "對話右上「⋯」選單沒有「重新命名」");
      tryPress({ role: "AXMenuItem", name: item.title || item.desc });
      const field = await until(() => tree().find((n) => n.role === "AXTextField" && LABELS.renameField.test(n.desc || n.title || "")), "沒有跳出重新命名視窗");
      const match = { role: "AXTextField", name: field.desc || field.title };
      if (call({ op: "set", match, value: name }).value !== name) throw fail(2, "重新命名的欄位寫入內容和原文不同");
      const ok = await until(() => tree().find((n) => n.role === "AXButton" && LABELS.confirm.test(n.desc || n.title || "")), "重新命名視窗沒有確認鈕");
      tryPress({ role: "AXButton", name: ok.desc || ok.title });
      await until(() => call({ op: "info" }).windows.some((w) => titled(stripGeminiTitle(w.title) ?? w.title, name)), `重新命名後視窗標題不是「${name}」`);
    },

    async ensureWorkbench({ name, folder, model = "Neon", init = "這是 Lazy 工作台的初始化，不需要做任何事，只回覆「收到」。", log = () => {} } = {}) {
      try {
        await this.open(name);
        return { created: false };
      } catch (e) {
        if (e.reason !== "no_conversation") throw e;
      }
      log(`找不到「${name}」，背景建立中`);
      await this.newChat();
      try { await this.mode("task"); } catch (e) { throw e.code ? e : fail(8, `Gemini app 沒切到「任務(Task)」模式：${e.message}`); }
      await this.attachFolder(folder, { openPanel: true });
      const warnings = [];
      const nodes = tree();
      if (byId(nodes, "tab_stop_model_selector") && !currentModel(nodes).includes(model)) {
        try { await this.model(model); } catch (e) { warnings.push(`模型沒換成 ${model}：${e.message}`); }
      }
      const reply = await this.ask(init);
      if (!reply?.trim()) throw fail(5, "初始化那句沒有收到回覆");
      await this.renameChat(name);
      return { created: true, warnings };
    },

    async open(name) {
      if (!name.trim()) throw fail(1, "open 需要對話名");
      ready();
      await sideTop();
      const nodes = tree();
      let chats = LABELS.chatsMenu[0];
      let titles = [];
      try {
        titles = anyOf(LABELS.chatsMenu, (label) => { const items = call({ op: "menuList", path: [label] }).items.map((i) => i.title); chats = label; return items; });
      } catch (e) {
        if (e.code !== "not_found") throw e;
      }
      const hit = pickConversation(nodes, titles, name, chats);
      if (!hit) throw Object.assign(fail(4, `側欄和「對話」選單都沒有「${name}」開頭的對話`), { reason: "no_conversation" });
      try {
        if (hit.menu) call({ op: "menu", path: hit.menu });
        else await pressChat(hit.match.id.slice(SIDE.length));
      } catch (e) {
        // 側欄對話鈕的 AXPress 會回 -25205 但其實有開，以視窗標題為準
        if (e.code !== "press_failed") throw e;
      }
      await until(() => call({ op: "info" }).windows.some((w) => stripGeminiTitle(w.title) !== null && titled(hit.title, stripGeminiTitle(w.title))), `按了「${hit.title}」但視窗標題沒有換過去`);
      return hit.title;
    },

    async quota({ allowFocus = false } = {}) {
      const others = () => call({ op: "info" }).windows.filter((w) => w.title && !MAIN_TITLE.test(w.title));
      const screen = workScreen(call({ op: "info" }).screens);
      let win = others()[0];
      const opened = !win;
      if (opened) {
        if (!allowFocus) throw fail(4, "背景讀不到用量：只有設定視窗有數字，而打開它會讓 Gemini 跳到前景。可接受的話加 --allow-focus（MCP：allow_focus: true）");
        anyOf(LABELS.settingsMenu, (label) => call({ op: "menu", path: ["Gemini", label] }));
        win = await until(() => others()[0], "設定視窗沒有打開");
      }
      let title = `^${win.title}$`;
      try {
        if (opened) call({ op: "position", window: title, x: screen.x + 200, y: screen.y + 100 });
        anyOf(LABELS.usageRow, (label) => call({ op: "selectRow", window: title, match: { name: label } }));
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

export async function main(argv, { ctl = createCtl(), lock = withLock, out = (s) => process.stdout.write(`${s}\n`) } = {}) {
  const [cmd, ...rest] = argv;
  const flag = (name) => { const i = rest.indexOf(name); return i < 0 ? false : Boolean(rest.splice(i, 1)); };
  const option = (name) => { const i = rest.indexOf(name); return i < 0 ? undefined : rest.splice(i, 2)[1]; };
  const seconds = Number(option("--timeout")) || 180;
  const allowFocus = flag("--allow-focus");
  const arg = rest.join(" ");
  const actions = {
    place: () => { const w = ctl.place(); out(`${ctl.where().slice(0, 3)} x=${w.x} y=${w.y} ${w.w}x${w.h}`); },
    new: async () => { await ctl.newChat(); out("已開新對話"); },
    mode: async () => { await ctl.mode(arg); out(`模式：${arg}`); },
    workbench: async () => { const r = await ctl.ensureWorkbench({ name: process.env.GEMINI_WORKBENCH || "Lazy 工作台", folder: process.env.GEMINI_APP_HOME || path.join(os.homedir(), "code", ".gemini-app"), log: out }); out(r.created ? "已建立工作台" : "工作台已存在"); (r.warnings || []).forEach(out); },
    model: async () => out(`模型：${await ctl.model(arg)}`),
    ask: async () => out(await ctl.ask(arg, { timeoutMs: seconds * 1000 })),
    open: async () => out(`已開啟：${await ctl.open(arg)}`),
    quota: async () => out(JSON.stringify(await ctl.quota({ allowFocus }))),
  };
  if (cmd === "status") return out(JSON.stringify(ctl.status(), null, 2));
  if (!Object.hasOwn(actions, cmd) || (["mode", "model", "ask", "open"].includes(cmd) && !arg)) throw fail(1, USAGE);
  await lock(actions[cmd]);
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { await main(process.argv.slice(2)); } catch (e) {
    process.stderr.write(`${e.message}\n`);
    process.exit(e.exitCode || 2);
  }
}
