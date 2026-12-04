# 劇本推演工坊（Script Simulator）

純前端零建置的**互動式文字劇本模擬面板（BYOK 多模型串流）**，整合即時劇情設定、角色檔案管理、長劇本前情提要、AI 思考推演過程展示與分支回朔功能，打開 [index.html](./index.html) 即可在瀏覽器中運行，亦支援直接部署至 GitHub Pages。

---

## 核心特色

- **即時劇本與世界觀編輯**：隨時修改劇本名稱、題材標籤、當前場景、世界觀背景、敘事規則、**前情提要（可一鍵請 AI 自動摘要舊劇情防失憶）**與關鍵線索變數，並即時組裝進 AI System Prompt。
- **角色檔案與自動登場收錄**：管理在場／離場人物的身分、狀態、性格與隱藏動機；AI 回覆若出現 `<new_characters>` 標籤的新具名角色，會自動收錄至主角下方並高亮標記。
- **雙輸入模式與動態靈感**：
  - **行動 / 對話**：以玩家／主角視角推進劇情，下方提供依最新劇情生成的行動選項。
  - **導演指令（OOC）**：以幕後編劇視角指定轉折或直接點擊「自動推進」，並提供導演幕後靈感。
- **可收合 AI 思考推演與節奏控制**：支援檢視 `<thinking>`／原生推理鏈思考過程（可於 AI 設定開關），串流期間自動隱藏未閉合的 XML 中繼標籤；支援調整對話記憶視窗（`12 / 20 / 32 / 48` 則）與每輪回覆篇幅節奏（簡短 / 標準 / 長篇小說）。
- **時間軸分支與一鍵收錄線索**：支援單步「回朔上輪」、任意節點「回朔至此」（自動備份截斷前分支至「回朔節點」分頁）、重新生成、內文即時修改、手動存檔點切換，以及直接從 AI 回覆卡片（或反白文字）一鍵收錄關鍵線索。
- **多劇本管理、小說匯出與容量監控**：內建三套起始劇本（《雨夜檔案：霧都偵探社》、《星艦「方舟七號」的沉默》、《青雲客棧：江湖夜雨》），支援新增、複製、**匯出可閱讀小說 `.md`**（可選含思考／導演指令）、**全劇本打包備份與還原**（不含 API Key），並顯示本機 `localStorage` 5 MB 容量使用條。
- **閱讀體驗與高度自訂介面**：
  - **配色與排版**：內建 5 種背景主題（深海夜藍／極簡純黑／暖炭墨夜／晴晝素白／羊皮紙）、6 色強調色票與進階自訂色票覆寫（畫布／面板／正文／對話引號）、黑體與小說襯線切換、行距（1.5–2.2）與 4 段閱讀欄寬。
  - **位置調整與區塊收放**：支援側邊欄靠左／靠右切換、桌面版邊緣拖曳調寬（260–480px）與 `Ctrl+B` 快速收合、劇情設定分區獨立摺疊，以及頂部場景列、快速靈感列與底部輸入區（專注閱讀模式）一鍵收合。

---

## AI 推演引擎模式

點擊右上角 **「AI 模擬模式 / AI 設定」** 可隨時切換，且支援各引擎專屬「**選型攻略**」懸浮指南：

1. **內建模擬思考（Mock）**：免 API Key，可離線體驗打字機串流效果、角色互動與關鍵字登場機制。
2. **Google Gemini 原生串流**：透過 `generativelanguage.googleapis.com` 原生 `streamGenerateContent` SSE 串流，支援 `thinkingConfig` 思考強度調整（壓低首字延遲）、指數退避重試與自動備援降級。
3. **OpenAI GPT / 相容介面**：支援 OpenAI 官方及相容 `/chat/completions` 端點，內建 **OpenAI GPT（`gpt-4.1-mini`）、DeepSeek（`deepseek-flash`）、OpenRouter（`anthropic/claude-sonnet-5.5`）、Groq（`openai/gpt-oss-120b`）** 一鍵站點預設，並支援 `reasoning_content` 顯示。
4. **Anthropic Claude 原生串流**：直連 `api.anthropic.com/v1/messages`（含瀏覽器直連 CORS 標頭、`thinking_delta` 解析與自動省略 `temperature`），自動正規化交替對話序列並支援 `claude-sonnet-5-5`、`claude-haiku-5-5`、`claude-opus-5-5`。
5. **xAI Grok 原生串流**：內建 `https://api.x.ai/v1` 端點，快速選取 `grok-4.3` 與 `grok-4.7` 模型。

