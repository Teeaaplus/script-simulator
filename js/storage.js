// Persistence layer (localStorage / sessionStorage), import sanitization, and quota meter
import {
  DEFAULT_SCRIPTS,
  STORAGE_KEY,
  SESSION_KEY_STORAGE,
  CLOUD_TOKEN_SESSION_KEY,
  CLOUD_TOKEN_LOCAL_KEY,
  DEFAULT_UI_PREFS,
  SURFACE_PRESETS,
  appState,
  runtime,
  normalizeBaseUrlKey,
  defaultModelForBaseUrl,
  defaultModelForProvider,
  migrateLegacyModelId,
  sanitizeHexColor,
  uid,
  nowTimeStr,
  ensureScriptActs,
  syncActiveActFromScript,
  formatActTitle
} from './state.js';

const storageHooks = {
  showToast: () => {}
};

export function setStorageHooks(hooks = {}) {
  Object.assign(storageHooks, hooks);
}

export function getStorageUsageInfo(storage = typeof localStorage !== 'undefined' ? localStorage : null) {
  let bytes = 0;
  try {
    const raw = storage ? (storage.getItem(STORAGE_KEY) || '') : '';
    bytes = raw.length * 2;
  } catch (e) {
    bytes = 0;
  }
  const limitBytes = 5 * 1024 * 1024;
  const pct = Math.min(100, Math.round((bytes / limitBytes) * 100));
  return { bytes, limitBytes, kb: Math.round(bytes / 1024), pct };
}

