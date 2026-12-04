# 劇本推演工坊（Script Simulator）

純前端零建置的**互動式文字劇本模擬面板**，整合即時劇情設定、角色檔案管理、AI 思考推演過程展示與分支回朔功能，打開 [index.html](./index.html) 即可在瀏覽器中運行，亦支援直接部署至 GitHub Pages。

---

## 核心特色

- **即時劇本與世界觀編輯**：隨時修改劇本名稱、題材標籤、當前場景、世界觀背景、敘事規則與關鍵線索變數，並即時組裝進 AI System Prompt。
- **角色檔案與自動登場收錄**：管理在場／離場人物的身分、狀態、性格與隱藏動機；AI 回覆若出現 `<new_characters>` 標籤的新具名角色，會自動收錄至主角下方並高亮標記。
- **雙輸入模式與動態靈感**：
  - **行動 / 對話**：以玩家／主角視角推進劇情，下方提供依最新劇情生成的行動選項。
  - **導演指令（OOC）**：以幕後編劇視角指定轉折或直接點擊「自動推進」，並提供導演幕後靈感。
- **可收合 AI 思考推演**：支援檢視 `<thinking>` 幕後推演邏輯（可於 AI 設定開關），串流期間自動隱藏未閉合的 XML 中繼標籤。
- **時間軸分支與回朔**：支援單步「回朔上輪」、任意節點「回朔至此」（自動備份截斷前分支至「回朔節點」分頁）、重新生成、內文即時修改與手動存檔點切換。
- **多劇本管理與備份**：內建三套起始劇本（《雨夜檔案：霧都偵探社》、《星艦「方舟七號」的沉默》、《青雲客棧：江湖夜雨》），支援新增、複製與 JSON 匯入／匯出。
- **閱讀體驗與行動裝置適配**：支援亮／暗色主題切換、正文字體大小調整（12px–24px）、`100dvh` / `visualViewport` 鍵盤高度適配。

---

## AI 推演引擎模式

點擊右上角 **「AI 模擬模式 / AI 設定」** 可隨時切換：

1. **內建模擬思考（Mock）**：免 API Key，可離線體驗打字機串流效果、角色互動與關鍵字登場機制。
2. **Google Gemini 原生串流**：透過 `generativelanguage.googleapis.com` 原生 `streamGenerateContent` SSE 串流，支援 `thinking` 思考鏈輸出，並可開啟自動探索最新可用模型與失敗備援切換。
3. **OpenAI 相容介面**：支援自訂 `https://` API Base URL（如 OpenAI、DeepSeek、OpenRouter 等 `/chat/completions` 端點），並支援 `reasoning_content` 顯示。

---

## 快速使用

### 本機直接開啟
直接雙擊或用瀏覽器開啟 [index.html](./index.html) 即可使用（載入 Tailwind CSS 與 Lucide 圖示 CDN 需網路連線）。

### GitHub Pages 部署
1. 進入倉庫的 **Settings → Pages**。
2. **Build and deployment → Source** 選擇 **Deploy from a branch**。
3. Branch 選擇 **`main`**、資料夾選擇 **`/(root)`** 並儲存，稍候即可透過 GitHub Pages 網址直接使用。

---

## 資料儲存與安全提醒

- 所有劇本進度、設定與 API Key 皆僅儲存在瀏覽器本機的 `localStorage`（key：`script_forge_studio_v1`），不會上傳至任何第三方後端（僅在設定真實 AI 模式時直接向你指定的模型 API 發送請求）。
- 請勿在公用或共用電腦上填入正式 API Key；需要清理時請清空「AI 設定」中的金鑰或清除網站瀏覽資料。
