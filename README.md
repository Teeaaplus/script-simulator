# 劇本推演工坊（Script Simulator）

> 🌐 **線上立即體驗**：[https://teeaaplus.github.io/script-simulator/](https://teeaaplus.github.io/script-simulator/)

純前端、零建置、無第三方執行期依賴的**互動式文字劇本模擬面板**。整合多幕章節上下文、分頁式長期記憶摘要、全場角色人設模板與狀態自動同步、時間軸分支回朔、跨幕全文搜尋、多供應商 BYOK 原生串流與 GitHub Secret Gist 私人雲端同步，打開線上網址或於本機啟動靜態伺服器即可運行。

## 核心功能

### 劇情與記憶管理

- **多幕章節與本幕空間格局小抄**：以分幕方式切分長篇劇本，每幕擁有獨立場景、空間格局小抄（`sceneLayout`，供 AI 核對相對位置與動線）、對話紀錄與存檔點；開啟新一幕時可一鍵濃縮前幕摘要並自動同步在場人物，有效控管 Token 消耗。
- **分頁式前情提要與一鍵 AI 摘要**：支援多頁前情提要（新增、改名、刪除、單頁啟用／封存切換），並可請 AI 將舊對話整理為「永久核心事實＋近期章節進展」分層長期記憶。
- **動態線索／劇情變數**：AI 可依劇情進展透過 `<clue_updates>` 自動新增、更新或移除已結案線索；支援一鍵 AI 整理精簡線索，亦可直接反白劇情文字快速收錄。
- **跨幕全文搜尋（`Ctrl+K`）**：點擊頂部放大鏡或按 `Ctrl+K` 搜尋全劇本各幕對話與台詞，點擊結果直接切換至對應幕次並捲動高亮該則訊息。

### 角色與互動體驗

- **全場結構化人設模板與自動同步**：所有在場角色（含主角與配角）皆套用「核心人設（性格、與主角關係、動機）→ 現場狀態（位置、狀態、服裝）→ 外型特徵（外表、身材）」結構化提示詞模板，場外角色則自動縮減為精簡列省 Token。支援拖曳排序（第 1 位為主視角主角）、64 款預設 Emoji 頭像、狀態／服裝鎖定、新角色自動收錄（`<new_characters>`）與一鍵 AI 整理（全體／單一角色）。
- **雙輸入模式與即時刷新靈感**：自由切換 **「行動 / 對話」**（玩家視角，貼合主角性格生成建議）與 **「導演指令（OOC）」**（編劇視角與自動推進），並可隨時刷新當下三組建議選項。
- **可收合 AI 思考鏈與節奏控制**：即時串流顯示 `<thinking>` 或模型原生推理內容，自動隱藏未閉合中繼標籤；可自訂記憶視窗、回覆篇幅（簡短／標準／長篇）、Temperature 與思考強度。

### 時間軸、備份與介面自訂

- **分支回朔、刪除自動備份與跨幕防呆**：支援單步撤銷、任意節點回朔（自動備份原分支）、刪除單則訊息前自動備份、手動存檔點、分支改名、分支差異對比（共同前段與最新進度預覽）、單段重生成與內文即時編輯；快照記錄所屬幕次，跨幕還原前會跳出明確確認。
- **多劇本管理、小說匯出與雲端同步**：內建三套起始劇本（《雨夜檔案：霧都偵探社》、《星艦「方舟七號」的沉默》、《青雲客棧：江湖夜雨》）；支援單部 JSON、全劇本打包備份／還原、Markdown 小說 `.md` 匯出（可選附思考與導演指令）、**GitHub Secret Gist 私人雲端同步**，並提供統一 UTF-8 計算的 5 MB `localStorage` 容量監控條。
- **高度自訂閱讀介面**：內建 5 套背景主題（深淺快速切換按鈕會記憶各自上次選用的主題）、6 色強調色票與進階自訂色票覆寫、黑體／襯線字體、行距（1.5–2.2）、4 段欄寬、側邊欄左右切換／拖曳調寬／`Ctrl+B` 快速收合與專注閱讀模式。

## 支援的 AI 推演引擎

點擊右上角模型膠囊可展開**快速切換選單**，一鍵切換已填好 Key 的供應商或開啟完整 **AI 設定**（內附各供應商選型攻略）：

| 引擎 | 連線方式與特色 | 預設／常用模型 |
| :--- | :--- | :--- |
| **內建模擬（Mock）** | 免 API Key，離線體驗打字機串流、角色互動與線索更新（圖示 CDN 離線時亦可正常啟動） | 模擬引擎 |
| **Google Gemini** | 原生 SSE 串流、`thinkingConfig`、動態探索模型與自動備援降級 | `gemini-3.5-flash-lite`、`gemini-3.6-flash` |
| **OpenAI / 相容端點** | 支援 OpenAI、DeepSeek、OpenRouter 等 `/chat/completions`、`reasoning_content` 與 429/503 自動重試退避 | `gpt-6-luna`、`deepseek-flash` |
| **Groq** | 獨立高速串流介面、動態篩選高能力模型與 429/503 自動備援 | `openai/gpt-oss-120b`、`qwen/qwen3.8-27b` |
| **Anthropic Claude** | 原生 Messages API 瀏覽器直連、`thinking_delta` 解析、保留開場段之序列正規化與 429/503 自動重試退避 | `claude-sonnet-5-5`、`claude-haiku-5-5`、`claude-opus-5-5` |
| **xAI Grok** | 內建 `https://api.x.ai/v1` 原生端點串流與 429/503 自動重試退避 | `grok-4.3`、`grok-4.7` |

所有 API 錯誤皆會轉譯為白話中文原因（額度不足、限流、金鑰無效、地區受限、安全過濾、逾時等），並可展開檢視完整除錯資訊。

## 快速開始

### 線上使用

直接前往 [https://teeaaplus.github.io/script-simulator/](https://teeaaplus.github.io/script-simulator/) 即可開始使用，無需安裝或註冊帳號。

### 本機預覽

因採用瀏覽器原生 ES Modules（`<script type="module">`），請透過任意靜態伺服器開啟（免安裝套件）：

```bash
python3 -m http.server 8080
```

開啟瀏覽器前往 `http://localhost:8080` 即可使用。

### 執行單元測試

需 Node.js 18+，無需安裝任何第三方依賴：

```bash
npm test
# 或直接執行
node --test tests/*.test.js
```

### 部署至 GitHub Pages

1. 進入倉庫的 **Settings → Pages**。
2. **Build and deployment → Source** 選擇 **Deploy from a branch**。
3. Branch 選擇 **`main`**、資料夾選擇 **`/(root)`** 後儲存，等待部署完成即可使用。

## 隱私與安全設計

- **金鑰分流與不落地預設**：各供應商與 OpenAI 相容 `Base URL` 的 API Key 皆獨立儲存，切換站點不混用；API Key 與 GitHub Gist Token 預設僅暫存於目前分頁的 `sessionStorage`（關閉分頁即清除），需長期保留才手動勾選寫入 `localStorage`。
- **零機密雲端備份與去敏還原**：匯出 JSON 與 GitHub Secret Gist 同步皆強制建立私密 Gist（`public: false`），並在序列化前遞迴移除所有 API Key 與 Token 欄位；本機儲存損壞時下載原始備份亦會先執行去敏／遮蔽處理。
- **前端防護**：採用預編譯本地 `./tailwind.min.css`、Lucide 改由本地 `js/vendor/lucide.min.js` 載入（無外部 CDN）、設定 `Content-Security-Policy`（`script-src 'self'`，`style-src` 不含 `unsafe-inline`）與 `no-referrer`、相容端點強制 `https://`，所有文本輸出與 JSON 匯入（上限 5 MB）皆經轉義與結構消毒。

## 專案結構

> AI 開發助手請先閱讀根目錄的 [`AGENTS.md`](./AGENTS.md) 以快速掌握架構邊界、XML 協議與測試規範。

```text
script-simulator/
├── index.html                  # 主介面結構
├── AGENTS.md                   # AI 協作開發指南（架構地圖、紅線與驗收規範）
├── favicon.svg                 # 動態強調色基底圖示
├── tailwind.min.css            # 預編譯本地 Tailwind 樣式表
├── package.json                # ESM 與 Node 測試腳本設定（零依賴）
├── css/
│   └── app.css                 # 主題色票、閱讀排版、人物卡配色與動畫
├── js/
│   ├── app.js                  # 啟動入口：初始化狀態、串接 hooks 並綁定事件
│   ├── state.js                # 預設劇本、多幕與摘要分頁狀態管理、工具函式
│   ├── storage.js              # 本機／分頁隔離儲存（含節流寫入）、匯入消毒與去敏匯出
│   ├── story-engine.js         # 串流協調器、多引擎分派、Token 規格估算與狀態同步
│   ├── character-manager.js    # 角色 CRUD、排序、自動登場與暫態高亮管理
│   ├── prompt-builder.js       # 系統提示詞模板、串流預覽與 XML 標籤解析
│   ├── timeline.js             # 分支快照、跨幕搜尋、回朔、撤銷與分支對比
│   ├── cloud-sync.js           # GitHub Secret Gist 私人雲端備份與還原
│   ├── export.js               # Markdown 小說匯出、檔案下載與剪貼簿工具
│   ├── ui/                     # UI 模組化層（DOM、回饋、渲染、事件、設定與指南）
│   │   ├── dom.js              # DOM 查詢與基礎工具
│   │   ├── feedback.js         # Toast、彈窗開關、確認框與 Lucide 圖示刷新
│   │   ├── render.js           # 主畫面、角色卡、線索、快照與主題／字體渲染
│   │   ├── bindings.js         # 全域事件綁定、快捷鍵、跨幕搜尋與多幕切換
│   │   ├── ai-settings.js      # AI 供應商／模型設定、快速切換與自訂端點管理
│   │   ├── avatar-picker.js    # 角色頭像 Emoji 分類選擇器
│   │   └── model-guide.js      # 免費與主力模型設定教學與一鍵套用
│   ├── vendor/
│   │   └── lucide.min.js       # 本地化 Lucide 圖示庫（無外部 CDN 依賴）
│   └── providers/
│       ├── stream-utils.js     # 共用 SSE 串流讀取、429/503 重試退避與逾時守衛
│       ├── error-utils.js      # API／串流錯誤解析與中文原因分類
│       ├── gemini.js           # Google Gemini 原生串流與自動備援
│       ├── groq.js             # Groq 高速串流與動態模型備援
│       ├── openai.js           # OpenAI 及相容端點串流
│       ├── claude.js           # Anthropic Claude 原生 Messages 串流
│       ├── xai.js              # xAI Grok 串流介面
│       └── mock.js             # 內建離線模擬引擎
└── tests/                      # 13 個測試檔、共 133 項 Node 原生單元測試
    ├── acts.test.js            # 多幕章節遷移、切換與刪除
    ├── backlog-v3.test.js      # 跨幕快照防呆、刪除備份、重試退避、去敏與人設模板
    ├── character.test.js       # 角色排序、自動登場與狀態／服裝／位置同步
    ├── cloud-sync.test.js      # Gist 備份消毒、建立／更新與 Token 隔離
    ├── clues.test.js           # 線索增修刪解析與 AI 整理預覽
    ├── error-utils.test.js     # API／串流錯誤解析與分類
    ├── gemini.test.js          # Gemini 錯誤中止、重試與動態備援
    ├── groq.test.js            # Groq 模型評分、篩選與備援流程
    ├── parser.test.js          # 提示詞、串流預覽、XML 標籤與刷新選項
    ├── storage.test.js         # 金鑰隔離儲存與匯入劇本消毒
    ├── stream-utils.test.js    # SSE 串流取消、逾時中止與單輪請求控制
    ├── summary-pages.test.js   # 分頁式前情提要遷移與編譯
    └── timeline.test.js        # 快照建立、回朔、撤銷與分支差異對比
```