export function loadState() {
  let migrated = false;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed.scripts) && parsed.scripts.length > 0) {
        appState.scripts = parsed.scripts;
      }
      appState.scripts.forEach(s => ensureScriptActs(s));
      if (parsed.activeScriptId && appState.scripts.some(s => s.id === parsed.activeScriptId)) {
        appState.activeScriptId = parsed.activeScriptId;
      } else {
        appState.activeScriptId = appState.scripts[0].id;
      }
      if (typeof parsed.fontSize === 'number') {
        appState.fontSize = Math.min(24, Math.max(12, parsed.fontSize));
      }
      if (parsed.theme === 'light' || parsed.theme === 'dark') {
        appState.theme = parsed.theme;
      }
      if (parsed.uiPrefs && typeof parsed.uiPrefs === 'object') {
        appState.uiPrefs = { ...DEFAULT_UI_PREFS, ...parsed.uiPrefs };
        if (!SURFACE_PRESETS[appState.uiPrefs.surfacePreset]) {
          appState.uiPrefs.surfacePreset = appState.theme === 'light' ? 'slate-light' : 'midnight';
        }
        appState.uiPrefs.sidebarWidth = Math.min(480, Math.max(260, Number(appState.uiPrefs.sidebarWidth) || 340));
        appState.uiPrefs.lineHeight = Math.min(2.2, Math.max(1.5, Number(appState.uiPrefs.lineHeight) || 1.85));
        appState.uiPrefs.accentColor = sanitizeHexColor(appState.uiPrefs.accentColor, '#6366f1');
        appState.uiPrefs.customCanvasBg = sanitizeHexColor(appState.uiPrefs.customCanvasBg, DEFAULT_UI_PREFS.customCanvasBg);
        appState.uiPrefs.customSurfaceBg = sanitizeHexColor(appState.uiPrefs.customSurfaceBg, DEFAULT_UI_PREFS.customSurfaceBg);
        appState.uiPrefs.customStoryText = sanitizeHexColor(appState.uiPrefs.customStoryText, DEFAULT_UI_PREFS.customStoryText);
        appState.uiPrefs.customDialogueColor = sanitizeHexColor(appState.uiPrefs.customDialogueColor, DEFAULT_UI_PREFS.customDialogueColor);
      } else {
        appState.uiPrefs = {
          ...DEFAULT_UI_PREFS,
          surfacePreset: appState.theme === 'light' ? 'slate-light' : 'midnight'
        };
      }
      if (parsed.aiConfig) {
        const hasExplicitPersist = typeof parsed.aiConfig.persistApiKey === 'boolean';
        const mergedKeys = {
          gemini: '',
          openai: '',
          claude: '',
          xai: '',
          ...(parsed.aiConfig.apiKeys && typeof parsed.aiConfig.apiKeys === 'object' ? parsed.aiConfig.apiKeys : {})
        };
        const mergedBaseUrlKeys = {
          ...(parsed.aiConfig.apiKeysByBaseUrl && typeof parsed.aiConfig.apiKeysByBaseUrl === 'object' ? parsed.aiConfig.apiKeysByBaseUrl : {})
        };
        const mergedModels = {
          gemini: 'gemini-3.5-flash-lite',
          openai: 'gpt-4.1-mini',
          claude: 'claude-sonnet-5-5',
          xai: 'grok-4.3',
          ...(parsed.aiConfig.modelsByProvider && typeof parsed.aiConfig.modelsByProvider === 'object' ? parsed.aiConfig.modelsByProvider : {})
        };
        const mergedBaseUrlModels = {
          ...(parsed.aiConfig.modelsByBaseUrl && typeof parsed.aiConfig.modelsByBaseUrl === 'object' ? parsed.aiConfig.modelsByBaseUrl : {})
        };
        const curProv = parsed.aiConfig.provider || 'mock';
        const baseKey = normalizeBaseUrlKey(parsed.aiConfig.baseUrl);
        if (curProv !== 'mock') {
          if (parsed.aiConfig.apiKey && !mergedKeys[curProv]) {
            mergedKeys[curProv] = String(parsed.aiConfig.apiKey);
          }
          if (parsed.aiConfig.model && !parsed.aiConfig.modelsByProvider?.[curProv]) {
            mergedModels[curProv] = String(parsed.aiConfig.model);
          }
        }
        if (mergedKeys.openai && !mergedBaseUrlKeys[baseKey]) {
          mergedBaseUrlKeys[baseKey] = String(mergedKeys.openai);
        }
        if (mergedModels.openai && !mergedBaseUrlModels[baseKey]) {
          mergedBaseUrlModels[baseKey] = String(mergedModels.openai);
        }

        // Migrate legacy / retired model IDs
        Object.keys(mergedModels).forEach(k => {
          const next = migrateLegacyModelId(mergedModels[k]);
          if (next && next !== mergedModels[k]) {
            mergedModels[k] = next;
            migrated = true;
          }
        });
        Object.keys(mergedBaseUrlModels).forEach(u => {
          const next = migrateLegacyModelId(mergedBaseUrlModels[u]);
          if (next && next !== mergedBaseUrlModels[u]) {
            mergedBaseUrlModels[u] = next;
            migrated = true;
          }
        });

        const hasAnyPersistedKey = Boolean(parsed.aiConfig.apiKey) ||
          Object.values(mergedKeys).some(v => Boolean(v)) ||
          Object.values(mergedBaseUrlKeys).some(v => Boolean(v));

        appState.aiConfig = {
          ...appState.aiConfig,
          ...parsed.aiConfig,
          apiKeys: mergedKeys,
          apiKeysByBaseUrl: mergedBaseUrlKeys,
          modelsByProvider: mergedModels,
          modelsByBaseUrl: mergedBaseUrlModels,
          persistApiKey: hasExplicitPersist ? parsed.aiConfig.persistApiKey : hasAnyPersistedKey
        };

        const nextModel = migrateLegacyModelId(appState.aiConfig.model);
        if (nextModel && nextModel !== appState.aiConfig.model) {
          appState.aiConfig.model = nextModel;
          migrated = true;
        }
        appState.aiConfig.memoryWindow = Math.min(60, Math.max(6, Number(appState.aiConfig.memoryWindow) || 20));
        if (!['low', 'medium', 'high', 'auto'].includes(appState.aiConfig.thinkingLevel)) {
          appState.aiConfig.thinkingLevel = 'low';
        }
        if (!['short', 'standard', 'long'].includes(appState.aiConfig.replyLength)) {
          appState.aiConfig.replyLength = 'standard';
        }
        appState.aiConfig.autoUpdateCharacterStatus = appState.aiConfig.autoUpdateCharacterStatus !== false;
        appState.aiConfig.autoUpdateClues = appState.aiConfig.autoUpdateClues !== false;
      }
      if (parsed.cloudSync && typeof parsed.cloudSync === 'object') {
        appState.cloudSync = {
          gistId: String(parsed.cloudSync.gistId || '').trim().slice(0, 80),
          lastSyncedAt: String(parsed.cloudSync.lastSyncedAt || '').slice(0, 40),
          persistToken: Boolean(parsed.cloudSync.persistToken)
        };
      } else {
        appState.cloudSync = { gistId: '', lastSyncedAt: '', persistToken: false };
      }
    }
    if (!appState.cloudSync?.persistToken) {
      try {
        localStorage.removeItem(CLOUD_TOKEN_LOCAL_KEY);
      } catch (e) {}
    }
    if (!appState.aiConfig.persistApiKey) {
      try {
        const rawSess = sessionStorage.getItem(SESSION_KEY_STORAGE);
        if (rawSess) {
          if (rawSess.trim().startsWith('{')) {
            const sessObj = JSON.parse(rawSess);
            if (sessObj && typeof sessObj === 'object') {
              const provMap = sessObj.providers && typeof sessObj.providers === 'object' ? sessObj.providers : sessObj;
              ['gemini', 'openai', 'claude', 'xai'].forEach(k => {
                if (typeof provMap[k] === 'string' && provMap[k]) {
                  appState.aiConfig.apiKeys[k] = provMap[k];
                }
              });
              if (sessObj.baseUrls && typeof sessObj.baseUrls === 'object') {
                Object.keys(sessObj.baseUrls).forEach(u => {
                  if (typeof sessObj.baseUrls[u] === 'string' && sessObj.baseUrls[u]) {
                    appState.aiConfig.apiKeysByBaseUrl[normalizeBaseUrlKey(u)] = sessObj.baseUrls[u];
                  }
                });
              } else if (appState.aiConfig.apiKeys.openai) {
                const bk = normalizeBaseUrlKey(appState.aiConfig.baseUrl);
                if (!appState.aiConfig.apiKeysByBaseUrl[bk]) {
                  appState.aiConfig.apiKeysByBaseUrl[bk] = appState.aiConfig.apiKeys.openai;
                }
              }
            }
          } else if (appState.aiConfig.provider !== 'mock') {
            const p = appState.aiConfig.provider;
            appState.aiConfig.apiKeys[p] = rawSess;
            if (p === 'openai') {
              appState.aiConfig.apiKeysByBaseUrl[normalizeBaseUrlKey(appState.aiConfig.baseUrl)] = rawSess;
            }
          }
        }
      } catch (e) {}
    }
    const activeP = appState.aiConfig.provider;
    const activeBaseKey = normalizeBaseUrlKey(appState.aiConfig.baseUrl);
    if (activeP === 'mock') {
      appState.aiConfig.apiKey = '';
    } else if (activeP === 'openai') {
      appState.aiConfig.apiKey = appState.aiConfig.apiKeysByBaseUrl[activeBaseKey] || '';
      if (!appState.aiConfig.model) {
        appState.aiConfig.model = appState.aiConfig.modelsByBaseUrl[activeBaseKey] || defaultModelForBaseUrl(activeBaseKey);
      }
    } else {
      appState.aiConfig.apiKey = appState.aiConfig.apiKeys[activeP] || '';
      if (!appState.aiConfig.model) {
        appState.aiConfig.model = appState.aiConfig.modelsByProvider[activeP] || defaultModelForProvider(activeP);
      }
    }
    if (migrated) saveState();
  } catch (e) {
    // Fallback silently to default in-memory state
  }
}

