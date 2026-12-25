# Gemini App AI Link 技術文件 / Technical Reference

<p align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/brand/logo-dark.png"><img src="../assets/brand/logo.png" width="128" alt="Gemini App AI Link logo"></picture></p>

gemini-ctl：用命令列與 MCP 在背景操作 Gemini Mac app · gemini-ctl: control the Gemini Mac app from the command line and over MCP

![Node.js](https://img.shields.io/badge/Node.js-%3E%3D18-339933?logo=nodedotjs&logoColor=white) ![Swift](https://img.shields.io/badge/Swift-AXUIElement-F05138?logo=swift&logoColor=white) ![MCP](https://img.shields.io/badge/MCP-SDK%201.32-000000) ![macOS](https://img.shields.io/badge/deploy-macOS%20npm%20link-999999?logo=apple&logoColor=white)

介紹簡報 / Slides: https://chase5ws.com/os/slides/gemini-app-ai-link/ · 作者網站 / Author: https://chase5ws.com

> 非 Google 官方工具。/ Not an official Google tool.

> 這是完整技術文件；使用說明看 [README](../README.md)，技術圖的簡報版在 https://chase5ws.com/os/slides/gemini-app-ai-link/ 。 / Full technical reference. For usage see the [README](../README.md); the diagrams are also in the slides.

## 1. 概覽 / Overview

想讓腳本或 AI 代理使用 Gemini Mac app（例如交給它一段問題、切換模型、讀用量）時，常見做法是模擬滑鼠座標或全域按鍵，會搶走使用者的游標與鍵盤，視窗一動就失效。

Letting scripts or AI agents drive the Gemini Mac app (send a prompt, switch models, read usage) usually means simulating mouse coordinates or global keystrokes, which steals the user's pointer and keyboard and breaks as soon as a window moves.

gemini-ctl 改用 macOS 輔助使用 API（`AXUIElement`）：一支小型 Swift helper 讀取 app 的介面樹並對元素執行 press、set value、選單等動作；Node.js CLI 與 MCP stdio 伺服器在上面實作「開新對話、切模式、切模型、送訊息並讀回覆、開啟對話、讀用量」。不用座標、不送全域按鍵，Gemini 視窗放在副螢幕即可在背景操作。

gemini-ctl uses the macOS Accessibility API (`AXUIElement`) instead: a small Swift helper reads the app's UI tree and performs press, set-value and menu actions on elements; a Node.js CLI and an MCP stdio server build “new chat, mode, model, ask and read reply, open conversation, read quota” on top. No coordinates and no global keystrokes; the Gemini window sits on the second screen and is driven in the background.

使用者是想把 Gemini app 接進自己工作流程或 MCP 用戶端（如 Claude）的開發者。開始時間：2026-12。

Users are developers who want the Gemini app inside their own workflow or an MCP client. Started: 2026-12.

## 2. 功能 / Features

- **狀態查詢 / Status** — 視窗標題、是否在副螢幕、前景 app、模式、模型、是否正在產生回覆、輸入框有無草稿；不改變任何東西。/ Window, screen, front app, mode, model, busy and draft; read-only.
- **副螢幕放置 / Place** — 視窗不在第二個螢幕時才移過去，並以移動後的位置確認。/ Moves the window to the second screen only when needed.
- **開新對話 / New chat** — 按「新對話」並等待新對話畫面出現。/ Presses “新對話” and waits for the fresh composer.
- **模式切換 / Mode** — `chat`／`task`（對話／任務），以按鈕選取狀態確認；只有新對話能切。/ Chat or task mode, verified by selection state.
- **模型切換 / Model** — `next`、`prev`（經「編輯」選單）或名稱（唯一比對，名稱例：Hydrogen、Neon、Carbon、自動）。/ Next, previous or by unique name.
- **送出並讀回覆 / Ask** — 寫入輸入框後先比對內容一致才按送出，輪詢到回覆不再變動才回傳；保留換行。/ Verifies the written text before sending and returns the reply once it stabilises.
- **開啟對話 / Open** — 依名稱（或唯一開頭）在側欄或「對話」選單中開啟，以視窗標題確認。/ Opens by name from the sidebar or menu.
- **讀取用量 / Quota** — 開設定視窗的「用量限制」頁，解析 5 小時與每週用量百分比與重設時間；必須明確允許 Gemini 跳到前景。/ Reads 5-hour and weekly usage; requires explicit permission to focus the app.
- **MCP 伺服器 / MCP server** — 8 個工具，參數以 zod 驗證，給 MCP 用戶端呼叫。/ Eight tools with zod-validated inputs.
- **安全防護 / Safeguards** — 單一操作鎖、忙碌或有草稿時不動、不代按「允許」類確認鈕。/ Single-operation lock, hands off when busy or drafting, never clicks permission prompts.

### 截圖 / Screenshots

目前沒有截圖。/ No screenshots yet.

## 3. 系統架構 / System Architecture

```mermaid
flowchart LR
    DEV["使用者 / 腳本<br/>user or script"]
    AI["MCP 用戶端<br/>MCP client"]

    subgraph MAC["使用者 Mac / User's Mac"]
        CLI["gemini-ctl<br/>scripts/gemini-ctl.mjs"]
        MCP["gemini-ctl-mcp<br/>scripts/mcp.mjs<br/>McpServer + zod"]
        CTL["createCtl()<br/>狀態判讀・重試・等待<br/>state, waits, checks"]
        LOCK[("鎖檔 / lock file<br/>~/.local/state/gemini-ctl.lock")]
        BUILD["buildHelper()<br/>xcrun swiftc -O"]
        BIN[("helper 執行檔<br/>~/Library/Caches/gemini-ctl/")]
        HELPER["Swift helper<br/>scripts/gemini-ctl.swift"]
        AX["macOS 輔助使用 API<br/>AXUIElement"]
        APP["Gemini Mac app<br/>com.google.GeminiMacOS<br/>副螢幕 / second screen"]
    end

    DEV -->|"argv / stdout"| CLI
    AI -->|"MCP stdio JSON-RPC"| MCP
    CLI --> CTL
    MCP --> CTL
    CLI -->|"file I/O wx"| LOCK
    MCP -->|"file I/O wx"| LOCK
    CTL -->|"首次編譯 / first run"| BUILD
    BUILD -->|"file I/O"| BIN
    CTL -->|"execFileSync JSON argv"| HELPER
    HELPER -->|"JSON stdout"| CTL
    HELPER --> AX
    AX -->|"AXPress, set value, menu"| APP
```

| 元件 / Component | 職責 / Responsibility | 技術 / Tech |
|---|---|---|
| `scripts/gemini-ctl.mjs` | CLI 入口 `main()`、`createCtl()` 業務邏輯、`withLock()`、`buildHelper()` / CLI, control logic, lock, helper build | Node.js ESM |
| `scripts/mcp.mjs` | MCP stdio 伺服器，8 個工具共用同一個鎖與 `createCtl()` / MCP server | `@modelcontextprotocol/sdk`、zod |
| `scripts/usage.mjs` | 解析用量頁文字：百分比與中英文重設時間 / Usage text parser | Node.js |
| `scripts/gemini-ctl.swift` | 每次呼叫執行一個 `op`：`info`、`tree`、`press`、`selectRow`、`set`、`position`、`menu`、`menuList`；以 JSON 回傳 / One AX operation per call | Swift、ApplicationServices、AppKit |
| 鎖檔 / Lock file | CLI 與 MCP 共用，同時只允許一個操作；過期鎖（程序已結束）會清掉 / Shared single-operation lock | `fs.writeFileSync(..., { flag: "wx" })` |
| helper 快取 / Helper cache | 以 Swift 原始碼 SHA-256 前 12 碼命名，原始碼改了才重編 / Rebuilt only when the source changes | `xcrun swiftc -O` |

## 4. 主要流程 / Workflow

最核心的流程：`gemini-ctl ask "<文字>"`（MCP 的 `ask` 工具相同）。

The core flow: `gemini-ctl ask "<text>"` (the MCP `ask` tool is identical).

```mermaid
sequenceDiagram
    autonumber
    actor U as 使用者 / User
    participant CLI as gemini-ctl
    participant L as 鎖檔 / lock
    participant H as Swift helper
    participant G as Gemini app
    U->>CLI: ask "文字" --timeout 180
    CLI->>L: 建立鎖檔（已有存活程序 → 結束碼 3）
    CLI->>H: op info
    H-->>CLI: screens, windows, front
    opt 視窗不在副螢幕 / not on second screen
        CLI->>H: op position
    end
    CLI->>H: op tree
    H-->>CLI: 介面節點 / UI nodes
    CLI->>CLI: 忙碌或有草稿 → 結束碼 3
    CLI->>H: op set AXTextArea = 文字
    H->>G: 設定輸入框值 / set value
    CLI->>CLI: 讀回值不同 → 清空，不送出
    CLI->>H: op press send_button
    H->>G: AXPress
    loop 每秒輪詢至逾時 / poll each second
        CLI->>H: op tree
        H-->>CLI: 節點 / nodes
        CLI->>CLI: 不忙碌且回覆連續兩次相同？/ not busy and reply stable?
    end
    CLI-->>U: 回覆印到 stdout / reply on stdout
    CLI->>L: 移除鎖檔 / release lock
```

1. 回覆的定位方式：找到內容等於這次提示的 `AXHeading`，取它之後到下一個 `copy-button` 之間的文字節點，排除「顯示思路」等按鈕文字。/ The reply is the text between this prompt's heading and the next copy button.
2. 送出後若逾時，訊息可能已送出；錯誤訊息會提醒「請勿直接重送」。許多 MCP 用戶端的請求逾時比 180 秒短。/ After a timeout the message may already be sent; check the app before resending.
3. 時間上限 / Time limits：helper 編譯 180 秒、每次 helper 呼叫 60 秒（stdout 上限 32 MB）、一般狀態等待（新對話、切模式等）6 秒每 300 毫秒輪詢、回覆等待預設 180 秒每 1 秒輪詢。/ Helper build 180 s, each helper call 60 s (32 MB stdout cap), state waits 6 s polled every 300 ms, reply wait 180 s polled every second.
4. 結束碼 / Exit codes：`1` 參數錯誤、`2` 操作失敗、`3` app 忙碌／有草稿／另一個操作進行中、`4` 條件不符、`5` 等待逾時。/ 1 usage, 2 failure, 3 busy or locked, 4 precondition, 5 timeout.

## 5. 資料模型與介面 / Data Model & Interfaces

### `gapp` 與平行對話 / `gapp` and parallel chats

給 AI 與腳本用的主要入口：一行跑完、最多 5 個對話平行、不搶前景。/ The main entry for agents: one-shot runs, up to five parallel chats, no focus stealing.

| CLI | MCP（`gemini-app-mcp`，不需安裝套件 / no dependencies） | 作用 / Action |
|---|---|---|
| `gapp -p "…" [--model Neon] [--mode task] [--file 路徑] [--window App \| --screen main] [--chat 編號] [--no-wait] [--json]` | `gemini_run` | 跑一個對話 / Run a prompt |
| `gapp result <編號>` | `gemini_result` | 取回覆 / Fetch a reply |
| `gapp status`、`gapp list` | `gemini_status`、`gemini_list` | 狀態與最近的工作 / State and recent jobs |
| `gapp delete <編號>…` | `gemini_delete` | 永久刪除自己開的對話 / Delete chats it created |

- 附檔時 Gemini 會閃到前面約 0.1 秒，程式馬上還原前景。/ Attaching files flashes Gemini for about 0.1 s.
- 檔案與截圖會傳給 Google；金鑰類檔名會擋，內容不檢查。/ Files and screenshots go to Google; secret-looking names are refused.
- 使用說明給 AI 看的版本在 `skills/gemini-app/SKILL.md`。/ Agent guide: `skills/gemini-app/SKILL.md`.

### CLI 子命令 / CLI commands

| 指令 / Command | 作用 / Action |
|---|---|
| `gemini-ctl status` | 視窗、副螢幕、前景 app、模式、模型、忙碌、草稿（JSON）/ State as JSON |
| `gemini-ctl place` | 視窗移到副螢幕 / Move to second screen |
| `gemini-ctl new` | 開新對話 / New conversation |
| `gemini-ctl mode chat\|task` | 切換對話／任務（只有新對話能切）/ Switch mode |
| `gemini-ctl model next\|prev\|<名稱>` | 切換模型 / Switch model |
| `gemini-ctl ask <文字> [--timeout 秒]` | 送到目前對話，回覆印到 stdout（預設 180 秒）/ Send and print reply |
| `gemini-ctl open <對話名>` | 開啟側欄或「對話」選單裡的對話 / Open conversation |
| `gemini-ctl quota --allow-focus` | 讀 5 小時／每週用量；Gemini 會跳到前景，之後不會自動還原 / Read usage; focuses Gemini |

### MCP 工具 / MCP tools

伺服器名稱 `gemini-ctl`，傳輸為 stdio。/ Server name `gemini-ctl`, stdio transport.

| 工具 / Tool | 參數 / Parameters | 回傳 / Returns |
|---|---|---|
| `status` | 無 / none | 狀態 JSON / state JSON |
| `place` | 無 / none | 視窗位置 JSON / window JSON |
| `new` | 無 / none | 「已開新對話」 |
| `mode` | `mode`: `chat` \| `task` | 「模式：…」 |
| `model` | `model`: `next`、`prev` 或名稱 / or a name | 「模型：…」 |
| `ask` | `text`；`timeout_seconds`（1–600，預設 180）| 回覆文字 / reply text |
| `open` | `name` | 對話標題 / conversation title |
| `quota` | `allow_focus`（預設 `false`，不是 `true` 就什麼都不做）| `[{name, used, resets_at}]` |

錯誤以 `isError: true` 與訊息文字回傳。/ Errors return `isError: true` with a message.

### helper 協定 / Helper protocol

Node 以單一 JSON 參數呼叫 helper，helper 從 stdout 回一個 JSON 物件；失敗時為 `{ "error": "<code>", "message": "…" }`（例如 `not_trusted`、`not_running`、`no_window`、`press_failed`、`disabled`、`bad_request`）。

Node calls the helper with one JSON argument and reads one JSON object from stdout; failures look like `{ "error": "<code>", "message": "…" }`.

| `op` | 用途 / Purpose |
|---|---|
| `info` | 前景 app、螢幕清單、視窗清單 / front app, screens, windows |
| `tree` | 視窗的介面節點（深度、role、id、title、desc、help、value、selected）/ UI nodes |
| `press` | 依 `match`（role、id、name、help、value、subrole）找到元素並 AXPress / press element |
| `set` | 設定元素值並回傳實際值 / set value |
| `selectRow` | 在設定視窗選取列 / select a row |
| `position` | 移動視窗 / move window |
| `menu`、`menuList` | 執行或列出選單項目 / run or list menu items |

### 用量資料 / Quota shape

```json
[{ "name": "5 小時", "used": 42, "resets_at": 1766000000 },
 { "name": "每週", "used": 10, "resets_at": 1766400000 }]
```

`resets_at` 為 Unix 秒，由「下午 3:20」「明天 9:00」「2 小時 5 分鐘後」等文字推算。/ `resets_at` is Unix seconds parsed from relative or clock text. 上例數值為示意。/ Values above are illustrative.

## 6. 技術棧 / Tech Stack

| 層 / Layer | 技術 / Technology | 選用原因 / Why |
|---|---|---|
| 執行環境 / Runtime | Node.js ≥ 20（ESM）| `node:test` 內建、MCP SDK 官方支援 / Built-in test runner, official MCP SDK |
| MCP | `@modelcontextprotocol/sdk` ^1.32.2 | `McpServer` + `StdioServerTransport` |
| 參數驗證 / Validation | zod ^4.6.7 | 工具輸入的型別與範圍 / Tool input schemas |
| 介面自動化 / UI automation | Swift + `AXUIElement`（ApplicationServices）| 直接操作元素，不用座標與全域按鍵 / Element-level control without coordinates |
| 編譯 / Build | `xcrun swiftc -O`（Xcode Command Line Tools）| 首次執行時就地編譯，無需另外發佈二進位檔 / Compiled on first run |
| 測試 / Tests | `node --test` | 零額外依賴 / No extra dependencies |

## 7. 目錄結構 / Directory Layout

```text
.
├── package.json              # bin：gemini-ctl、gemini-ctl-mcp、gapp、gemini-app-mcp；僅限 darwin / bins, macOS only
├── package-lock.json
├── scripts/
│   ├── gemini-ctl.mjs        # CLI、createCtl、鎖、helper 編譯 / CLI and control logic
│   ├── gemini-ctl.swift      # AX helper（每次一個 op）/ accessibility helper
│   ├── mcp.mjs               # MCP stdio 伺服器（低階 8 個工具）/ low-level MCP server
│   ├── gapp.mjs              # gapp CLI：一行跑完、平行對話 / one-shot and parallel CLI
│   ├── gemini-jobs.mjs       # gapp 與 gemini-app-mcp 共用的工作管理 / shared job runner
│   ├── gemini-mcp.mjs        # gemini-app-mcp：給 AI 用的 MCP 伺服器 / agent-facing MCP server
│   └── usage.mjs             # 用量頁解析 / usage parser
├── test/
│   ├── gemini-ctl.test.js    # 控制邏輯（假 run 函式）/ control logic with fake runner
│   ├── gemini-jobs.test.js   # gapp 工作管理 / gapp jobs
│   ├── mcp.test.js           # MCP 伺服器與 CLI 符號連結 / MCP server and bin symlink
│   ├── usage.test.js         # 用量解析 / usage parser
│   └── fake-helper.mjs       # 唯讀假 helper / read-only fake helper
├── skills/gemini-app/SKILL.md # 給 AI 代理的使用說明 / agent guide
├── assets/brand/             # Logo
└── .github/workflows/readme-ver.yml   # README 標題版本號 / README version
```

## 8. 安裝與執行 / Setup & Run

前置需求 / Prerequisites：macOS、Node.js 20 以上、Xcode Command Line Tools（`xcode-select --install`）、已登入的 Gemini Mac app、兩個螢幕。

```sh
npm install
npm link
gemini-ctl status
```

第一次執行會用 `xcrun swiftc` 把 `scripts/gemini-ctl.swift` 編成執行檔，放在 `~/Library/Caches/gemini-ctl/`。

On first run `xcrun swiftc` compiles `scripts/gemini-ctl.swift` into `~/Library/Caches/gemini-ctl/`.

### 輔助使用權限 / Accessibility permission

權限要**你自己授予**：系統設定 → 隱私權與安全性 → 輔助使用，打開執行這支指令的程式（終端機，或啟動 MCP 伺服器的那個 app）。本工具不會代按，也不會改系統設定。拿到這個權限的程式可以操作電腦上的其他 app，只授予你信任的程式。

**You grant it yourself** in System Settings → Privacy & Security → Accessibility for the program that runs the command (Terminal, or the app hosting the MCP server). The tool never clicks it for you or changes system settings. A program with this permission can control other apps, so grant it only to programs you trust.

### MCP 用戶端設定 / MCP client config

建議給 AI 用 `gemini-app-mcp`（平行、不搶前景）；`gemini-ctl-mcp` 是低階的 8 個工具。/ Use `gemini-app-mcp` for agents; `gemini-ctl-mcp` exposes the eight low-level tools.

```json
{ "mcpServers": { "gemini-app": { "command": "gemini-app-mcp" } } }
```

Claude Code：

```sh
claude mcp add gemini-app -- gemini-app-mcp
```

### 環境變數 / Environment variables

| 變數 / Variable | 必填 / Required | 說明 / Description |
|---|---|---|
| `GEMINI_CTL_HELPER` | 否 / No | 指定 helper 執行檔路徑，略過編譯（測試用假 helper）/ Helper path, skips the build |
| `GEMINI_CTL_CACHE` | 否 / No | helper 編譯輸出目錄，預設 `~/Library/Caches/gemini-ctl` / Build cache directory |
| `GEMINI_CTL_LOCK` | 否 / No | 鎖檔路徑，預設 `~/.local/state/gemini-ctl.lock` / Lock file path |
| `FAKE_HELPER_LOG` | 否 / No | 僅測試：假 helper 把收到的 `op` 記到此檔 / Test only: fake helper op log |

不需要任何 API 金鑰或 Google 帳號憑證；使用的是已登入的 Gemini app。/ No API keys or credentials; it uses the signed-in app.

## 9. 測試 / Testing

```sh
npm test        # node --test test/*.test.js
```

共 29 個測試，用假的 app 節點與假 helper（`GEMINI_CTL_HELPER` 指向 `test/fake-helper.mjs`，唯讀），不碰真的 Gemini app。`test/mcp.test.js` 需要先 `npm install`（MCP SDK）。

29 tests using fake UI nodes and a read-only fake helper, never touching the real app. `test/mcp.test.js` needs `npm install` first for the MCP SDK.

| 檔案 / File | 測試數 / Tests | 涵蓋 / Covers |
|---|---|---|
| `gemini-ctl.test.js` | 12 | ask 寫入與送出、忙碌／草稿／單螢幕不送、內容不符清掉、place、mode、quota 預設不開、回覆判讀、模型清單、對話比對、鎖檔、參數解析 / control logic |
| `mcp.test.js` | 4 | 列出 8 個工具、quota 預設不碰 app、同時只允許一個操作、經 bin 符號連結執行 CLI / MCP server |
| `usage.test.js` | 1 | 5 小時與每週用量解析 / usage parsing |
| `gemini-jobs.test.js` | 12 | `gapp` 平行工作、附檔、金鑰檔名擋下、刪除對話 / parallel jobs, files, secret-name guard, delete |

## 10. 部署與 CI/CD / Deployment & CI/CD

本機工具：以 `npm link` 安裝四個指令（`gemini-ctl`、`gemini-ctl-mcp`、`gapp`、`gemini-app-mcp`）到 PATH，helper 在使用者的 Mac 上首次執行時編譯。`package.json` 為 `private: true`，不發佈到 npm。GitHub Actions 只負責 README 版本號，不跑測試；測試在本機以 `npm test` 執行。

A local tool: `npm link` puts the four commands on PATH and the helper compiles on the user's Mac on first run. The package is `private: true` and not published to npm. GitHub Actions only maintains the README version; tests run locally with `npm test`.

```mermaid
flowchart LR
    DEV["開發者 / Developer"] -->|"npm test"| T["node --test<br/>29 tests"]
    DEV -->|"git push"| GH["GitHub 預設分支<br/>default branch"]
    GH --> RV["Actions: README version<br/>readme-ver.yml<br/>更新標題 ver N"]
    RV -->|"commit [skip ci]"| GH
    GH -->|"git clone"| MAC["使用者 Mac / User's Mac"]
    MAC -->|"npm install + npm link"| BIN["gemini-ctl<br/>gemini-ctl-mcp"]
    BIN -->|"首次執行 xcrun swiftc"| HELPER["helper 執行檔<br/>~/Library/Caches/gemini-ctl/"]
```

| Workflow | 觸發 / Trigger | 做什麼 / What it does |
|---|---|---|
| `README version`（`.github/workflows/readme-ver.yml`）| push 到預設分支（略過 bot 自己的提交）/ push to the default branch | 計算非 bot 的 commit 數 N，把 README 標題改成 `· ver N` 並推回（`[skip ci]`）/ Writes `· ver N` into the README title |

## 11. 安全與限制 / Security & Limitations

**安全 / Security**

- 輔助使用權限由使用者自己授予；工具不代按、不改系統設定。/ The user grants accessibility access; the tool never does.
- 不代按「允許」之類的確認鈕，也不新增資料夾授權；app 跳出確認時要使用者自己處理，`ask` 會等到逾時。/ Never clicks permission or Allow prompts.
- `ask` 會送出真實內容；寫入值與原文不符時清空、不送出。/ Sends real content, but only after verifying the text.
- `quota` 預設不執行，必須明確加 `--allow-focus` 或 `allow_focus: true`。/ Quota is opt-in because it focuses the app.
- 沒有網路請求、沒有金鑰；helper 只操作 bundle id `com.google.GeminiMacOS`（或名為 Gemini 的一般 app）。/ No network calls or secrets; only targets the Gemini app.

**已知限制 / Known limitations**

- 只允許一個操作：CLI 與 MCP 共用鎖檔，第二個操作直接失敗、不排隊。鎖只擋本工具，擋不住使用者或其他自動化同時操作 app。/ One operation at a time; the lock only covers this tool.
- 需要副螢幕。除了 `status` 與 `quota`，操作 app 的指令會先把視窗移到副螢幕。/ Requires a second screen.
- app 正在產生回覆時不動它；`new`、`mode`、`ask`、`open` 遇到輸入框有草稿也不動它。/ Hands off while busy or with a draft.
- 依賴 Gemini app 目前的介面結構與繁體中文介面文字（選單、「新對話」、「用量限制」等）；app 改版或換語言可能失效。/ Depends on the current UI and Traditional Chinese labels.
- `ask` 讀回的是畫面上的文字，段落空行可能不見；圖片、檔案等非文字內容讀不到。/ Text only; blank lines may be lost.
- 第一次編譯與每次呼叫 helper 時，MCP 伺服器會暫時無法回應其他請求（同步 `execFileSync`）。/ The MCP server blocks during helper calls.
- `quota` 會讓 Gemini 跳到前景，之後不會自動還原。/ Quota leaves Gemini in front.

## 12. 開發方法與歷程 / Development Method & History

### 開發方法 / Method

- **從既有工具抽出 / Extracted from an existing tool**：`gemini-ctl.mjs`、`gemini-ctl.swift` 與其測試原本在作者另一個自動化 repo 內，2026-12-11 以單一 commit（`5923a13`）搬來做成獨立專案，並同時加上 `package.json` 的 bin、MCP 伺服器與 README。來源 repo 被規定為唯讀。/ The CLI, Swift helper and tests lived in the author's other automation repo and were moved here in one commit on 2026-12-11, gaining bins, the MCP server and a README; the source repo was treated as read-only.
- **AI 協作開發 / AI-assisted development**：該 commit 的訊息就是交給 Claude 的需求，與 Claude 共同署名，並逐條列出限制：quota 等會搶前景的動作預設不做、不代按「允許」、同時只允許一個操作、不放個人資料或 token、實機只准跑 `status`。/ That commit message is the brief given to Claude (co-authored) and lists the constraints: focus-stealing actions opt-in, never click Allow, one operation at a time, no personal data or tokens, only `status` against the real app.
- **測試 / Testing**：`node --test` 在本機執行，16 個測試全部透過可注入的 `run`／`sleep`／`now` 與唯讀假 helper，不碰真的 app；搬移時把測試中的範例對話名換成中性字串，斷言不變（commit 中的 `TEST_CHANGE` 紀錄）。沒有 CI 測試。/ 16 local `node --test` tests use injectable `run`, `sleep`, `now` and a read-only fake helper; sample conversation names were neutralised during the move with assertions unchanged. No CI tests.
- **分支與版本 / Branching and versioning**：單一 `main` 分支，沒有 PR；`readme-ver.yml` 把人為 commit 數寫進標題，套件版本固定 `0.1.0`。/ Single `main` branch; `readme-ver.yml` numbers the title; the package stays at `0.1.0`.

### 時間軸 / Timeline

```mermaid
timeline
    title Gemini App AI Link 開發歷程 / History
    2026-12-11 : 建立 repo : 搬入 gemini-ctl CLI 與 Swift helper : 新增 MCP stdio 伺服器與 8 個工具 : 16 個 node test 測試
    2026-12-17 : 更名 Gemini App AI Link : Logo 與 ver N 標題 : README 統一規格
    2026-12-18 : Logo 改為專案圖形加小 CT 簽名
```

### 關鍵決策 / Key Decisions

| 日期 / Date | 決策 / Decision | 原因 / Why | 影響 / Impact |
|---|---|---|---|
| 2026-12-11 | 以 macOS 輔助使用 API（`AXUIElement`）操作元素，不用座標或全域按鍵（`scripts/gemini-ctl.swift`）/ Element-level Accessibility API instead of coordinates or global keys | README：座標與全域按鍵會搶走游標與鍵盤，視窗一動就失效 / Coordinates and global keys steal input and break when windows move | Gemini 可在副螢幕背景操作；代價是依賴 app 目前的介面文字 / Background control on the second screen, tied to current UI labels |
| 2026-12-11 | 從原 repo 抽出成獨立專案，`package.json` 提供 `gemini-ctl` 與 `gemini-ctl-mcp` 兩個 bin（`5923a13`）/ Extracted into a standalone package with two bins | commit 需求：做成獨立專案 / Stated in the commit brief | 可單獨 `npm link` 安裝並接進 MCP 用戶端 / Installable on its own and usable from MCP clients |
| 2026-12-11 | MCP 伺服器用官方 `@modelcontextprotocol/sdk`，參數以 zod 驗證（`scripts/mcp.mjs`）/ Official MCP SDK with zod schemas | commit 需求指定官方 SDK / Specified in the brief | 工具輸入有型別與範圍限制，例如 `timeout_seconds` 1–600 / Typed, bounded tool inputs |
| 2026-12-11 | `quota` 與任何會讓 app 跳到前景的動作預設不做，需 `--allow-focus`／`allow_focus: true` / Focus-stealing actions are opt-in | commit 需求：搶前景的動作要明確參數 / The brief required explicit opt-in | MCP 用戶端不會意外打斷使用者正在用的 app / Clients cannot interrupt the user by accident |
| 2026-12-11 | CLI 與 MCP 共用一個 `wx` 鎖檔，第二個操作直接失敗不排隊 / One shared `wx` lock file; a second operation fails instead of queueing | commit 需求：同時只允許一個操作 / The brief required one operation at a time | 結束碼 3 表示忙碌或已有操作；過期鎖自動清除 / Exit code 3 when busy; stale locks are cleared |
| 2026-12-11 | 不代按「允許」類確認鈕、不改系統設定，輔助使用權限由使用者自己授予 / Never click Allow prompts or change system settings | commit 需求：不代按允許 / The brief forbids clicking Allow | 遇到權限確認時 `ask` 等到逾時，由使用者處理 / `ask` waits for the user on permission prompts |
| 2026-12-11 | Swift helper 不提交二進位檔，首次執行以 `xcrun swiftc -O` 編譯並以原始碼 SHA-256 命名快取 / No committed binary; compiled on first run and cached by source hash | 程式行為可觀察：原始碼改了才重編 / Observable: rebuilds only when the source changes | 使用者需安裝 Xcode Command Line Tools / Users need the Xcode Command Line Tools |

## 13. 術語表 / Glossary

| 術語 / Term | 說明 / Meaning |
|---|---|
| MCP（Model Context Protocol） | 讓 AI 用戶端呼叫外部工具的開放協定 / Open protocol for AI clients to call external tools |
| stdio 傳輸 / transport | MCP 用戶端以子程序標準輸入輸出交換 JSON-RPC / JSON-RPC over a child process's stdin and stdout |
| JSON-RPC | 以 JSON 表示請求與回應的遠端呼叫格式 / Remote-call format using JSON messages |
| zod | TypeScript／JavaScript 的資料結構驗證庫 / Schema validation library for JS |
| 輔助使用 API / Accessibility API（AX） | macOS 讓輔助程式讀取並操作其他 app 介面的 API / macOS API to inspect and drive other apps' UI |
| `AXUIElement` | AX API 中代表單一介面元素的物件 / The AX object for one UI element |
| `AXPress` | 對按鈕等元素執行「按下」的 AX 動作 / AX action that presses an element |
| 輔助使用權限 / Accessibility permission | 系統設定中允許程式控制其他 app 的授權 / The system grant that lets a program control other apps |
| bundle id | macOS app 的唯一識別碼，例如 `com.google.GeminiMacOS` / Unique macOS app identifier |
| `xcrun swiftc` | 透過 Xcode 工具鏈呼叫 Swift 編譯器 / Invokes the Swift compiler from the Xcode toolchain |
| `npm link` | 把套件的 bin 指令全域連結到 PATH / Links a package's bins onto PATH |
| `wx` 旗標 / flag | 檔案不存在才建立，已存在就失敗，用來做鎖 / Create-if-absent file flag used as a lock |
| `node --test` | Node.js 內建的測試執行器 / Node's built-in test runner |
| 副螢幕 / Second screen | 第二個顯示器，本工具把 Gemini 視窗放在這裡 / The secondary display that hosts the Gemini window |

## 14. 版本、作者與授權 / Versioning, Author & License

每次推送到預設分支即為新版本，標題的 ver N = 人為 commit 數 / Every push to the default branch is a new version; ver N in the title counts human commits.

套件版本 / Package version：`0.1.0`（`package.json`）。

作者 / Author: Chase Tseng · https://chase5ws.com · GitHub @chase5ws

授權 / License: MIT，見 [LICENSE](../LICENSE)。/ MIT, see [LICENSE](../LICENSE). Gemini 為 Google 的商標；本專案與 Google 無關。/ Gemini is a Google trademark; this project is not affiliated with Google.
