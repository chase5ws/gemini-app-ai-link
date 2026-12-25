# Gemini App AI Link · ver 17

<p align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/brand/logo-dark.png"><img src="assets/brand/logo.png" width="128" alt="Gemini App AI Link logo"></picture></p>

gemini-ctl：用命令列與 MCP 在背景操作 Gemini Mac app · gemini-ctl: control the Gemini Mac app from the command line and over MCP

![Node.js](https://img.shields.io/badge/Node.js-%3E%3D18-339933?logo=nodedotjs&logoColor=white) ![Swift](https://img.shields.io/badge/Swift-AXUIElement-F05138?logo=swift&logoColor=white) ![MCP](https://img.shields.io/badge/MCP-SDK%201.32-000000) ![macOS](https://img.shields.io/badge/deploy-macOS%20npm%20link-999999?logo=apple&logoColor=white)

技術簡報（完整技術圖）/ Tech slides (full diagrams): https://chase5ws.com/os/slides/gemini-app-ai-link/ · 技術文件 / Technical reference: [docs/TECHNICAL.md](docs/TECHNICAL.md) · 作者網站 / Author: https://chase5ws.com

> 非 Google 官方工具。/ Not an official Google tool.

## 1. 這是什麼 / What it is

想讓腳本或 AI 代理使用 Gemini Mac app（交給它一段問題、切換模型、讀用量）時，常見做法是模擬滑鼠座標或全域按鍵，會搶走你的游標與鍵盤，視窗一動就失效。

Letting scripts or AI agents drive the Gemini Mac app (send a prompt, switch models, read usage) usually means simulating mouse coordinates or global keystrokes, which steals your pointer and keyboard and breaks as soon as a window moves.

gemini-ctl 改用 macOS 輔助使用 API：一支小型 Swift helper 直接對 app 的介面元素執行動作，Node.js 的命令列與 MCP 伺服器在上面提供「開新對話、切模式、切模型、送訊息並讀回覆、開啟對話、讀用量」。不用座標、不送全域按鍵，Gemini 視窗放在副螢幕就能在背景操作。

gemini-ctl uses the macOS Accessibility API instead: a small Swift helper acts on the app's UI elements, and a Node.js CLI and MCP servers offer new chat, mode, model, ask and read reply, open conversation and read quota on top. No coordinates and no global keystrokes; the Gemini window sits on the second screen and is driven in the background.

使用者是想把 Gemini app 接進自己工作流程或 MCP 用戶端（如 Claude）的開發者。 / It is for developers who want the Gemini app inside their own workflow or an MCP client such as Claude.

## 2. 功能 / Features

| 功能 / Feature | 怎麼用 / How |
|---|---|
| 一行跑完一個對話 / One-shot prompt | `gapp -p "…" [--model Neon] [--mode task] [--file 路徑]`；最多 5 個對話平行（`--no-wait`、`gapp result <編號>`） / Up to five parallel chats |
| 送出並讀回覆 / Ask | `gemini-ctl ask <文字> [--timeout 秒]`：先比對寫入的文字一致才送出，回覆穩定後印出 / Verifies the text before sending, prints the reply once it is stable |
| 開新對話與模式 / New chat and mode | `gemini-ctl new`、`gemini-ctl mode chat\|task`（只有新對話能切） / Mode can change only in a new chat |
| 切換模型 / Model | `gemini-ctl model next\|prev\|<名稱>` / Next, previous or by unique name |
| 開啟對話 / Open | `gemini-ctl open <對話名>`，從側欄或「對話」選單開啟 / Opens by name from the sidebar or menu |
| 狀態與擺放 / Status and place | `gemini-ctl status`（唯讀，JSON）、`gemini-ctl place`（視窗移到副螢幕） / Read-only state; move the window to the second screen |
| 讀取用量 / Quota | `gemini-ctl quota --allow-focus`：讀 5 小時與每週用量；Gemini 會跳到前景 / Reads 5-hour and weekly usage; focuses Gemini |
| 給 AI 用 / For agents | MCP 伺服器 `gemini-app-mcp`（`gemini_run`、`gemini_result` 等）與低階 8 個工具的 `gemini-ctl-mcp` / Agent-facing MCP server plus the eight low-level tools |
| 刪除對話 / Delete | `gapp delete <編號>…` 永久刪除自己開的對話 / Permanently deletes chats it created |

## 3. 快速啟動 / Quick Start

需求 / Requirements：macOS、Node.js 20 以上、Xcode Command Line Tools（`xcode-select --install`）、已登入的 Gemini Mac app、兩個螢幕。 / macOS, Node.js 20+, Xcode Command Line Tools, a signed-in Gemini Mac app and two screens.

```sh
git clone https://github.com/chase5ws/gemini-app-ai-link.git
cd gemini-app-ai-link
npm install
npm link
gemini-ctl status
gapp -p "你好"
```

1. 第一次執行會用 `xcrun swiftc` 把 helper 編成執行檔，放在 `~/Library/Caches/gemini-ctl/`。 / The first run compiles the helper into `~/Library/Caches/gemini-ctl/`.
2. 輔助使用權限要**你自己授予**：系統設定 → 隱私權與安全性 → 輔助使用，打開執行指令的程式（終端機，或啟動 MCP 伺服器的 app）。 / **Grant Accessibility yourself** in System Settings → Privacy & Security → Accessibility for the program that runs the command.
3. 接 AI：建議用 `gemini-app-mcp`（平行、不搶前景）。 / For agents, use `gemini-app-mcp`.

```sh
claude mcp add gemini-app -- gemini-app-mcp
```

其他 MCP 用戶端 / Other MCP clients:

```json
{ "mcpServers": { "gemini-app": { "command": "gemini-app-mcp" } } }
```

不需要任何 API 金鑰或 Google 帳號憑證；以下環境變數都是選填。 / No API keys or credentials; every variable below is optional.

| 變數 / Variable | 說明 / Description |
|---|---|
| `GEMINI_CTL_HELPER` | 指定 helper 執行檔路徑，略過編譯 / Helper path, skips the build |
| `GEMINI_CTL_CACHE` | helper 編譯輸出目錄 / Build cache directory |
| `GEMINI_CTL_LOCK` | 鎖檔路徑 / Lock file path |

| 結束碼 / Exit code | 意思 / Meaning |
|---|---|
| `1`、`2` | 參數錯誤、操作失敗 / Usage error, operation failed |
| `3` | app 忙碌、有草稿，或另一個操作進行中 / Busy, draft present, or another operation running |
| `4`、`5` | 條件不符、等待逾時（訊息可能已送出，請勿直接重送） / Precondition failed, timeout (the message may already be sent; do not resend blindly) |

開發 / Development:

```sh
npm test        # node --test test/*.test.js，用假 helper，不碰真的 app / fake helper, never touches the real app
```

## 4. 系統架構 / Architecture

```mermaid
flowchart LR
    DEV["使用者或腳本<br/>User or script"] --> CLI["命令列<br/>gemini-ctl, gapp"]
    AI["MCP 用戶端<br/>MCP client"] -->|"MCP stdio"| MCP["MCP 伺服器<br/>MCP servers"]
    CLI --> CTL["控制邏輯<br/>Control logic"]
    MCP --> CTL
    CTL <--> LOCK[("鎖檔<br/>Lock file")]
    CTL -->|"JSON"| H["Swift helper"]
    H -->|"輔助使用 API<br/>Accessibility API"| APP["Gemini Mac app<br/>副螢幕 / second screen"]
```

| 元件 / Component | 職責 / Responsibility |
|---|---|
| 命令列 / CLI（`scripts/gemini-ctl.mjs`、`scripts/gapp.mjs`） | 指令入口、狀態判讀、等待與檢查 / Commands, state checks and waits |
| MCP 伺服器 / MCP servers（`scripts/gemini-mcp.mjs`、`scripts/mcp.mjs`） | 給 AI 用的 `gemini-app-mcp` 與低階的 `gemini-ctl-mcp` / Agent-facing and low-level servers |
| 鎖檔 / Lock file | CLI 與 MCP 共用，`gemini-ctl` 同時只允許一個操作 / Shared; one `gemini-ctl` operation at a time |
| Swift helper（`scripts/gemini-ctl.swift`） | 每次呼叫執行一個輔助使用動作，以 JSON 回傳 / One Accessibility operation per call, JSON out |
| Skill（`skills/gemini-app/SKILL.md`） | 給 AI 代理的使用說明 / Guide for AI agents |

沒有伺服器，也沒有資料庫。完整元件圖、`ask` 循序圖與安裝發布流程在[技術簡報](https://chase5ws.com/os/slides/gemini-app-ai-link/)；工具清單、helper 協定與測試細節在[技術文件](docs/TECHNICAL.md)。 / No server and no database. The full component diagram, the `ask` sequence and the install and release flow are in the [tech slides](https://chase5ws.com/os/slides/gemini-app-ai-link/); tool lists, the helper protocol and test details are in the [technical reference](docs/TECHNICAL.md).

## 5. 安全與限制 / Security & Limitations

- 輔助使用權限由你自己授予；拿到這個權限的程式可以操作電腦上的其他 app，只授予你信任的程式。工具不代按「允許」類確認鈕，也不改系統設定。 / You grant Accessibility yourself; a program with it can control other apps, so grant it only to programs you trust. The tool never clicks Allow prompts or changes system settings.
- `ask` 與 `gapp` 會送出真實內容；用 `--file`、`--window` 分享的檔案與截圖會傳給 Google，金鑰類檔名會擋，但內容不檢查。 / `ask` and `gapp` send real content; files and screenshots shared with `--file` or `--window` go to Google. Secret-looking file names are refused, contents are not checked.
- `quota` 預設不執行，必須明確加 `--allow-focus`；它會讓 Gemini 跳到前景，之後不會自動還原。 / `quota` is opt-in because it focuses Gemini and does not restore the previous app.
- 需要副螢幕；app 忙碌或輸入框有草稿時不動它。 / Requires a second screen; hands off while the app is busy or has a draft.
- 依賴 Gemini app 目前的介面結構與繁體中文介面文字，app 改版或換語言可能失效；只讀得到文字回覆。 / Depends on the app's current UI and Traditional Chinese labels, so an app update or another language may break it; only text replies are read.

**免責聲明 / Disclaimer**: 非 Google 官方工具；Gemini 為 Google 的商標，本專案與 Google 無關。完整說明見[技術文件第 11 節](docs/TECHNICAL.md)。 / Not an official Google tool; Gemini is a Google trademark and this project is not affiliated with Google. Full text in [section 11 of the technical reference](docs/TECHNICAL.md).

## 6. 決策樹 / Decision Tree

每做一個決策就在這棵樹加一個節點：實線是採用的做法，虛線是放棄的做法。 / Every decision adds a node here: solid lines are what was chosen, dashed lines what was dropped.

```mermaid
flowchart TD
    G(["目標：在背景操作 Gemini Mac app<br/>Goal: drive the Gemini Mac app in the background"]) --> D1{"2026-12-11 怎麼操作 app？<br/>How to drive the app?"}
    D1 -->|"採用 chosen"| A1["輔助使用 API 操作元素<br/>Element-level Accessibility API"]
    D1 -.->|"放棄 dropped"| X1["滑鼠座標、全域按鍵<br/>Coordinates, global keys"]
    A1 --> D2{"2026-12-11 放在哪裡？<br/>Where does it live?"}
    D2 -->|"採用 chosen"| A2["抽成獨立專案<br/>Standalone package"]
    A2 --> D3{"2026-12-11 MCP 怎麼做？<br/>How to build MCP?"}
    D3 -->|"採用 chosen"| A3["官方 SDK 加 zod 驗證<br/>Official SDK with zod"]
    A3 --> D4{"2026-12-11 會搶前景的動作？<br/>Focus-stealing actions?"}
    D4 -->|"採用 chosen"| A4["要明確允許才做<br/>Opt-in only"]
    D4 -.->|"放棄 dropped"| X4["代按「允許」<br/>Clicking Allow prompts"]
    A4 --> D5{"2026-12-11 兩個操作同時來？<br/>Two operations at once?"}
    D5 -->|"採用 chosen"| A5["共用鎖檔，第二個直接失敗<br/>Shared lock, second one fails"]
    D5 -.->|"放棄 dropped"| X5["排隊<br/>Queueing"]
    A5 --> D6{"2026-12-11 helper 怎麼發？<br/>How to ship the helper?"}
    D6 -->|"採用 chosen"| A6["首次執行時編譯<br/>Compile on first run"]
    D6 -.->|"放棄 dropped"| X6["提交二進位檔<br/>Committed binary"]
    A6 --> D7{"2026-12-24 給 AI 的入口？<br/>Entry point for agents?"}
    D7 -->|"採用 chosen"| A7["gapp 與平行對話<br/>gapp and parallel chats"]
```

| 日期 / Date | 決策 / Decision | 原因 / Why |
|---|---|---|
| 2026-12-11 | 用輔助使用 API 操作元素，不用座標或全域按鍵 / Accessibility API instead of coordinates or global keys | 座標與全域按鍵會搶走游標與鍵盤，視窗一動就失效 / They steal input and break when windows move |
| 2026-12-11 | 從原 repo 抽成獨立專案（`5923a13`） / Extracted into a standalone package | Commit 需求：做成獨立專案 / Stated in the commit brief |
| 2026-12-11 | MCP 用官方 SDK，參數以 zod 驗證 / Official MCP SDK with zod schemas | Commit 需求指定官方 SDK / Specified in the brief |
| 2026-12-11 | 搶前景的動作預設不做；不代按「允許」 / Focus-stealing actions are opt-in; never click Allow | Commit 需求：要明確參數、不代按允許 / Required by the brief |
| 2026-12-11 | CLI 與 MCP 共用鎖檔，第二個操作直接失敗 / One shared lock; a second operation fails | Commit 需求：同時只允許一個操作 / The brief required one operation at a time |
| 2026-12-11 | helper 不提交二進位檔，首次執行時編譯並快取 / No committed binary; compiled on first run and cached | 原始碼改了才重編 / Rebuilds only when the source changes |
| 2026-12-24 | 加入 `gapp` 與平行對話、檔案與畫面分享、刪除對話（`18382ca`） / Add `gapp`, parallel chats, file and screen sharing, delete | Commit 只記錄改動 / Only the change is recorded |
| 2026-12-24 | 加 MIT 授權，準備公開分享（`fc38d04`） / Add the MIT licence for public sharing | 準備公開分享 / Preparing to share publicly |

## 7. 作者與授權 / Author & License

<p align="center"><a href="https://chase5ws.com"><img src="https://chase5ws.com/assets/brand/author-card.png" width="640" alt="Chase Tseng, Product-minded Software Engineer. Website chase5ws.com, email support@chase5ws.com, LinkedIn linkedin.com/in/chase5ws, GitHub github.com/chase5ws"></a></p>

<p align="center"><sub>授權 / License: MIT（<a href="LICENSE">LICENSE</a>） · 標題的 ver N = 人為 commit 數 / ver N in the title counts human commits</sub></p>
