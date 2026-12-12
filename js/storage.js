// Persistence layer (localStorage / sessionStorage), import sanitization, and quota meter
import {
  STORAGE_KEY,
  SESSION_KEY_STORAGE,
  CLOUD_TOKEN_SESSION_KEY,
  CLOUD_TOKEN_LOCAL_KEY,
  KV_SYNC_CODE_SESSION_KEY,
  KV_SYNC_CODE_LOCAL_KEY,
  DEFAULT_UI_PREFS,
  SURFACE_PRESETS,
  PROVIDER_DEFAULT_MODELS,
  appState,
  runtime,
  normalizeBaseUrlKey,
  normalizeBaseUrlMap,
  sanitizeModelForBaseUrl,
  resolveApiKeyForConfig,
  defaultModelForBaseUrl,
  defaultModelForProvider,
  migrateLegacyModelId,
  sanitizeHexColor,
  uid,
  ensureScriptActs,
  ensureScriptSummaryPages,
  syncActiveActFromScript,
  formatActTitle,
  sanitizeScriptAiPreset,
  normalizeLocalTimeoutSec
} from './state.js';

const storageHooks = { showToast: () => {} };
let storageLoadError = null;

export function setStorageHooks(hooks = {}) {
  Object.assign(storageHooks, hooks);
}

export function getStorageLoadError() {
  return storageLoadError ? { ...storageLoadError } : null;
}

export function clearStorageLoadError() {
  storageLoadError = null;
}

export function resetCorruptedStorage() {
  storageLoadError = null;
  return saveState(false);
}

const safeRun = (fn, fallback = undefined) => {
  try { return fn(); } catch { return fallback; }
};

export function computeUtf8ByteSize(str) {
  const s = String(str || '');
  if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(s).length;
  if (typeof Blob !== 'undefined') return new Blob([s]).size;
  return s.length * 2;
}

const SENSITIVE_RAW_KEYS = new Set([
  'apiKey', 'apiKeys', 'apiKeysByBaseUrl', 'token', 'githubToken', 'cloudToken', 'secret'
]);

function stripSensitiveDeep(value) {
  if (Array.isArray(value)) return value.map(stripSensitiveDeep);
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (SENSITIVE_RAW_KEYS.has(k)) continue;
      out[k] = stripSensitiveDeep(v);
    }
    return out;
  }
  return value;
}

export function sanitizeRawStorageForExport(rawStr) {
  const raw = String(rawStr || '');
  try {
    const parsed = JSON.parse(raw);
    const cleaned = stripSensitiveDeep(parsed);
    return { text: JSON.stringify(cleaned, null, 2), sanitized: true };
  } catch {
    const redacted = raw
      .replace(/"(apiKey|token|githubToken|cloudToken|secret)"\s*:\s*"[^"]*"/gi, '"$1":"[REDACTED]"')
      .replace(/(sk-[A-Za-z0-9_-]{12,}|AIza[0-9A-Za-z_-]{20,}|gsk_[A-Za-z0-9_-]{12,}|ghp_[A-Za-z0-9_-]{12,}|xai-[A-Za-z0-9_-]{12,})/g, '[REDACTED]');
    return { text: redacted, sanitized: false };
  }
}

export function getStorageUsageInfo(storage = typeof localStorage !== 'undefined' ? localStorage : null) {
  const raw = safeRun(() => (storage ? (storage.getItem(STORAGE_KEY) || '') : ''), '');
  const bytes = computeUtf8ByteSize(raw);
  const limitBytes = 5 * 1024 * 1024;
  return { bytes, limitBytes, kb: Math.round(bytes / 1024), pct: Math.min(100, Math.round((bytes / limitBytes) * 100)) };
}

