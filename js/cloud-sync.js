// GitHub Secret Gist lightweight cloud backup & sync (pure frontend, zero secrets in payload)
import { syncActiveActFromScript } from './state.js';
import { sanitizeImportedScript } from './storage.js';

export const BACKUP_FILENAME = 'script-simulator-backup.json';
const GIST_API_BASE = 'https://api.github.com/gists';
const GIST_DESCRIPTION = '劇本推演工坊 (Script Simulator) 私人雲端備份';
const SENSITIVE_KEYS = new Set([
  'apiKey',
  'apiKeys',
  'apiKeysByBaseUrl',
  'token',
  'githubToken',
  'persistApiKey',
  'persistToken'
]);

export function stripSensitiveKeys(node) {
  if (Array.isArray(node)) {
    for (const item of node) stripSensitiveKeys(item);
    return node;
  }
  if (node && typeof node === 'object') {
    for (const key of Object.keys(node)) {
      if (SENSITIVE_KEYS.has(key)) {
        delete node[key];
      } else {
        stripSensitiveKeys(node[key]);
      }
    }
  }
  return node;
}

export function formatSyncTimestamp(isoStr) {
  const raw = String(isoStr || '').trim();
  if (!raw) return '尚未同步';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return '尚未同步';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function buildCloudPayload(state) {
  if (!state || !Array.isArray(state.scripts) || state.scripts.length === 0) {
    throw new Error('目前沒有可上傳的劇本資料');
  }
  state.scripts.forEach(s => syncActiveActFromScript(s));
  const clonedScripts = stripSensitiveKeys(JSON.parse(JSON.stringify(state.scripts)));
  return {
    schemaVersion: 1,
    updatedAt: new Date().toISOString(),
    activeScriptId: String(state.activeScriptId || clonedScripts[0].id || ''),
    scripts: clonedScripts
  };
}

export function parseCloudPayload(rawText) {
  let parsed;
  try {
    parsed = JSON.parse(String(rawText || ''));
  } catch (e) {
    throw new Error('雲端備份檔案不是合法的 JSON 格式');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || !Array.isArray(parsed.scripts) || parsed.scripts.length === 0) {
    throw new Error('雲端備份格式不符，或未包含任何有效劇本');
  }

  const seenIds = new Set();
  const sanitizedList = [];
  for (const rawScript of parsed.scripts.slice(0, 50)) {
    const cleaned = sanitizeImportedScript(rawScript);
    const origId = typeof rawScript?.id === 'string' ? rawScript.id.trim() : '';
    if (/^[a-zA-Z0-9_-]{1,64}$/.test(origId) && !seenIds.has(origId)) {
      cleaned.id = origId;
    }
    seenIds.add(cleaned.id);
    sanitizedList.push(cleaned);
  }

  const wantedActiveId = typeof parsed.activeScriptId === 'string' ? parsed.activeScriptId.trim() : '';
  const resolvedActiveId = sanitizedList.some(s => s.id === wantedActiveId)
    ? wantedActiveId
    : sanitizedList[0].id;

  return {
    schemaVersion: Number(parsed.schemaVersion) || 1,
    updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : '',
    activeScriptId: resolvedActiveId,
    scripts: sanitizedList
  };
}

function buildGithubHeaders(token, withBody = false) {
  const cleanToken = String(token || '').trim();
  if (!cleanToken) {
    throw new Error('請先填寫 GitHub Personal Access Token');
  }
  const headers = {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${cleanToken}`,
    'X-GitHub-Api-Version': '2022-11-28'
  };
  if (withBody) {
    headers['Content-Type'] = 'application/json';
  }
  return headers;
}

function validateGistId(gistId) {
  const clean = String(gistId || '').trim();
  if (clean && !/^[a-zA-Z0-9_-]{4,64}$/.test(clean)) {
    throw new Error('Gist ID 格式不正確，請檢查或清空欄位以自動搜尋');
  }
  return clean;
}

async function translateGithubError(res) {
  if (res.status === 401) {
    return new Error('GitHub Token 無效或已過期，請重新產生並填寫有效的 Token');
  }
  if (res.status === 403) {
    const errText = await res.text().catch(() => '');
    if (/rate limit/i.test(errText)) {
      return new Error('GitHub API 請求次數暫時達上限，請稍後再試');
    }
    return new Error('GitHub Token 缺少 gist 權限，請確認建立 Token 時已勾選「gist」權限');
  }
  if (res.status === 404) {
    return new Error('找不到指定的 Gist ID，建議清空 Gist ID 欄位後重新自動搜尋或建立');
  }
  return new Error(`GitHub Gist 同步失敗（HTTP ${res.status}），請稍後再試`);
}

const GIST_PAGE_SIZE = 100;
const GIST_MAX_PAGES = 20;

function hasNextPageLink(res) {
  const link = res?.headers?.get?.('link') || res?.headers?.get?.('Link') || '';
  return /rel="next"/i.test(link);
}

export async function verifyGistIsSecret(token, gistId) {
  const res = await fetch(`${GIST_API_BASE}/${encodeURIComponent(gistId)}`, {
    method: 'GET',
    headers: buildGithubHeaders(token)
  });
  if (!res.ok) {
    throw await translateGithubError(res);
  }
  const data = await res.json();
  if (data?.public !== false) {
    throw new Error('拒絕寫入公開 Gist：偵測到目標 Gist 為公開狀態，為避免私人劇本外洩已中止同步。請清空 Gist ID 讓系統自動建立新的私人 Secret Gist。');
  }
  return data;
}

export async function findExistingBackupGist(token) {
  const headers = buildGithubHeaders(token);
  for (let page = 1; page <= GIST_MAX_PAGES; page++) {
    const res = await fetch(`${GIST_API_BASE}?per_page=${GIST_PAGE_SIZE}&page=${page}`, {
      method: 'GET',
      headers
    });
    if (!res.ok) {
      throw await translateGithubError(res);
    }
    const list = await res.json();
    if (!Array.isArray(list) || list.length === 0) return '';
    const match = list.find(
      g => g && g.id && g.public === false && g.files && Object.prototype.hasOwnProperty.call(g.files, BACKUP_FILENAME)
    );
    if (match) return String(match.id);
    if (!hasNextPageLink(res) && list.length < GIST_PAGE_SIZE) break;
  }
  return '';
}

export async function pushToGist({ token, gistId = '', state }) {
  const cleanGistId = validateGistId(gistId);
  const headers = buildGithubHeaders(token, true);
  const payload = buildCloudPayload(state);
  const targetId = cleanGistId || (await findExistingBackupGist(token));
  const contentStr = JSON.stringify(payload, null, 2);

  let res;
  if (!targetId) {
    res = await fetch(GIST_API_BASE, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        description: GIST_DESCRIPTION,
        public: false,
        files: {
          [BACKUP_FILENAME]: { content: contentStr }
        }
      })
    });
  } else {
    await verifyGistIsSecret(token, targetId);
    res = await fetch(`${GIST_API_BASE}/${encodeURIComponent(targetId)}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({
        description: GIST_DESCRIPTION,
        files: {
          [BACKUP_FILENAME]: { content: contentStr }
        }
      })
    });
  }

  if (!res.ok) {
    throw await translateGithubError(res);
  }
  const data = await res.json();
  return {
    gistId: String(data?.id || targetId),
    updatedAt: payload.updatedAt,
    scriptCount: payload.scripts.length
  };
}