export function saveState(showIndicator = false) {
  try {
    if (Array.isArray(appState.scripts)) {
      appState.scripts.forEach(s => syncActiveActFromScript(s));
    }
    const persistKey = Boolean(appState.aiConfig.persistApiKey);
    const emptyKeys = { gemini: '', openai: '', claude: '', xai: '' };
    const currentKeys = { ...emptyKeys, ...(appState.aiConfig.apiKeys || {}) };
    const currentBaseUrlKeys = { ...(appState.aiConfig.apiKeysByBaseUrl || {}) };
    const storedAiConfig = {
      ...appState.aiConfig,
      apiKey: persistKey ? (appState.aiConfig.apiKey || '') : '',
      apiKeys: persistKey ? currentKeys : emptyKeys,
      apiKeysByBaseUrl: persistKey ? currentBaseUrlKeys : {}
    };
    const storedCloudSync = {
      gistId: String(appState.cloudSync?.gistId || '').trim().slice(0, 80),
      lastSyncedAt: String(appState.cloudSync?.lastSyncedAt || '').slice(0, 40),
      persistToken: Boolean(appState.cloudSync?.persistToken)
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      scripts: appState.scripts,
      activeScriptId: appState.activeScriptId,
      fontSize: appState.fontSize,
      theme: appState.theme,
      uiPrefs: appState.uiPrefs,
      aiConfig: storedAiConfig,
      cloudSync: storedCloudSync
    }));
    try {
      const hasAnySessionKey = Object.values(currentKeys).some(v => Boolean(v)) ||
        Object.values(currentBaseUrlKeys).some(v => Boolean(v));
      if (!persistKey && hasAnySessionKey) {
        sessionStorage.setItem(SESSION_KEY_STORAGE, JSON.stringify({
          providers: currentKeys,
          baseUrls: currentBaseUrlKeys
        }));
      } else {
        sessionStorage.removeItem(SESSION_KEY_STORAGE);
      }
    } catch (e) {}
  } catch (e) {
    const now = Date.now();
    if (now - runtime.lastQuotaWarnAt > 15000) {
      runtime.lastQuotaWarnAt = now;
      storageHooks.showToast('本機儲存空間不足，請先匯出備份或清理舊回朔節點', 'warn');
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
    if (!inputTokens && !outputTokens) return undefined;
    return {
      inputTokens,
      outputTokens,
      estimated: Boolean(u.estimated)
    };
  };
  const safeMsg = (m) => {
    if (!m || typeof m !== 'object') return null;
    const role = m.role === 'ai' || m.role === 'director' ? m.role : 'user';
    const usage = safeUsage(m.usage);
    return {
      id: uid('m'),
      role,
      content: String(m.content || '').slice(0, 20000),
      thinking: m.thinking ? String(m.thinking).slice(0, 10000) : '',
      suggestions: Array.isArray(m.suggestions) ? m.suggestions.slice(0, 3).map(s => String(s || '').slice(0, 200)) : [],
      directorIdeas: Array.isArray(m.directorIdeas) ? m.directorIdeas.slice(0, 3).map(s => String(s || '').slice(0, 200)) : [],
      usedModel: m.usedModel ? String(m.usedModel).slice(0, 80) : '',
      ...(usage ? { usage } : {}),
      isError: Boolean(m.isError),
      errorDetail: m.errorDetail ? String(m.errorDetail).slice(0, 10000) : '',
      timestamp: String(m.timestamp || '').slice(0, 20)
    };
  };
  const safeChar = (c) => ({
    id: uid('c'),
    avatar: String(c.avatar || '👤').trim().slice(0, 12) || '👤',
    name: String(c.name || '未命名角色').trim().slice(0, 60) || '未命名角色',
    role: String(c.role || '').slice(0, 80),
    appearance: String(c.appearance || '').slice(0, 400),
    physique: String(c.physique || '').slice(0, 200),
    outfit: String(c.outfit || '').slice(0, 300),
    status: String(c.status || '').slice(0, 120),
    traits: String(c.traits || '').slice(0, 400),
    motivation: String(c.motivation || '').slice(0, 800),
    active: c.active !== false,
    statusLocked: Boolean(c.statusLocked)
  });
  const safeCharacters = raw.characters.slice(0, 100).filter(c => c && typeof c === 'object').map(safeChar);
  const safeSnap = (sn) => ({
    id: uid('snap'),
    label: String(sn.label || '匯入存檔').slice(0, 120),
    createdAt: String(sn.createdAt || '').slice(0, 20),
    currentScene: String(sn.currentScene || '').slice(0, 200),
    messageCount: Array.isArray(sn.messages) ? Math.min(2000, sn.messages.length) : 0,
    messages: Array.isArray(sn.messages) ? sn.messages.slice(0, 2000).map(safeMsg).filter(Boolean) : [],
    ...(Array.isArray(sn.characters) ? {
      characters: sn.characters.slice(0, 100).filter(c => c && typeof c === 'object').map(safeChar)
    } : {}),
    ...(Array.isArray(sn.clues) ? {
      clues: sn.clues.slice(0, 100).map(c => String(c || '').slice(0, 300))
    } : {})
  });

  let acts;
  let activeActId;
  if (Array.isArray(raw.acts) && raw.acts.length > 0) {
    const seenActIds = new Set();
    acts = raw.acts.slice(0, 50).filter(a => a && typeof a === 'object').map((a, idx) => {
      const rawActId = typeof a.id === 'string' ? a.id.trim() : '';
      let actId = /^[a-zA-Z0-9_-]{1,64}$/.test(rawActId) && !seenActIds.has(rawActId) ? rawActId : uid('act');
      seenActIds.add(actId);
      return {
        id: actId,
        title: String(a.title || '').trim().slice(0, 60) || formatActTitle(idx + 1),
        scene: String(a.scene ?? raw.currentScene ?? '').slice(0, 200),
        messages: Array.isArray(a.messages) ? a.messages.slice(0, 2000).map(safeMsg).filter(Boolean) : [],
        snapshots: Array.isArray(a.snapshots) ? a.snapshots.slice(0, 20).filter(sn => sn && typeof sn === 'object').map(safeSnap) : []
      };
    });
    if (acts.length === 0) {
      acts = [{
        id: 'act-1',
        title: '第一幕',
        scene: String(raw.currentScene || '').slice(0, 200),
        messages: Array.isArray(raw.messages) ? raw.messages.slice(0, 2000).map(safeMsg).filter(Boolean) : [],
        snapshots: Array.isArray(raw.snapshots) ? raw.snapshots.slice(0, 20).filter(sn => sn && typeof sn === 'object').map(safeSnap) : []
      }];
    }
    const wantedActId = typeof raw.activeActId === 'string' ? raw.activeActId.trim() : '';
    activeActId = acts.some(a => a.id === wantedActId) ? wantedActId : acts[0].id;
  } else {
    const legacyScene = String(raw.currentScene || '').slice(0, 200);
    const legacyMsgs = Array.isArray(raw.messages) ? raw.messages.slice(0, 2000).map(safeMsg).filter(Boolean) : [];
    const legacySnaps = Array.isArray(raw.snapshots) ? raw.snapshots.slice(0, 20).filter(sn => sn && typeof sn === 'object').map(safeSnap) : [];
    acts = [{
      id: 'act-1',
      title: '第一幕',
      scene: legacyScene,
      messages: legacyMsgs,
      snapshots: legacySnaps
    }];
    activeActId = 'act-1';
  }
  const activeAct = acts.find(a => a.id === activeActId) || acts[0];

  return {
    id: uid('script'),
    title,
    genre: String(raw.genre || '自訂題材').slice(0, 60),
    currentScene: activeAct.scene,
    worldview: String(raw.worldview || '').slice(0, 20000),
    styleRules: String(raw.styleRules || '').slice(0, 10000),
    storySummary: String(raw.storySummary || '').slice(0, 8000),
    clues: Array.isArray(raw.clues) ? raw.clues.slice(0, 100).map(c => String(c || '').slice(0, 300)) : [],
    characters: safeCharacters,
    acts,
    activeActId: activeAct.id,
    messages: activeAct.messages,
    snapshots: activeAct.snapshots
  };
}