export function loadState() {
  storageLoadError = null;
  let migrated = false;
  let raw = null;
  const migrateModelMap = (map) => {
    Object.keys(map).forEach(k => {
      const next = migrateLegacyModelId(map[k]);
      if (next && next !== map[k]) {
        map[k] = next;
        migrated = true;
      }
    });
  };

  try {
    raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('本機儲存資料格式異常（根節點必須為物件）');
      }
      if ('scripts' in parsed && !Array.isArray(parsed.scripts)) {
        throw new Error('本機儲存資料結構異常（scripts 必須為陣列）');
      }
      if (Array.isArray(parsed.scripts) && parsed.scripts.length > 0) {
        appState.scripts = parsed.scripts;
      }
      appState.scripts.forEach(s => {
        ensureScriptActs(s);
        ensureScriptSummaryPages(s);
        if (slimLegacySnapshotsInScript(s)) migrated = true;
      });
      appState.activeScriptId = parsed.activeScriptId && appState.scripts.some(s => s.id === parsed.activeScriptId)
        ? parsed.activeScriptId
        : appState.scripts[0].id;
      if (typeof parsed.fontSize === 'number') {
        appState.fontSize = Math.min(24, Math.max(12, parsed.fontSize));
      }
      if (parsed.theme === 'light' || parsed.theme === 'dark') {
        appState.theme = parsed.theme;
      }
      if (parsed.uiPrefs && typeof parsed.uiPrefs === 'object') {
        const u = { ...DEFAULT_UI_PREFS, ...parsed.uiPrefs };
        if (!SURFACE_PRESETS[u.surfacePreset]) u.surfacePreset = appState.theme === 'light' ? 'slate-light' : 'midnight';
        if (!SURFACE_PRESETS[u.lastLightPreset] || SURFACE_PRESETS[u.lastLightPreset].isDark) {
          u.lastLightPreset = !SURFACE_PRESETS[u.surfacePreset].isDark ? u.surfacePreset : 'slate-light';
        }
        if (!SURFACE_PRESETS[u.lastDarkPreset] || !SURFACE_PRESETS[u.lastDarkPreset].isDark) {
          u.lastDarkPreset = SURFACE_PRESETS[u.surfacePreset].isDark ? u.surfacePreset : 'midnight';
        }
        u.sidebarWidth = Math.min(480, Math.max(260, Number(u.sidebarWidth) || 340));
        u.lineHeight = Math.min(2.2, Math.max(1.5, Number(u.lineHeight) || 1.85));
        u.accentColor = sanitizeHexColor(u.accentColor, '#6366f1');
        u.customCanvasBg = sanitizeHexColor(u.customCanvasBg, DEFAULT_UI_PREFS.customCanvasBg);
        u.customSurfaceBg = sanitizeHexColor(u.customSurfaceBg, DEFAULT_UI_PREFS.customSurfaceBg);
        u.customStoryText = sanitizeHexColor(u.customStoryText, DEFAULT_UI_PREFS.customStoryText);
        u.customDialogueColor = sanitizeHexColor(u.customDialogueColor, DEFAULT_UI_PREFS.customDialogueColor);
        appState.uiPrefs = u;
      } else {
        appState.uiPrefs = { ...DEFAULT_UI_PREFS, surfacePreset: appState.theme === 'light' ? 'slate-light' : 'midnight' };
      }

      if (parsed.aiConfig) {
        const ac = parsed.aiConfig;
        const mergedKeys = { gemini: '', openai: '', claude: '', xai: '', ...(ac.apiKeys && typeof ac.apiKeys === 'object' ? ac.apiKeys : {}) };
        const mergedBaseUrlKeys = normalizeBaseUrlMap(ac.apiKeysByBaseUrl);
        const mergedModels = { ...PROVIDER_DEFAULT_MODELS, ...(ac.modelsByProvider && typeof ac.modelsByProvider === 'object' ? ac.modelsByProvider : {}) };
        const mergedBaseUrlModels = normalizeBaseUrlMap(ac.modelsByBaseUrl);
        const curProv = ac.provider || 'mock';
        const baseKey = normalizeBaseUrlKey(ac.baseUrl);
        if (curProv === 'openai') {
          if (ac.apiKey && !mergedBaseUrlKeys[baseKey]) mergedBaseUrlKeys[baseKey] = String(ac.apiKey).trim();
          if (ac.model && !mergedBaseUrlModels[baseKey]) mergedBaseUrlModels[baseKey] = String(ac.model).trim();
        } else if (curProv !== 'mock') {
          if (ac.apiKey && !mergedKeys[curProv]) mergedKeys[curProv] = String(ac.apiKey).trim();
          if (ac.model && !ac.modelsByProvider?.[curProv]) mergedModels[curProv] = String(ac.model).trim();
        }
        // Only migrate legacy apiKeys.openai when apiKeysByBaseUrl is completely empty (never copy across endpoints)
        if (curProv === 'openai' && Object.keys(mergedBaseUrlKeys).length === 0 && mergedKeys.openai) {
          mergedBaseUrlKeys[baseKey] = String(mergedKeys.openai).trim();
        }
        mergedKeys.openai = '';

        migrateModelMap(mergedModels);
        migrateModelMap(mergedBaseUrlModels);

        const hasAnyPersistedKey = Boolean(ac.apiKey) ||
          Object.values(mergedKeys).some(Boolean) ||
          Object.values(mergedBaseUrlKeys).some(Boolean);

        appState.aiConfig = {
          ...appState.aiConfig,
          ...ac,
          apiKeys: mergedKeys,
          apiKeysByBaseUrl: mergedBaseUrlKeys,
          modelsByProvider: mergedModels,
          modelsByBaseUrl: mergedBaseUrlModels,
          persistApiKey: typeof ac.persistApiKey === 'boolean' ? ac.persistApiKey : hasAnyPersistedKey
        };

        const nextModel = migrateLegacyModelId(appState.aiConfig.model);
        if (nextModel && nextModel !== appState.aiConfig.model) {
          appState.aiConfig.model = nextModel;
          migrated = true;
        }
        appState.aiConfig.memoryWindow = Math.min(60, Math.max(6, Number(appState.aiConfig.memoryWindow) || 20));
        appState.aiConfig.localTimeoutSec = normalizeLocalTimeoutSec(appState.aiConfig.localTimeoutSec);
        if (!['low', 'medium', 'high', 'auto'].includes(appState.aiConfig.thinkingLevel)) appState.aiConfig.thinkingLevel = 'low';
        if (!['short', 'standard', 'long'].includes(appState.aiConfig.replyLength)) appState.aiConfig.replyLength = 'standard';
        appState.aiConfig.autoUpdateCharacterStatus = appState.aiConfig.autoUpdateCharacterStatus !== false;
        appState.aiConfig.autoUpdateClues = appState.aiConfig.autoUpdateClues !== false;
      }

      appState.cloudSync = parsed.cloudSync && typeof parsed.cloudSync === 'object'
        ? {
            gistId: String(parsed.cloudSync.gistId || '').trim().slice(0, 80),
            lastSyncedAt: String(parsed.cloudSync.lastSyncedAt || '').slice(0, 40),
            persistToken: Boolean(parsed.cloudSync.persistToken)
          }
        : { gistId: '', lastSyncedAt: '', persistToken: false };

      appState.kvSync = parsed.kvSync && typeof parsed.kvSync === 'object'
        ? {
            lastSyncedAt: String(parsed.kvSync.lastSyncedAt || '').slice(0, 40),
            persistCode: Boolean(parsed.kvSync.persistCode),
            backupAcknowledged: Boolean(parsed.kvSync.backupAcknowledged)
          }
        : { lastSyncedAt: '', persistCode: false, backupAcknowledged: false };
    }

    if (!appState.cloudSync?.persistToken) {
      safeRun(() => localStorage.removeItem(CLOUD_TOKEN_LOCAL_KEY));
    }
    if (!appState.kvSync?.persistCode) {
      safeRun(() => localStorage.removeItem(KV_SYNC_CODE_LOCAL_KEY));
    }
    if (!appState.aiConfig.persistApiKey) {
      safeRun(() => {
        const rawSess = sessionStorage.getItem(SESSION_KEY_STORAGE);
        if (!rawSess) return;
        if (rawSess.trim().startsWith('{')) {
          const sessObj = JSON.parse(rawSess);
          if (!sessObj || typeof sessObj !== 'object') return;
          const provMap = sessObj.providers && typeof sessObj.providers === 'object' ? sessObj.providers : sessObj;
          ['gemini', 'openai', 'claude', 'xai'].forEach(k => {
            if (typeof provMap[k] === 'string' && provMap[k]) appState.aiConfig.apiKeys[k] = provMap[k];
          });
          if (sessObj.baseUrls && typeof sessObj.baseUrls === 'object') {
            Object.entries(sessObj.baseUrls).forEach(([u, val]) => {
              if (typeof val === 'string' && val) appState.aiConfig.apiKeysByBaseUrl[normalizeBaseUrlKey(u)] = val;
            });
          } else if (appState.aiConfig.provider === 'openai' && Object.keys(appState.aiConfig.apiKeysByBaseUrl).length === 0 && appState.aiConfig.apiKeys.openai) {
            const bk = normalizeBaseUrlKey(appState.aiConfig.baseUrl);
            appState.aiConfig.apiKeysByBaseUrl[bk] = appState.aiConfig.apiKeys.openai;
          }
        } else if (appState.aiConfig.provider !== 'mock') {
          const p = appState.aiConfig.provider;
          appState.aiConfig.apiKeys[p] = rawSess;
          if (p === 'openai') appState.aiConfig.apiKeysByBaseUrl[normalizeBaseUrlKey(appState.aiConfig.baseUrl)] = rawSess;
        }
      });
    }

    appState.aiConfig.apiKeysByBaseUrl = normalizeBaseUrlMap(appState.aiConfig.apiKeysByBaseUrl);
    const cleanModelsByUrl = normalizeBaseUrlMap(appState.aiConfig.modelsByBaseUrl);
    for (const [u, m] of Object.entries(cleanModelsByUrl)) {
      cleanModelsByUrl[u] = sanitizeModelForBaseUrl(u, m);
    }
    appState.aiConfig.modelsByBaseUrl = cleanModelsByUrl;
    appState.aiConfig.apiKey = resolveApiKeyForConfig(appState.aiConfig, { allowDirectFallback: false });
    const activeP = appState.aiConfig.provider;
    const activeBaseKey = normalizeBaseUrlKey(appState.aiConfig.baseUrl);
    appState.aiConfig.baseUrl = activeBaseKey;
    if (activeP === 'openai') {
      appState.aiConfig.model = sanitizeModelForBaseUrl(
        activeBaseKey,
        appState.aiConfig.model || appState.aiConfig.modelsByBaseUrl[activeBaseKey]
      );
    } else if (activeP !== 'mock' && activeP !== 'openai' && !appState.aiConfig.model) {
      appState.aiConfig.model = appState.aiConfig.modelsByProvider[activeP] || defaultModelForProvider(activeP);
    }
    if (Array.isArray(appState.scripts)) {
      appState.scripts.forEach(s => {
        if (!s || typeof s !== 'object') return;
        const cleanPreset = sanitizeScriptAiPreset(s.aiPreset);
        if (cleanPreset) s.aiPreset = cleanPreset;
        else delete s.aiPreset;
      });
    }
    if (migrated) saveState();
    return true;
  } catch (err) {
    storageLoadError = {
      message: err?.message || '本機劇本資料損壞或無法讀取',
      rawData: typeof raw === 'string' ? raw : '',
      timestamp: new Date().toISOString()
    };
    return false;
  }
}