export async function pullFromGist({ token, gistId = '' }) {
  const cleanGistId = validateGistId(gistId);
  const headers = buildGithubHeaders(token);
  const targetId = cleanGistId || (await findExistingBackupGist(token));
  if (!targetId) {
    throw new Error(`在此 GitHub 帳號下找不到既有的雲端備份（${BACKUP_FILENAME}），請先執行「上傳至雲端」`);
  }

  const res = await fetch(`${GIST_API_BASE}/${encodeURIComponent(targetId)}`, {
    method: 'GET',
    headers
  });
  if (!res.ok) {
    throw await translateGithubError(res);
  }
  const data = await res.json();
  const fileObj = data?.files?.[BACKUP_FILENAME];
  if (!fileObj) {
    throw new Error(`此 Gist 中未包含備份檔案（${BACKUP_FILENAME}）`);
  }

  let rawContent = typeof fileObj.content === 'string' ? fileObj.content : '';
  if (fileObj.truncated && typeof fileObj.raw_url === 'string' && fileObj.raw_url.startsWith('https://gist.githubusercontent.com/')) {
    const rawRes = await fetch(fileObj.raw_url, { method: 'GET' });
    if (!rawRes.ok) {
      throw new Error(`讀取完整雲端備份檔案失敗（HTTP ${rawRes.status}）`);
    }
    rawContent = await rawRes.text();
  }

  const parsed = parseCloudPayload(rawContent);
  return {
    gistId: String(data?.id || targetId),
    updatedAt: parsed.updatedAt || String(data?.updated_at || ''),
    activeScriptId: parsed.activeScriptId,
    scripts: parsed.scripts
  };
}

