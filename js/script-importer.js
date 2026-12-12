// Arbitrary text / third-party format script importer (AI conversion + external prompt copy + JSON paste).
import { sanitizeImportedScript } from './storage.js';

export const MAX_SMART_IMPORT_CHARS = 24000;

const SCHEMA_GUIDE = `{
  "title": "劇本標題（20 字內）",
  "setting": "世界觀、時代背景、核心衝突與寫作風格要求",
  "scene": "第一幕當前場景名稱（例如：雨夜古宅大廳）",
  "summary": "前情提要（若無可留空字串）",
  "clues": ["初始關鍵線索或伏筆 1", "初始關鍵線索或伏筆 2"],
  "characters": [
    {
      "name": "主角姓名（第一位固定為主角）",
      "role": "身分／職業／勢力",
      "avatar": "單一代表 Emoji（例如 🕵️）",
      "personality": "性格特質與核心動機",
      "speechStyle": "說話口氣與習慣",
      "appearance": "外貌與年齡特徵",
      "physique": "體型與氣質（可留空）",
      "outfit": "目前穿著服裝",
      "location": "目前所在位置",
      "relationship": "與其他角色關係（主角可留空）",
      "status": "目前情緒或狀態",
      "active": true
    }
  ],
  "opening": "第一幕開場劇情描寫（150～350 字，讓玩家能直接接續互動）"
}`;

export function buildExternalImportPrompt(rawText = '') {
  const cleaned = String(rawText || '').trim().slice(0, MAX_SMART_IMPORT_CHARS);
  const base = [
    '請幫我把以下劇本／世界觀／人物設定整理成「劇本推演工坊」可用的標準 JSON 格式。',
    '嚴格規則：',
    '1. 只輸出單一合法的 JSON 物件（用 ```json 區塊包住），不要附加多餘解說。',
    '2. 忠實保留原始設定的人名、性格、背景、服裝與關係，不要憑空竄改核心設定；缺少的欄位請合理精簡補齊或留空字串。',
    '3. characters 陣列第一位請放主角（若原設定未指定主角，請放最核心的可扮演角色），其餘在場角色設 active: true，未登場角色設 active: false。',
    '4. 輸出必須符合以下 JSON 結構：',
    SCHEMA_GUIDE
  ].join('\n');

  if (!cleaned) {
    return `${base}\n\n【請在此貼上你的原始劇本或人物設定】\n`;
  }
  return `${base}\n\n【原始設定內容】\n${cleaned}`;
}

export function buildInternalImportPrompt(rawText) {
  const cleaned = String(rawText || '').trim().slice(0, MAX_SMART_IMPORT_CHARS);
  if (!cleaned) throw new Error('請先貼上要轉換的劇本或人物設定文字');
  return [
    '你是「劇本推演工坊」的結構化資料轉檔助手。請將下方使用者貼上的任意格式設定（可能是小說大綱、人物表、TRPG 角色卡、筆記或別家平台 JSON）轉換為標準 JSON 物件。',
    '規則：',
    '1. 只輸出一個合法 JSON 物件，不要加任何前言、結語或註解。',
    '2. 保留原始語言與專有名詞，不可編造與原設定矛盾的內容。',
    '3. characters 至少包含 1 位角色，第 1 位為主角；avatar 請給單一合適的 Emoji。',
    '4. 若原文已有開場白，請保留於 opening；若無，請依世界觀寫一段 150～280 字的第一幕開場白。',
    '目標 JSON 結構：',
    SCHEMA_GUIDE,
    '',
    '【原始設定內容】',
    cleaned
  ].join('\n');
}

export function extractJsonFromAiReply(rawReply) {
  let text = String(rawReply || '').trim();
  if (!text) throw new Error('內容為空，無法解析 JSON');

  // Strip <thinking>...</thinking> blocks if present
  text = text.replace(/<thinking>[\s\S]*?<\/thinking>/gi, '').trim();

  // Prefer fenced ```json ... ``` or ``` ... ``` block
  const fenceMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch && fenceMatch[1]) {
    text = fenceMatch[1].trim();
  }

  // Try direct parse first
  try {
    return JSON.parse(text);
  } catch {
    // Fallback: slice outermost { ... }
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start === -1 || end === -1 || end <= start) {
      throw new Error('找不到有效的 JSON 物件，請確認格式是否完整');
    }
    try {
      return JSON.parse(text.slice(start, end + 1));
    } catch (err) {
      throw new Error(`JSON 語法解析失敗：${err.message}`);
    }
  }
}

export function convertParsedImportToScript(rawObj) {
  if (!rawObj || typeof rawObj !== 'object' || Array.isArray(rawObj)) {
    throw new Error('匯入內容必須是單一 JSON 物件');
  }

  // If it's already a full Script Simulator script (has acts or messages), sanitize directly
  if (Array.isArray(rawObj.acts) || Array.isArray(rawObj.messages)) {
    return sanitizeImportedScript(rawObj);
  }

  const title = String(rawObj.title || rawObj.name || '匯入的新劇本').trim().slice(0, 80) || '匯入的新劇本';
  const setting = String(rawObj.setting || rawObj.worldview || rawObj.background || rawObj.description || '').trim();
  const scene = String(rawObj.scene || rawObj.location || '第一幕').trim().slice(0, 80) || '第一幕';
  const summary = String(rawObj.summary || rawObj.storySummary || '').trim();
  const clues = Array.isArray(rawObj.clues)
    ? rawObj.clues.map(c => String(c || '').trim()).filter(Boolean)
    : [];

  const rawChars = Array.isArray(rawObj.characters) ? rawObj.characters : [];
  const characters = rawChars
    .filter(c => c && typeof c === 'object' && String(c.name || '').trim())
    .map((c, idx) => ({
      id: `char-${Date.now()}-${idx}`,
      name: String(c.name).trim(),
      role: String(c.role || '').trim(),
      avatar: String(c.avatar || (idx === 0 ? '🧑' : '🎭')).trim() || (idx === 0 ? '🧑' : '🎭'),
      personality: String(c.personality || '').trim(),
      speechStyle: String(c.speechStyle || c.speech_style || '').trim(),
      appearance: String(c.appearance || '').trim(),
      physique: String(c.physique || '').trim(),
      outfit: String(c.outfit || '').trim(),
      location: String(c.location || scene).trim(),
      relationship: String(c.relationship || '').trim(),
      status: String(c.status || '平靜').trim(),
      active: idx === 0 ? true : c.active !== false,
      pinned: false,
      statusLocked: false
    }));

  const opening = String(rawObj.opening || rawObj.firstMessage || rawObj.first_mes || '').trim();
  const messages = opening
    ? [{
        id: `msg-import-${Date.now()}`,
        role: 'ai',
        content: opening,
        thinking: '',
        suggestions: [],
        directorIdeas: []
      }]
    : [];

  const candidate = {
    title,
    setting,
    scene,
    storySummary: summary,
    clues,
    characters,
    messages
  };

  return sanitizeImportedScript(candidate);
}