export function saveState(showIndicator = false) {
  if (pendingSaveTimer !== null) {
    clearTimeout(pendingSaveTimer);
    pendingSaveTimer = null;
    showIndicator = showIndicator || pendingSaveIndicator;
    pendingSaveIndicator = false;
  }
  if (storageLoadError) {
    storageHooks.showToast('本機資料損壞未儲存，請先匯出備份再重置', 'warn');
    return false;
  }
  try {
    if (Array.isArray(appState.scripts)) {
      appState.scripts.forEach(s => syncActiveActFromScript(s));
    }
    const persistKey = Boolean(appState.aiConfig.persistApiKey);
    const emptyKeys = { gemini: '', openai: '', claude: '', xai: '' };
    const currentKeys = { ...emptyKeys, ...(appState.aiConfig.apiKeys || {}), openai: '' };
    const currentBaseUrlKeys = normalizeBaseUrlMap(appState.aiConfig.apiKeysByBaseUrl);
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      scripts: appState.scripts,
      activeScriptId: appState.activeScriptId,
      fontSize: appState.fontSize,
      theme: appState.theme,
      uiPrefs: appState.uiPrefs,
      aiConfig: {
        ...appState.aiConfig,
        apiKey: persistKey ? (appState.aiConfig.apiKey || '') : '',
        apiKeys: persistKey ? currentKeys : emptyKeys,
        apiKeysByBaseUrl: persistKey ? currentBaseUrlKeys : {}
      },
      cloudSync: {
        gistId: String(appState.cloudSync?.gistId || '').trim().slice(0, 80),
        lastSyncedAt: String(appState.cloudSync?.lastSyncedAt || '').slice(0, 40),
        persistToken: Boolean(appState.cloudSync?.persistToken)
      },
      kvSync: {
        lastSyncedAt: String(appState.kvSync?.lastSyncedAt || '').slice(0, 40),
        persistCode: Boolean(appState.kvSync?.persistCode),
        backupAcknowledged: Boolean(appState.kvSync?.backupAcknowledged)
      }
    }));
    safeRun(() => {
      const hasAnySessionKey = Object.values(currentKeys).some(Boolean) || Object.values(currentBaseUrlKeys).some(Boolean);
      if (!persistKey && hasAnySessionKey) {
        sessionStorage.setItem(SESSION_KEY_STORAGE, JSON.stringify({ providers: currentKeys, baseUrls: currentBaseUrlKeys }));
      } else {
        sessionStorage.removeItem(SESSION_KEY_STORAGE);
      }
    });
  } catch {
    const now = Date.now();
    if (now - runtime.lastQuotaWarnAt > 15000) {
      runtime.lastQuotaWarnAt = now;
      storageHooks.showToast('本機儲存空間不足，請先匯出備份或清理舊回溯節點', 'warn');
    }
  }
  if (showIndicator) {
    const el = typeof document !== 'undefined' ? document.getElementById('saveIndicator') : null;
    if (el) {
      el.classList.remove('opacity-0');
      clearTimeout(el._timer);
      el._timer = setTimeout(() => el.classList.add('opacity-0'), 1400);
    }
  }
}