---

## 快速使用

### 本機直接開啟
直接雙擊或透過本機靜態伺服器開啟 [index.html](./index.html) 即可使用（版面樣式已預編譯於本地 [tailwind.min.css](./tailwind.min.css)，僅載入 Lucide 圖示與呼叫遠端 AI API 時需要網路連線）。

### GitHub Pages 部署
1. 進入倉庫的 **Settings → Pages**。
2. **Build and deployment → Source** 選擇 **Deploy from a branch**。
3. Branch 選擇 **`main`**、資料夾選擇 **`/(root)`** 並儲存，稍候即可透過 GitHub Pages 網址直接使用。

---

## 資料儲存與安全防護

- **各引擎與站點金鑰獨立隔離與不落地預設**：Gemini、Claude、xAI 以及 OpenAI 相容模式下各 `Base URL`（如 `api.openai.com`、`api.deepseek.com`、`api.groq.com`、`openrouter.ai`）的 API Key 皆分開獨立儲存，切換引擎或站點網址時不會誤送別家金鑰；預設僅暫存於目前分頁的 `sessionStorage`（關閉分頁即自動清除），並提供一鍵「清除」目前引擎／站點金鑰；若在個人裝置需要長期記住，可手動勾選儲存至本機 `localStorage`。
- **靜態 CSS 與嚴格傳輸防護**：已將 Tailwind Play CDN 改為預編譯本地 [tailwind.min.css](./tailwind.min.css)，移除未經 SRI 驗證的第三方執行期樣式腳本；頁面設有 `Content-Security-Policy`、`no-referrer` 與 Lucide CDN `sha384` SRI 完整性驗證；相容端點強制使用 `https://`，所有劇情文本與 JSON 匯入（上限 5 MB）皆經過轉義與欄位消毒。
- 所有劇本進度、外觀設定皆儲存在瀏覽器本機（`script_forge_studio_v1`），不會上傳至任何第三方後端（僅在設定真實 AI 模式時直接向你指定的模型 API 發送請求）。

---

## 專案目錄結構（原生 ES Modules，免建置）

```text
script-simulator/
├── index.html                  # 主介面結構（載入 tailwind.min.css、css/app.css 與 js/app.js）
├── tailwind.min.css            # 預編譯本地 Tailwind 樣式表
├── package.json                # 啟用 Node ESM 測試腳本（無第三方依賴）
├── css/
│   └── app.css                 # 主題色票、閱讀排版、手機可視高度與動畫樣式
├── js/
│   ├── app.js                  # 主控制器：畫面渲染、主題設定、選型指南與事件綁定
│   ├── state.js                # 預設劇本、全局狀態、執行期旗標與純工具函式
│   ├── storage.js              # localStorage / sessionStorage 隔離儲存與 JSON 消毒
│   ├── story-engine.js         # 串流協調器、多引擎分派與長劇本自動摘要
│   ├── character-manager.js    # 角色 CRUD 與新角色自動插入主角下方
│   ├── timeline.js             # 分支快照、任意節點回朔與單步撤銷
│   ├── prompt-builder.js       # 系統提示詞組裝與 AI 串流／標籤解析器
│   ├── export.js               # Markdown 小說匯出與剪貼簿工具
│   └── providers/
│       ├── gemini.js           # Google Gemini 原生 SSE 串流與自動備援
│       ├── openai.js           # OpenAI / DeepSeek / OpenRouter / Groq 相容串流
│       ├── claude.js           # Anthropic Claude 原生 Messages SSE 串流
│       ├── xai.js              # xAI Grok 串流介面
│       └── mock.js             # 內建離線模擬思考引擎
└── tests/
    ├── parser.test.js          # 提示詞、串流預覽、XML 標籤與 Claude 序列測試
    ├── storage.test.js         # 金鑰隔離儲存與匯入劇本消毒測試
    └── timeline.test.js        # 時間軸分支回朔、撤銷與新角色插入測試
```

### 本機開發與執行單元測試

> 注意：因採用瀏覽器原生 ES Modules（`<script type="module">`），本機開啟請使用任意靜態伺服器（GitHub Pages 直接支援免設定）：

```bash
# 啟動本機靜態預覽
python3 -m http.server 8080

# 執行內建單元測試（需 Node.js 18+，免安裝任何套件）
node --test tests/*.test.js
```
