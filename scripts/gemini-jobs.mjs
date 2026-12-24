import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createCtl, withLock } from "./gemini-ctl.mjs";

const fail = (exitCode, message, reason) => Object.assign(new Error(message), { exitCode, reason });
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const ID = /^[a-z0-9]{10}$/;
export const MAX_RUNNING = 5;
const KEEP = 100;

const SECRET_DIR = /\/(\.ssh|\.gnupg|\.aws|\.easy-mcp|\.docker-backup-kit|Keychains|Cookies)(\/|$)/i;
const SECRET_FILE = /^(\.env(\..*)?|\.netrc|\.npmrc|\.pypirc|\.git-credentials|id_(rsa|dsa|ecdsa|ed25519)|credentials(\.json)?|cookies(\.sqlite)?|login data|.*\.(pem|key|p12|pfx|keychain(-db)?|kdbx))$/i;

export function checkFiles(files, cwd = process.cwd()) {
  return files.map((f) => {
    let real;
    try { real = fs.realpathSync(path.resolve(cwd, f)); } catch { throw fail(1, `找不到檔案：${f}`); }
    if (!fs.statSync(real).isFile()) throw fail(1, `只能分享檔案，不能分享資料夾：${f}`);
    if ([real, path.resolve(cwd, f)].some((p) => SECRET_DIR.test(p) || SECRET_FILE.test(path.basename(p)))) throw fail(1, `看起來是金鑰或登入資料，不分享：${f}`);
    return real;
  });
}

export function pickWindow(windows, want) {
  const w = want.toLowerCase();
  const by = (test) => windows.filter(test);
  const hit = [by((x) => x.app.toLowerCase() === w), by((x) => `${x.app} ${x.title}`.toLowerCase().includes(w))].find((l) => l.length);
  if (!hit) throw fail(1, `畫面上沒有「${want}」的視窗。目前有：${[...new Set(windows.map((x) => x.app))].join("、")}`);
  return hit[0];
}

const capture = (args, file) => execFileSync("/usr/sbin/screencapture", ["-x", ...args, file], { timeout: 15_000, stdio: "pipe" });