// 連續輸入（打字、拖拉桿、調色）的儲存節流：最後一次輸入後 400ms 才寫檔，
// 避免每敲一字就 JSON.stringify 整份 state。flushPendingSave() 由分頁關閉
// （pagehide / beforeunload）呼叫，保證關閉前不丟資料。
const SAVE_DEBOUNCE_MS = 400;
let pendingSaveTimer = null;
let pendingSaveIndicator = false;

export function scheduleSave(showIndicator = false) {
  pendingSaveIndicator = pendingSaveIndicator || showIndicator;
  if (pendingSaveTimer !== null) clearTimeout(pendingSaveTimer);
  pendingSaveTimer = setTimeout(() => {
    pendingSaveTimer = null;
    const indicator = pendingSaveIndicator;
    pendingSaveIndicator = false;
    saveState(indicator);
  }, SAVE_DEBOUNCE_MS);
}

export function flushPendingSave() {
  if (pendingSaveTimer === null) return false;
  clearTimeout(pendingSaveTimer);
  pendingSaveTimer = null;
  const indicator = pendingSaveIndicator;
  pendingSaveIndicator = false;
  // saveState 成功時回傳 undefined、被損壞儲存擋下時回傳 false。
  return saveState(indicator) !== false;
}

export function hasPendingSave() {
  return pendingSaveTimer !== null;
}