function normalizeScriptForCompare(script) {
  if (!script || typeof script !== 'object') return null;
  const acts = Array.isArray(script.acts) && script.acts.length > 0
    ? script.acts
    : [{ id: 'act-1', title: '第一幕', scene: script.currentScene || '', messages: script.messages || [], snapshots: script.snapshots || [] }];
  return {
    title: String(script.title || ''),
    genre: String(script.genre || ''),
    currentScene: String(script.currentScene || ''),
    sceneLayout: String(script.sceneLayout || ''),
    worldview: String(script.worldview || ''),
    styleRules: String(script.styleRules || ''),
    storySummary: String(script.storySummary || ''),
    summaryPages: Array.isArray(script.summaryPages)
      ? script.summaryPages
          .filter(p => String(p?.content || '').trim())
          .map(p => ({
            title: String(p?.title || ''),
            content: String(p?.content || '').trim(),
            enabled: p?.enabled !== false
          }))
      : [],
    clues: Array.isArray(script.clues) ? script.clues.map(c => String(c || '')) : [],
    aiPreset: script.aiPreset && typeof script.aiPreset === 'object'
      ? {
          provider: String(script.aiPreset.provider || ''),
          baseUrl: String(script.aiPreset.baseUrl || ''),
          model: String(script.aiPreset.model || '')
        }
      : null,
    characters: Array.isArray(script.characters)
      ? script.characters.map(c => ({
          avatar: String(c?.avatar || ''),
          name: String(c?.name || ''),
          role: String(c?.role || ''),
          appearance: String(c?.appearance || ''),
          physique: String(c?.physique || ''),
          outfit: String(c?.outfit || ''),
          location: String(c?.location || ''),
      relationship: String(c?.relationship || ''),
          status: String(c?.status || ''),
          traits: String(c?.traits || ''),
          motivation: String(c?.motivation || ''),
          active: c?.active !== false,
          statusLocked: Boolean(c?.statusLocked)
        }))
      : [],
    acts: acts.map(a => ({
      id: String(a?.id || ''),
      title: String(a?.title || ''),
      scene: String(a?.scene || ''),
      messages: Array.isArray(a?.messages)
        ? a.messages.map(m => ({
            role: String(m?.role || ''),
            content: String(m?.content || ''),
            thinking: String(m?.thinking || ''),
            usedModel: String(m?.usedModel || ''),
            ...(m?.fallbackFrom ? { fallbackFrom: String(m.fallbackFrom) } : {}),
            isError: Boolean(m?.isError)
          }))
        : []
    }))
  };
}

export function getScriptMergeStats(script) {
  const acts = Array.isArray(script?.acts) && script.acts.length > 0
    ? script.acts
    : [{ id: 'act-1', title: '第一幕', messages: Array.isArray(script?.messages) ? script.messages : [] }];
  let messageCount = 0;
  let lastTimestamp = '';
  for (const act of acts) {
    const msgs = Array.isArray(act?.messages) ? act.messages : [];
    for (const m of msgs) {
      if (!m || m.isError) continue;
      messageCount++;
      const ts = String(m.timestamp || '').trim();
      if (ts) lastTimestamp = ts;
    }
  }
  return {
    id: String(script?.id || ''),
    title: String(script?.title || '未命名劇本'),
    genre: String(script?.genre || '未分類'),
    actCount: acts.length,
    messageCount,
    charCount: Array.isArray(script?.characters) ? script.characters.length : 0,
    lastTimestamp
  };
}