export function createJobs({ ctl = createCtl(), lock = withLock, dir = process.env.GEMINI_JOBS_DIR || path.join(os.homedir(), ".local/state/gemini-jobs"),
  sleep = pause, now = Date.now, shoot = capture, launch = () => execFileSync("open", ["-g", "-a", "/Applications/Gemini.app"]) } = {}) {
  const file = (id) => path.join(dir, `${id}.json`);
  const save = (job) => {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const tmp = `${file(job.id)}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(job, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, file(job.id));
    return job;
  };
  const load = (id) => {
    if (!ID.test(id || "")) throw fail(1, "工作編號格式不對");
    try { return JSON.parse(fs.readFileSync(file(id), "utf8")); } catch { throw fail(1, `沒有這個工作：${id}`); }
  };
  const list = () => {
    let names = [];
    try { names = fs.readdirSync(dir).filter((f) => f.endsWith(".json")); } catch {}
    return names.map((f) => load(f.slice(0, -5))).sort((a, b) => b.startedAt - a.startedAt);
  };

  async function exclusive(fn, waitMs) {
    const end = now() + waitMs;
    for (;;) {
      let entered = false;
      try { return await lock(() => { entered = true; return fn(); }); } catch (e) {
        if (e.exitCode !== 3 || (entered && e.started) || now() >= end) throw e;
        await sleep(700);
      }
    }
  }

  async function wake() {
    for (let i = 0; ; i++) {
      try {
        if (ctl.screenLocked()) throw fail(6, "Mac 螢幕鎖定中，無法操作 Gemini App", "locked");
        ctl.place();
        return;
      } catch (e) {
        if (e.reason === "locked" || e.code === "not_trusted" || i >= 20) throw e;
        if (i === 0) launch();
        await sleep(1000);
      }
    }
  }

  const goBack = async (id) => { if (id) try { await ctl.openId(id); } catch {} };

  async function start({ prompt, model, mode, files = [], screen, window, chat, cwd, queueMs = 120_000 }) {
    if (!prompt?.trim()) throw fail(1, "需要提示詞");
    if (mode && !["chat", "task"].includes(mode)) throw fail(1, "mode 只接受 chat 或 task");
    if (screen && !["main", "second"].includes(screen)) throw fail(1, "screen 只接受 main 或 second");
    if (chat && mode) throw fail(1, "接續舊對話時不能換模式");
    const shared = checkFiles(files, cwd);
    const parent = chat ? load(chat) : null;
    const id = crypto.randomBytes(5).toString("hex");
    const shots = fs.mkdtempSync(path.join(os.tmpdir(), "gemini-shot-"));
    try {
      await wake();
      return await exclusive(async () => {
        const before = await ctl.allChats();
        const mine = new Set(list().filter((j) => j.state === "running").map((j) => j.chat));
        if (before.filter((c) => c.running && mine.has(c.id)).length >= MAX_RUNNING) throw fail(3, `已經有 ${MAX_RUNNING} 個對話在跑，等其中一個完成`);
        const home = before.find((c) => c.selected)?.id;
        let begun = false;
        try {
          if (parent) await ctl.openId(parent.chat);
          else await ctl.newChat({ whileBusy: true });
          begun = true;
          if (!parent) await ctl.mode(mode || "chat");
          const picked = model ? await ctl.model(model) : ctl.status().model;
          if (screen || window) {
            const shot = path.join(shots, `screen-${id}.png`);
            shoot(window ? ["-o", "-l", String(pickWindow(ctl.screenWindows(), window).id)] : ["-D", screen === "second" ? "2" : "1"], shot);
            if (!fs.existsSync(shot)) throw fail(2, "截圖失敗：請確認執行的程式有「螢幕錄製」權限");
            shared.push(shot);
          }
          const attached = shared.length ? await ctl.attachFiles(shared) : null;
          const { seen } = await ctl.send(prompt);
          const job = save({ id, state: "running", prompt, seen, mode: parent?.mode || mode || "chat", model: picked, chat: parent?.chat || null, files: shared.map((f) => path.basename(f)),
            ...(attached ? { flashMs: attached.flashMs, focusRestored: attached.restored } : {}), startedAt: now() });
          for (let i = 0; !job.chat && i < 40; i++) {
            job.chat = ctl.chats().find((c) => c.selected && !before.some((b) => b.id === c.id))?.id || null;
            if (!job.chat) await sleep(250);
          }
          if (!job.chat) throw fail(5, "已送出，但側欄沒有出現新對話（側欄可能收起來了），請勿直接重送");
          return save(job);
        } catch (e) {
          throw Object.assign(e, { started: begun });
        } finally {
          if (begun) await goBack(home);
        }
      }, queueMs);
    } finally { fs.rmSync(shots, { recursive: true, force: true }); }
  }

  async function poll(id, { queueMs = 30_000 } = {}) {
    const job = load(id);
    if (job.state !== "running" || !job.chat) return job;
    if (ctl.chats().find((c) => c.id === job.chat)?.running) return job;
    return exclusive(async () => {
      const home = (await ctl.allChats()).find((c) => c.selected)?.id;
      await ctl.openId(job.chat);
      try {
        let last = null;
        for (let i = 0; i < 10; i++) {
          const { reply, busy } = ctl.progress(job.prompt, job.seen);
          if (busy) return job;
          if (reply && reply === last) return save({ ...job, state: "done", reply, finishedAt: now() });
          last = reply;
          await sleep(400);
        }
        return job;
      } finally { if (home !== job.chat) await goBack(home); }
    }, queueMs);
  }

  async function wait(id, { timeoutMs = 300_000, pollMs = 1500 } = {}) {
    const end = now() + timeoutMs;
    for (;;) {
      let job = load(id);
      try { job = await poll(id); } catch (e) { if (e.exitCode !== 3) throw e; }
      if (job.state !== "running" || now() >= end) return job;
      await sleep(pollMs);
    }
  }

  // 只刪這支程式自己開的對話，使用者的對話沒有工作紀錄，刪不到
  async function remove(id, { queueMs = 60_000 } = {}) {
    const job = load(id);
    const same = list().filter((j) => j.id === id || (job.chat && j.chat === job.chat));
    if (job.chat) {
      await wake();
      await exclusive(async () => {
        const chats = await ctl.allChats();
        const hit = chats.find((c) => c.id === job.chat);
        if (!hit) return;
        if (hit.running) throw fail(1, "這個對話還在產生回覆，等它完成再刪");
        const home = chats.find((c) => c.selected)?.id;
        try { await ctl.deleteId(job.chat); } finally { if (home !== job.chat) await goBack(home); }
      }, queueMs);
    }
    for (const j of same) fs.rmSync(file(j.id), { force: true });
    return { deleted: same.map((j) => j.id) };
  }

  function prune() {
    for (const j of list().slice(KEEP)) if (j.state !== "running") fs.rmSync(file(j.id), { force: true });
  }

  return {
    start: async (o) => { prune(); return start(o); },
    poll, wait, list, load, remove,
    status: () => ({ ...ctl.status(), running: list().filter((j) => j.state === "running").length }),
  };
}

export const view = (job) => ({
  id: job.id, state: job.state, model: job.model, mode: job.mode, files: job.files, ...(job.reply ? { reply: job.reply } : {}),
  seconds: Math.round(((job.finishedAt || Date.now()) - job.startedAt) / 1000),
  ...(job.focusRestored === false ? { warning: "附檔後前景沒有還原，Gemini 可能停在最前面" } : {}),
});