export function sanitizeImportedScript(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('JSON 結構不符劇本格式');
  }
  const title = String(raw.title || '').trim().slice(0, 120);
  if (!title || !Array.isArray(raw.characters) || (!Array.isArray(raw.messages) && !Array.isArray(raw.acts))) {
    throw new Error('JSON 結構不符劇本格式');
  }

  const safeUsage = (u) => {
    if (!u || typeof u !== 'object') return undefined;
    const inputTokens = Math.max(0, Math.min(10000000, Math.round(Number(u.inputTokens) || 0)));
    const outputTokens = Math.max(0, Math.min(10000000, Math.round(Number(u.outputTokens) || 0)));
    return (inputTokens || outputTokens) ? { inputTokens, outputTokens, estimated: Boolean(u.estimated) } : undefined;
  };
  const safeMsg = (m, preservedId = '') => {
    if (!m || typeof m !== 'object') return null;
    const usage = safeUsage(m.usage);
    return {
      id: preservedId || uid('m'),
      role: m.role === 'ai' || m.role === 'director' ? m.role : 'user',
      content: String(m.content || '').slice(0, 20000),
      thinking: m.thinking ? String(m.thinking).slice(0, 10000) : '',
      suggestions: Array.isArray(m.suggestions) ? m.suggestions.slice(0, 3).map(s => String(s || '').slice(0, 200)) : [],
      directorIdeas: Array.isArray(m.directorIdeas) ? m.directorIdeas.slice(0, 3).map(s => String(s || '').slice(0, 200)) : [],
      usedModel: m.usedModel ? String(m.usedModel).slice(0, 80) : '',
      ...(m.fallbackFrom ? { fallbackFrom: String(m.fallbackFrom).slice(0, 80) } : {}),
      ...(usage ? { usage } : {}),
      isError: Boolean(m.isError),
      errorDetail: m.errorDetail ? String(m.errorDetail).slice(0, 10000) : '',
      timestamp: String(m.timestamp || '').slice(0, 20)
    };
  };
  const safeChar = (c) => {
    const cleanAliases = Array.isArray(c.aliases)
      ? c.aliases.map(a => String(a || '').trim().slice(0, 60)).filter(Boolean).slice(0, 6)
      : [];
    return {
    id: uid('c'),
    avatar: String(c.avatar || '👤').trim().slice(0, 12) || '👤',
    name: String(c.name || '未命名角色').trim().slice(0, 60) || '未命名角色',
    ...(cleanAliases.length > 0 ? { aliases: cleanAliases } : {}),
    role: String(c.role || '').slice(0, 80),
    appearance: String(c.appearance || '').slice(0, 400),
    physique: String(c.physique || '').slice(0, 200),
    outfit: String(c.outfit || '').slice(0, 300),
    location: String(c.location || '').slice(0, 150),
    relationship: String(c.relationship || '').slice(0, 150),
    status: String(c.status || '').slice(0, 120),
    traits: String(c.traits || '').slice(0, 400),
    motivation: String(c.motivation || '').slice(0, 800),
    active: c.active !== false,
    pinned: Boolean(c.pinned),
    statusLocked: Boolean(c.statusLocked)
  };
  };
  const sanitizeMsgList = (list) => {
    if (!Array.isArray(list)) return [];
    const seenIds = new Set();
    return list.slice(0, 2000).map(m => {
      if (!m || typeof m !== 'object') return null;
      const rawId = typeof m.id === 'string' ? m.id.trim() : '';
      const id = (/^[a-zA-Z0-9_-]{1,64}$/.test(rawId) && !seenIds.has(rawId)) ? rawId : uid('m');
      seenIds.add(id);
      return safeMsg(m, id);
    }).filter(Boolean);
  };
  const safeSnap = (sn) => {
    const msgs = sanitizeMsgList(sn.messages).map(m => {
      delete m.thinking;
      delete m.errorDetail;
      return m;
    });
    return {
      id: uid('snap'),
      label: String(sn.label || '匯入存檔').slice(0, 120),
      ...(sn.isAuto ? { isAuto: true } : {}),
      createdAt: String(sn.createdAt || '').slice(0, 20),
      currentScene: String(sn.currentScene || '').slice(0, 200),
      ...(sn.actId ? { actId: String(sn.actId).slice(0, 64) } : {}),
      ...(sn.actTitle ? { actTitle: String(sn.actTitle).slice(0, 60) } : {}),
      messageCount: Array.isArray(sn.messages) ? Math.min(2000, sn.messages.length) : 0,
      messages: msgs,
      ...(Array.isArray(sn.characters) ? { characters: sn.characters.slice(0, 100).filter(c => c && typeof c === 'object').map(safeChar) } : {}),
      ...(Array.isArray(sn.clues) ? { clues: sn.clues.slice(0, 100).map(c => String(c || '').slice(0, 300)) } : {})
    };
  };
  const sanitizeSnapList = (list) => (Array.isArray(list) ? list.slice(0, 20).filter(sn => sn && typeof sn === 'object').map(safeSnap) : []);
  const buildFallbackAct = () => [{
    id: 'act-1',
    title: '第一幕',
    scene: String(raw.currentScene || '').slice(0, 200),
    sceneLayout: String(raw.sceneLayout || '').slice(0, 300),
    messages: sanitizeMsgList(raw.messages),
    snapshots: sanitizeSnapList(raw.snapshots)
  }];

  let acts;
  let activeActId = 'act-1';
  if (Array.isArray(raw.acts) && raw.acts.length > 0) {
    const seenActIds = new Set();
    acts = raw.acts.slice(0, 50).filter(a => a && typeof a === 'object').map((a, idx) => {
      const rawActId = typeof a.id === 'string' ? a.id.trim() : '';
      const actId = /^[a-zA-Z0-9_-]{1,64}$/.test(rawActId) && !seenActIds.has(rawActId) ? rawActId : uid('act');
      seenActIds.add(actId);
      return {
        id: actId,
        title: String(a.title || '').trim().slice(0, 60) || formatActTitle(idx + 1),
        scene: String(a.scene ?? raw.currentScene ?? '').slice(0, 200),
        sceneLayout: String(a.sceneLayout ?? raw.sceneLayout ?? '').slice(0, 300),
        messages: sanitizeMsgList(a.messages),
        snapshots: sanitizeSnapList(a.snapshots)
      };
    });
    if (acts.length === 0) acts = buildFallbackAct();
    const wantedActId = typeof raw.activeActId === 'string' ? raw.activeActId.trim() : '';
    activeActId = acts.some(a => a.id === wantedActId) ? wantedActId : acts[0].id;
  } else {
    acts = buildFallbackAct();
  }
  const activeAct = acts.find(a => a.id === activeActId) || acts[0];

  let summaryPages;
  let activeSummaryPageId;
  if (Array.isArray(raw.summaryPages) && raw.summaryPages.length > 0) {
    const seenSumIds = new Set();
    summaryPages = raw.summaryPages
      .slice(0, 20)
      .filter(p => p && typeof p === 'object')
      .map((p, idx) => {
        const rawSumId = typeof p.id === 'string' ? p.id.trim() : '';
        const sumId = /^[a-zA-Z0-9_-]{1,64}$/.test(rawSumId) && !seenSumIds.has(rawSumId) ? rawSumId : uid('sum');
        seenSumIds.add(sumId);
        return {
          id: sumId,
          title: String(p.title || '').trim().slice(0, 40) || `第 ${idx + 1} 頁`,
          content: String(p.content || '').slice(0, 4000),
          enabled: p.enabled !== false
        };
      });
    const wantedSumId = typeof raw.activeSummaryPageId === 'string' ? raw.activeSummaryPageId.trim() : '';
    activeSummaryPageId = summaryPages.some(p => p.id === wantedSumId) ? wantedSumId : summaryPages[0]?.id;
  }

  const aiPreset = sanitizeScriptAiPreset(raw.aiPreset);

  return ensureScriptSummaryPages({
    id: uid('script'),
    title,
    genre: String(raw.genre || '自訂題材').slice(0, 60),
    currentScene: activeAct.scene,
    sceneLayout: activeAct.sceneLayout || '',
    worldview: String(raw.worldview || '').slice(0, 20000),
    styleRules: String(raw.styleRules || '').slice(0, 10000),
    storySummary: String(raw.storySummary || '').slice(0, 8000),
    ...(summaryPages?.length ? { summaryPages, activeSummaryPageId } : {}),
    clues: Array.isArray(raw.clues) ? raw.clues.slice(0, 100).map(c => String(c || '').slice(0, 300)) : [],
    characters: raw.characters.slice(0, 100).filter(c => c && typeof c === 'object').map(safeChar),
    acts,
    activeActId: activeAct.id,
    messages: activeAct.messages,
    snapshots: activeAct.snapshots,
    ...(aiPreset ? { aiPreset } : {})
  });
}

