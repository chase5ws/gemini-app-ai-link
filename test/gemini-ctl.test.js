import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createCtl, currentMode, main, modelChoices, pickConversation, pickModel, readReply, workScreen, withLock } from "../scripts/gemini-ctl.mjs";

const SCREENS = [{ x: 0, y: 30, w: 1920, h: 960 }, { x: 1920, y: 0, w: 1920, h: 1080 }];
const CHOICES = ["自動、根據需求調整回覆", "全天候貼心協助、4 Hydrogen", "深入分析、4 Neon"];

const turn = (prompt, reply, role = "AXStaticText") => [
  { d: 9, role: "AXHeading", desc: prompt },
  { d: 8, role: "AXGroup" },
  { d: 9, role, [role === "AXButton" ? "desc" : "value"]: reply },
  { d: 9, role: "AXGroup" },
  { d: 10, role: "AXButton", desc: "答得好", id: "thumb-up-unselected" },
  { d: 10, role: "AXButton", desc: "複製回覆", id: "copy-button" },
];

function fakeApp({ draft = "", busy = false, x = 1920, screens = SCREENS, reply = "alpha\nbeta", mangle = false } = {}) {
  const app = { x, value: draft, sent: [], log: [], mode: "chat" };
  app.run = (req) => {
    app.log.push(req);
    if (req.op === "info") return { front: "com.google.Chrome", screens, windows: [{ title: "Gemini - 新對話", x: app.x, y: 30, w: 1920, h: 960 }] };
    if (req.op === "position") { app.x = req.x; return { window: { x: req.x, y: req.y, w: 1920, h: 960 } }; }
    if (req.op === "set") { app.value = mangle && req.value ? `${req.value}?` : req.value; return { value: app.value }; }
    if (req.op === "press") {
      if (req.match.id === "send_button") { app.sent.push(app.value); app.value = ""; }
      if (req.match.id === "chat-input-mode-assign") app.mode = "task";
      return { ok: true };
    }
    return { nodes: [
      { d: 5, role: "AXTextArea", ...(app.value ? { value: app.value } : {}) },
      ...(app.value ? [{ d: 5, role: "AXButton", id: "send_button" }] : []),
      ...(busy ? [{ d: 5, role: "AXButton", id: "stop_button" }] : []),
      { d: 6, role: "AXButton", id: "chat-input-mode-ask", ...(app.mode === "chat" ? { selected: "1" } : {}) },
      { d: 6, role: "AXButton", id: "chat-input-mode-assign", ...(app.mode === "task" ? { selected: "1" } : {}) },
      ...app.sent.flatMap((p) => turn(p, reply)),
    ] };
  };
  return app;
}

const ctlFor = (app) => {
  let t = 0;
  return createCtl({ run: app.run, now: () => t, sleep: async (ms) => { t += ms; } });
};

test("ask 寫入、按送出鈕並回傳保留換行的回覆", async () => {
  const app = fakeApp();
  assert.equal(await ctlFor(app).ask("哈囉\n第二行"), "alpha\nbeta");
  assert.deepEqual(app.sent, ["哈囉\n第二行"]);
  assert.ok(!app.log.some((r) => r.op === "menu"));
});

test("ask 遇到忙碌、草稿都不送", async () => {
  for (const opts of [{ busy: true }, { draft: "別人打到一半" }]) {
    const app = fakeApp(opts);
    await assert.rejects(ctlFor(app).ask("哈囉"));
    assert.deepEqual(app.sent, []);
    assert.ok(!app.log.some((r) => r.op === "set"));
  }
});

test("ask 寫入內容不符就清掉、不送", async () => {
  const app = fakeApp({ mangle: true });
  await assert.rejects(ctlFor(app).ask("哈囉"), /沒有送出/);
  assert.deepEqual(app.sent, []);
  assert.equal(app.value, "");
});

test("place 只在視窗不在副螢幕時移動", () => {
  const away = fakeApp({ x: 0 });
  ctlFor(away).place();
  assert.equal(away.x, 1920);
  const there = fakeApp();
  ctlFor(there).place();
  assert.ok(!there.log.some((r) => r.op === "position"));
});

test("只有一個螢幕時視窗留在主螢幕，照常送出", async () => {
  const one = fakeApp({ x: 0, screens: [SCREENS[0]] });
  assert.equal(await ctlFor(one).ask("哈囉"), "alpha\nbeta");
  assert.ok(!one.log.some((r) => r.op === "position"));
  const lost = fakeApp({ screens: [SCREENS[0]] });
  ctlFor(lost).place();
  assert.equal(lost.x, SCREENS[0].x);
  assert.equal(workScreen(SCREENS, ""), SCREENS[1]);
  const named = [{ ...SCREENS[0], name: "TYPE-C" }, { ...SCREENS[1], name: "HDP-V104" }];
  assert.equal(workScreen(named, "TYPE-C"), named[0]);
  assert.equal(workScreen(named, "已拔掉的螢幕"), named[1]);
  assert.throws(() => workScreen([]), /找不到螢幕/);
});

