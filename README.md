# Gemini App AI Link · ver 7

<p align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/brand/logo-dark.png"><img src="assets/brand/logo.png" width="128" alt="Gemini App AI Link logo"></picture></p>

gemini-ctl

Started: 2026-12

Control the Gemini Mac app from the command line and over MCP.

用 macOS 輔助使用（AXUIElement）在背景操作 Gemini Mac app：不用滑鼠座標、不送全域按鍵。非 Google 官方工具。

## 安裝

需要：macOS、Node.js 18 以上、Xcode Command Line Tools（`xcode-select --install`）、已登入的 Gemini Mac app、兩個螢幕。

在這個專案資料夾執行：

```sh
npm install
npm link
gemini-ctl status
```

第一次執行會用 `xcrun swiftc` 把 `scripts/gemini-ctl.swift` 編成執行檔，放在 `~/Library/Caches/gemini-ctl/`。

## 輔助使用權限

權限要**你自己授予**：系統設定 → 隱私權與安全性 → 輔助使用，打開執行這支指令的程式（終端機，或啟動 MCP 伺服器的那個 app）。本工具不會代按，也不會改系統設定。

拿到這個權限的程式可以操作電腦上的其他 app，只授予你信任的程式。

## 子命令

| 指令 | 作用 |
|---|---|
| `gemini-ctl status` | 視窗、是否在副螢幕、前景 app、模式、模型、是否忙碌、有無草稿 |
| `gemini-ctl place` | 視窗移到副螢幕 |
| `gemini-ctl new` | 開新對話 |
| `gemini-ctl mode chat\|task` | 切換對話／任務（只有新對話能切） |
| `gemini-ctl model next\|prev\|<名稱>` | 切換模型 |
| `gemini-ctl ask <文字> [--timeout 秒]` | 送到目前對話，回覆印到 stdout（預設等 180 秒） |
| `gemini-ctl open <對話名>` | 開啟側欄或「對話」選單裡的對話 |
| `gemini-ctl quota --allow-focus` | 讀 5 小時／每週用量；**Gemini 會跳到前景**，之後不會自動還原 |

結束碼：`1` 參數錯誤、`2` 操作失敗、`3` app 忙碌／有草稿／另一個操作進行中、`4` 條件不符、`5` 等待逾時。

## MCP 伺服器

stdio 伺服器，指令是 `gemini-ctl-mcp`。用戶端設定範例：

```json
{ "mcpServers": { "gemini-ctl": { "command": "gemini-ctl-mcp" } } }
```

| 工具 | 參數 |
|---|---|
| `status`、`place`、`new` | 無 |
| `mode` | `mode`: `chat` 或 `task` |
| `model` | `model`: `next`、`prev` 或模型名稱 |
| `ask` | `text`；`timeout_seconds`（1–600，預設 180） |
| `open` | `name` |
| `quota` | `allow_focus`（預設 `false`，不是 `true` 就什麼都不做） |

許多 MCP 用戶端的請求逾時比 180 秒短。逾時時訊息可能已經送出，先用 app 確認，不要直接重送。

## 限制

- 只允許一個操作：CLI 與 MCP 共用鎖檔 `~/.local/state/gemini-ctl.lock`，第二個操作直接失敗、不排隊。鎖只擋本工具，擋不住使用者或其他自動化同時操作 app。
- 不代按「允許」之類的確認鈕，也不新增資料夾授權。app 跳出確認時要你自己處理，`ask` 會等到逾時。
- 需要副螢幕。除了 `status` 與 `quota`，操作 app 的指令會先把視窗移到副螢幕。
- app 正在產生回覆時不動它；`new`、`mode`、`ask`、`open` 遇到輸入框有草稿也不動它。
- 依賴 Gemini app 目前的介面結構與繁體中文介面文字（選單、「新對話」、「用量限制」等）。app 改版或換語言可能失效。
- `ask` 讀回的是畫面上的文字，段落空行可能不見；圖片、檔案等非文字內容讀不到。
- 第一次編譯與每次呼叫 helper 時，MCP 伺服器會暫時無法回應其他請求。

## 測試

```sh
npm test
```

測試用假的 app 與假 helper（`GEMINI_CTL_HELPER`），不碰真的 Gemini app。