export function updateStorageUsageMeter() {
  const textEl = document.getElementById('storageUsageText');
  const barEl = document.getElementById('storageUsageBar');
  if (!textEl || !barEl) return;
  const { bytes, pct } = getStorageUsageInfo();
  const sizeStr = bytes >= 1024 * 1024
    ? `${(bytes / (1024 * 1024)).toFixed(2)} MB`
    : `${Math.max(1, Math.round(bytes / 1024))} KB`;
  textEl.textContent = `${sizeStr} / 5 MB (${pct}%)`;
  barEl.style.width = `${pct}%`;
  barEl.className = `h-full rounded-full transition-all duration-300 ${
    pct >= 88 ? 'bg-rose-500' : pct >= 70 ? 'bg-amber-500' : 'bg-indigo-500'
  }`;
}

export function getCloudSyncToken() {
  if (appState.cloudSync?.persistToken) {
    const localTok = safeRun(() => localStorage.getItem(CLOUD_TOKEN_LOCAL_KEY), '');
    if (localTok) return localTok.trim();
  }
  return safeRun(() => (sessionStorage.getItem(CLOUD_TOKEN_SESSION_KEY) || '').trim(), '');
}

export function setCloudSyncToken(token, persist = false) {
  const cleanToken = String(token || '').trim();
  const shouldPersist = Boolean(persist);
  if (!appState.cloudSync || typeof appState.cloudSync !== 'object') {
    appState.cloudSync = { gistId: '', lastSyncedAt: '', persistToken: shouldPersist };
  } else {
    appState.cloudSync.persistToken = shouldPersist;
  }
  if (!cleanToken) {
    clearCloudSyncToken();
    return;
  }
  const [getTarget, targetKey, getOther, otherKey] = shouldPersist
    ? [() => localStorage, CLOUD_TOKEN_LOCAL_KEY, () => sessionStorage, CLOUD_TOKEN_SESSION_KEY]
    : [() => sessionStorage, CLOUD_TOKEN_SESSION_KEY, () => localStorage, CLOUD_TOKEN_LOCAL_KEY];
  safeRun(() => getTarget().setItem(targetKey, cleanToken));
  safeRun(() => getOther().removeItem(otherKey));
}