test("mode 切換後以選取狀態確認", async () => {
  const app = fakeApp();
  await ctlFor(app).mode("task");
  assert.equal(app.mode, "task");
  await assert.rejects(ctlFor(app).mode("other"), /chat 或 task/);
});

test("quota 沒有 --allow-focus 時不開設定視窗", async () => {
  const app = fakeApp();
  await assert.rejects(ctlFor(app).quota(), /--allow-focus/);
  assert.ok(app.log.every((r) => r.op === "info"));
});

test("readReply 只讀自己那一輪，兩種元素都支援", () => {
  const nodes = [...turn("舊問題", "舊答案"), ...turn("新問題", "# 標題\n- 一\n- 二\n", "AXButton")];
  assert.equal(readReply(nodes, "新問題"), "# 標題\n- 一\n- 二");
  assert.equal(readReply(nodes, "舊問題"), "舊答案");
  assert.equal(readReply(nodes, "沒問過"), null);
  assert.equal(readReply(nodes.slice(0, -1), "新問題"), null);
});

test("模式與模型清單判讀", () => {
  assert.equal(currentMode([{ role: "AXTextArea", desc: "接下來要做什麼？" }]), "task");
  assert.equal(currentMode([{ role: "AXTextArea", desc: "問問 Gemini" }]), "chat");
  const nodes = [
    { d: 5, role: "AXButton", id: "tab_stop_model_selector" },
    { d: 6, role: "AXPopover" },
    ...CHOICES.map((desc) => ({ d: 8, role: "AXButton", desc })),
    { d: 8, role: "AXButton", desc: "思考程度" },
    { d: 5, role: "AXButton", desc: "使用麥克風" },
  ];
  assert.deepEqual(modelChoices(nodes), CHOICES);
  assert.equal(pickModel(CHOICES, "neon"), CHOICES[2]);
  assert.equal(pickModel(CHOICES, "自動"), CHOICES[0]);
  assert.equal(pickModel(CHOICES, "4"), null);
});

test("pickConversation 先完全相同，再唯一開頭", () => {
  const nodes = [{ id: "sidebar.conversation.c_1", desc: "Lazy 工作台" }, { id: "sidebar.conversation.c_2", desc: "Lazy 工作台 舊" }];
  assert.deepEqual(pickConversation(nodes, [], "Lazy 工作台").match, { id: "sidebar.conversation.c_1" });
  assert.throws(() => pickConversation(nodes, [], "Lazy"), /不只一個/);
  assert.deepEqual(pickConversation(nodes, ["近期", "別的"], "別").menu, ["對話", "別的"]);
  assert.equal(pickConversation(nodes, ["搜尋"], "搜尋"), null);
});

test("鎖檔擋住第二個程序，過期的鎖會清掉", async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "gctl-")), "lock");
  fs.writeFileSync(file, String(process.pid));
  assert.throws(() => withLock(() => {}, file), /正在操作/);
  fs.writeFileSync(file, "999999999");
  assert.equal(await withLock(() => 1, file), 1);
  assert.ok(!fs.existsSync(file));
});

test("main 解析參數，缺參數只回用法", async () => {
  const seen = [];
  const out = [];
  const deps = { ctl: { ask: async (...a) => { seen.push(a); return "好"; } }, lock: (fn) => fn(), out: (s) => out.push(s) };
  await main(["ask", "你好", "嗎", "--timeout", "5"], deps);
  assert.deepEqual(seen, [["你好 嗎", { timeoutMs: 5000 }]]);
  assert.deepEqual(out, ["好"]);
  await assert.rejects(main(["ask"], deps), /用法/);
  await assert.rejects(main(["toString"], deps), /用法/);
});

test("回覆裡的資料表與程式碼各有自己的複製鈕：照樣讀到整則回覆", async () => {
  const { readReply } = await import("../scripts/gemini-ctl.mjs");
  const nodes = [
    { d: 9, role: "AXHeading", desc: "比較一下" },
    { d: 9, role: "AXGroup" },
    { d: 10, role: "AXTextArea", value: "首選是甲" },
    { d: 10, role: "AXButton", id: "copy-button", desc: "複製資料表" },
    { d: 10, role: "AXButton", id: "copy-button", desc: "複製程式碼" },
    { d: 10, role: "AXTextArea", value: "步驟如下" },
    { d: 9, role: "AXGroup" },
    { d: 10, role: "AXButton", id: "thumb-up-unselected", desc: "答得好" },
    { d: 10, role: "AXButton", id: "copy-button", desc: "複製回覆" },
  ];
  assert.equal(readReply(nodes, "比較一下"), "首選是甲\n步驟如下");
});