export function planCloudMerge(localScripts = [], cloudScripts = []) {
  const locals = Array.isArray(localScripts) ? localScripts : [];
  const clouds = Array.isArray(cloudScripts) ? cloudScripts : [];
  locals.forEach(s => { if (s && typeof s === 'object') syncActiveActFromScript(s); });
  clouds.forEach(s => { if (s && typeof s === 'object') syncActiveActFromScript(s); });

  const localMap = new Map();
  locals.forEach(s => { if (s && s.id) localMap.set(s.id, s); });
  const cloudMap = new Map();
  clouds.forEach(s => { if (s && s.id) cloudMap.set(s.id, s); });

  const localOnly = [];
  const cloudOnly = [];
  const identical = [];
  const conflicts = [];

  for (const l of locals) {
    if (!l || !l.id) continue;
    const c = cloudMap.get(l.id);
    if (!c) {
      localOnly.push({ id: l.id, script: l, stats: getScriptMergeStats(l) });
      continue;
    }
    const localNorm = JSON.stringify(normalizeScriptForCompare(l));
    const cloudNorm = JSON.stringify(normalizeScriptForCompare(c));
    if (localNorm === cloudNorm) {
      identical.push({ id: l.id, script: l, stats: getScriptMergeStats(l) });
    } else {
      const localStats = getScriptMergeStats(l);
      const cloudStats = getScriptMergeStats(c);
      const defaultChoice = cloudStats.messageCount >= localStats.messageCount ? 'cloud' : 'local';
      conflicts.push({
        id: l.id,
        title: c.title || l.title || '未命名劇本',
        local: l,
        cloud: c,
        localStats,
        cloudStats,
        defaultChoice
      });
    }
  }

  for (const c of clouds) {
    if (!c || !c.id) continue;
    if (!localMap.has(c.id)) {
      cloudOnly.push({ id: c.id, script: c, stats: getScriptMergeStats(c) });
    }
  }

  return { localOnly, cloudOnly, identical, conflicts };
}

export function applyCloudMerge(localScripts = [], cloudScripts = [], resolutions = {}, opts = {}) {
  const plan = planCloudMerge(localScripts, cloudScripts);
  const conflictChoiceMap = new Map();
  let cloudWonCount = 0;
  let localWonCount = 0;

  for (const cf of plan.conflicts) {
    const picked = resolutions && (resolutions[cf.id] === 'local' || resolutions[cf.id] === 'cloud')
      ? resolutions[cf.id]
      : cf.defaultChoice;
    conflictChoiceMap.set(cf.id, picked);
    if (picked === 'cloud') cloudWonCount++;
    else localWonCount++;
  }

  const cloudById = new Map();
  (Array.isArray(cloudScripts) ? cloudScripts : []).forEach(c => { if (c && c.id) cloudById.set(c.id, c); });

  const merged = [];
  const seenIds = new Set();

  for (const l of (Array.isArray(localScripts) ? localScripts : [])) {
    if (!l || !l.id || seenIds.has(l.id)) continue;
    seenIds.add(l.id);
    const choice = conflictChoiceMap.get(l.id);
    if (choice === 'cloud' && cloudById.has(l.id)) {
      merged.push(JSON.parse(JSON.stringify(cloudById.get(l.id))));
    } else {
      merged.push(JSON.parse(JSON.stringify(l)));
    }
  }

  for (const item of plan.cloudOnly) {
    if (!item?.script?.id || seenIds.has(item.script.id)) continue;
    seenIds.add(item.script.id);
    merged.push(JSON.parse(JSON.stringify(item.script)));
  }

  const preferredActive = String(opts?.activeScriptId || '').trim();
  const cloudActive = String(opts?.cloudActiveScriptId || '').trim();
  const activeScriptId = merged.some(s => s.id === preferredActive)
    ? preferredActive
    : (merged.some(s => s.id === cloudActive) ? cloudActive : (merged[0]?.id || ''));

  return {
    scripts: merged,
    activeScriptId,
    summary: {
      addedCount: plan.cloudOnly.length,
      keptLocalOnlyCount: plan.localOnly.length,
      identicalCount: plan.identical.length,
      cloudWonCount,
      localWonCount
    }
  };
}