export function clearCloudSyncToken() {
  safeRun(() => sessionStorage.removeItem(CLOUD_TOKEN_SESSION_KEY));
  safeRun(() => localStorage.removeItem(CLOUD_TOKEN_LOCAL_KEY));
}

export function getKvSyncCode() {
  if (appState.kvSync?.persistCode) {
    const localCode = safeRun(() => localStorage.getItem(KV_SYNC_CODE_LOCAL_KEY), '');
    if (localCode) return localCode.trim();
  }
  return safeRun(() => (sessionStorage.getItem(KV_SYNC_CODE_SESSION_KEY) || '').trim(), '');
}

export function setKvSyncCode(code, persist = false) {
  const cleanCode = String(code || '').trim();
  const shouldPersist = Boolean(persist);
  if (!appState.kvSync || typeof appState.kvSync !== 'object') {
    appState.kvSync = { lastSyncedAt: '', persistCode: shouldPersist, backupAcknowledged: false };
  } else {
    appState.kvSync.persistCode = shouldPersist;
  }
  if (!cleanCode) {
    clearKvSyncCode();
    return;
  }
  const [getTarget, targetKey, getOther, otherKey] = shouldPersist
    ? [() => localStorage, KV_SYNC_CODE_LOCAL_KEY, () => sessionStorage, KV_SYNC_CODE_SESSION_KEY]
    : [() => sessionStorage, KV_SYNC_CODE_SESSION_KEY, () => localStorage, KV_SYNC_CODE_LOCAL_KEY];
  safeRun(() => getTarget().setItem(targetKey, cleanCode));
  safeRun(() => getOther().removeItem(otherKey));
}

