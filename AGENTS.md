# AGENTS.md — Script Simulator AI 協作開發指南

本檔案供 AI 程式助手（Cursor、Claude Code、Codex、Gemini、Antigravity、Copilot 等）快速掌握專案架構、紅線與驗收流程。

## 1. 專案定位與執行環境
- **純前端、零建置、零執行期依賴**：原生瀏覽器 ES Modules（`<script type="module">`），直接開靜態伺服器（`python3 -m http.server 8080`）即可運行。
- **CSS 規則（重要）**：`tailwind.min.css` 為**預編譯靜態檔**，專案沒有 Tailwind CLI 建置流程。新增自訂樣式、主題色或動畫請一律寫在 `css/app.css`，**切勿假設未編譯過的 Tailwind 任意值類別（arbitrary classes）會生效**。
- **測試環境**：Node.js 18+ 原生 `node:test`，執行 `npm test`（目前 18 個測試檔、共 158 項測試）。

## 2. 模組地圖與核心資料流
資料流向：`state.js`（單一狀態源）→ `prompt-builder.js`（提示詞組裝＋XML 解析）→ `story-engine.js`（串流協調與自動同步）→ `providers/*`（各家 API 實作）→ `storage.js`（分離持久化）。

| 檔案 | 職責 |
| :--- | :--- |
| `index.html` | 完整 UI 骨架、側邊欄分頁與所有彈窗（無前端框架） |
| `css/app.css` | 5 套主題 CSS 變數（`--ui-canvas/surface/card/input/border/text/accent`）、排版與元件樣式 |
| `js/state.js` | `appState`、`runtime`、`SURFACE_PRESETS`、`DEFAULT_UI_PREFS`、多幕（`acts`）與摘要分頁（`summaryPages`）狀態工具 |
| `js/storage.js` | `localStorage`（劇本與偏好）與 `sessionStorage`（預設金鑰／Token）隔離儲存、匯入消毒、損壞資料去敏匯出、UTF-8 容量計算 |
| `js/prompt-builder.js` | `buildSystemPrompt`（全場在場角色結構化人設模板）、`buildRefreshSuggestionsPrompt`、`extractLiveStreamPreview`、`parseAiOutput` |
| `js/story-engine.js` | 發送推演、串流更新、中斷控制、自動摘要、線索整理與角色深度整理 |
| `js/character-manager.js` | 角色 CRUD、排序（index 0 為主角）、`<new_characters>` 與 `<character_updates>` 套用 |
| `js/timeline.js` | 存檔快照（含 `actId`/`actTitle`）、跨幕還原確認、刪除前自動備份、回溯、撤銷、分支對比與跨幕全文搜尋 |
| `js/cloud-sync.js` | GitHub Secret Gist 私人備份、合併計畫（`planCloudMerge`）與衝突處理 |
| `js/providers/*` | `stream-utils.js`（SSE 讀取、429/503 重試退避、逾時守衛）、`error-utils.js`、各供應商實作（`gemini`/`groq`/`openai`/`claude`/`xai`/`mock`） |
| `js/app.js` | 精簡啟動入口（初始化狀態、註冊引擎與時間軸 hooks、觸發首屏渲染與事件綁定） |
| `js/ui/*` | UI 模組化層：`dom.js`、`feedback.js`（`refreshIcons`／Toast／彈窗）、`render.js`、`bindings.js`、`ai-settings.js`、`avatar-picker.js`、`model-guide.js` |
| `js/vendor/lucide.min.js` | 本地化 Lucide 圖示庫（完全脫離外部 CDN） |

## 3. AI 輸出 XML 契約（修改提示詞或解析器時必須同步維護）
`js/prompt-builder.js` 依賴以下 6 組標籤，改動任何標籤格式都須同步更新 `extractLiveStreamPreview`、`parseAiOutput` 與 `tests/parser.test.js`：
1. `<thinking>...</thinking>`：幕後思考（核對空間格局、在場位置與全場角色人設）
2. `<new_characters>[...]</new_characters>`：新登場具名角色 JSON 陣列（自動插至主角下方）
3. `<character_updates>[...]</character_updates>`：既有角色 `active` / `location` / `relationship` / `status` / `outfit` 增量更新
4. `<clue_updates>{"add":[],"update":[],"remove":[]}</clue_updates>`：關鍵線索／變數增修刪
5. `<suggestions>A | B | C</suggestions>`：玩家行動選項（3 項，以 `|` 分隔）
6. `<director_ideas>A | B | C</director_ideas>`：導演推進靈感（3 項，以 `|` 分隔）

## 4. 不可破壞的紅線（Invariants）
- **金鑰不落地與去敏**：API Key（依供應商與 OpenAI 相容 `baseUrl` 分流）與 GitHub Token 預設僅存 `sessionStorage`，僅使用者勾選才寫入 `localStorage`；禁止把金鑰拼進 URL query 或印到 `console.log`；Gist 必須強制 `public: false` 並經 `stripSensitiveKeys`，損壞儲存下載必經 `sanitizeRawStorageForExport`。
- **XSS 防護**：所有寫入 `innerHTML` 的動態文字一律先經 `escapeHtml()`；AI 輸出先轉義再套輕量 Markdown。
- **離線與防呆**：呼叫 Lucide 圖示一律透過 `refreshIcons()`（或先檢查 `typeof lucide !== 'undefined'`），禁止裸呼叫 `lucide.createIcons()`。
- **時間軸資料安全**：會改動或刪減對話的操作（回溯、撤銷、還原快照、刪除訊息）皆須先呼叫 `createSnapshotRecord` 自動備份。
- **人物角色約定**：`script.characters[0]` 永遠代表主角；「鎖定狀態與服裝（`statusLocked`）」仍須允許 `active`（在場／離場）同步；`relationship` 僅適用於非主角。

## 5. 架構與樣式邊界（請持續遵守）
- **嚴格 CSP 與零內聯樣式**：`index.html` 已收緊為 `script-src 'self'` 且 `style-src` 不含 `'unsafe-inline'`，禁止在 HTML 或 JS 模板中寫入內聯 `style="..."` 屬性（動態排版改用 CSS class 或 DOM `.style` 屬性）。
- **零 `!important` 原則**：`css/app.css` 已全面移除 `!important`，新增覆蓋樣式請以合理選擇器權重處理，避免重新引入 `!important`。
- **維持既有 `tests/` 相容性**：不要破壞既有測試對提示詞關鍵欄位（如 `【主角／玩家】`、`核對所有在場角色的精確位置與相對距離`、`外觀：`、`性格：` 等）的斷言。

## 6. 修改後的必做驗收
每次改動完成後，請務必執行以下檢查並確認 0 錯誤：
```bash
node --check js/*.js js/providers/*.js js/ui/*.js
npm test
```