export function updateStorageUsageMeter() {
  const textEl = document.getElementById('storageUsageText');
  const barEl = document.getElementById('storageUsageBar');
  if (!textEl || !barEl) return;
  let bytes = 0;
  try {
    const raw = localStorage.getItem(STORAGE_KEY) || '';
    bytes = new Blob([raw]).size;
  } catch (e) {}
  const maxBytes = 5 * 1024 * 1024;
  const pct = Math.min(100, Math.round((bytes / maxBytes) * 100));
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
  const persist = Boolean(appState.cloudSync?.persistToken);
  if (persist) {
    try {
      const localTok = localStorage.getItem(CLOUD_TOKEN_LOCAL_KEY);
      if (localTok) return localTok.trim();
    } catch (e) {}
  }
  try {
    return (sessionStorage.getItem(CLOUD_TOKEN_SESSION_KEY) || '').trim();
  } catch (e) {
    return '';
  }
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

  if (shouldPersist) {
    try {
      localStorage.setItem(CLOUD_TOKEN_LOCAL_KEY, cleanToken);
    } catch (e) {}
    try {
      sessionStorage.removeItem(CLOUD_TOKEN_SESSION_KEY);
    } catch (e) {}
  } else {
    try {
      sessionStorage.setItem(CLOUD_TOKEN_SESSION_KEY, cleanToken);
    } catch (e) {}
    try {
      localStorage.removeItem(CLOUD_TOKEN_LOCAL_KEY);
    } catch (e) {}
  }
}

export function clearCloudSyncToken() {
  try {
    sessionStorage.removeItem(CLOUD_TOKEN_SESSION_KEY);
  } catch (e) {}
  try {
    localStorage.removeItem(CLOUD_TOKEN_LOCAL_KEY);
  } catch (e) {}
}