export function clearKvSyncCode() {
  safeRun(() => sessionStorage.removeItem(KV_SYNC_CODE_SESSION_KEY));
  safeRun(() => localStorage.removeItem(KV_SYNC_CODE_LOCAL_KEY));
}
const LEGACY_AUTO_BACKUP_RE = /^(回溯前自動備份|回朔前自動備份|撤銷前自動備份|刪除前自動備份|切換分支前備份|編輯重推前備份|重生成前自動備份)/;

export function slimLegacySnapshotsInScript(script) {
  if (!script || typeof script !== 'object') return false;
  let changed = false;
  const slimSnapArray = (snaps) => {
    if (!Array.isArray(snaps) || snaps.length === 0) return;
    const isAuto = (sn) => Boolean(sn?.isAuto || LEGACY_AUTO_BACKUP_RE.test(String(sn?.label || '')));
    while (snaps.filter(isAuto).length > 5) {
      const idx = snaps.findLastIndex(isAuto);
      if (idx === -1) break;
      snaps.splice(idx, 1);
      changed = true;
    }
    for (const snap of snaps) {
      if (!snap || typeof snap !== 'object') continue;
      if (Array.isArray(snap.messages)) {
        let lastAiIdx = -1;
        for (let i = snap.messages.length - 1; i >= 0; i--) {
          if (snap.messages[i]?.role === 'ai' && !snap.messages[i]?.isError) {
            lastAiIdx = i;
            break;
          }
        }
        snap.messages.forEach((m, i) => {
          if (!m || typeof m !== 'object') return;
          for (const k of ['thinking', 'errorDetail', 'usage', 'preTurnState']) {
            if (k in m) { delete m[k]; changed = true; }
          }
          if (i !== lastAiIdx) {
            if ('suggestions' in m) { delete m.suggestions; changed = true; }
            if ('directorIdeas' in m) { delete m.directorIdeas; changed = true; }
          }
        });
      }
      if (Array.isArray(snap.characters)) {
        snap.characters.forEach(c => {
          if (!c || typeof c !== 'object') return;
          for (const k of ['isNew', 'statusUpdated', 'outfitUpdated', 'locationUpdated', 'relationshipUpdated']) {
            if (k in c) { delete c[k]; changed = true; }
          }
        });
      }
    }
  };
  slimSnapArray(script.snapshots);
  if (Array.isArray(script.acts)) {
    script.acts.forEach(act => {
      if (act && Array.isArray(act.snapshots)) slimSnapArray(act.snapshots);
    });
  }
  return changed;
}
