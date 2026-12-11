// Timeline, snapshot branching, rewind, undo, and message deletion
import { getActiveScript, getActiveAct, runtime, uid, nowTimeStr } from './state.js';
import { saveState } from './storage.js';

const timelineHooks = {
  showToast: () => {},
  openConfirm: (_t, _m, onOk) => onOk(),
  abortActiveGeneration: () => {},
  renderMessages: () => {},
  renderSnapshots: () => {},
  renderAll: () => {}
};

export function setTimelineHooks(hooks = {}) {
  Object.assign(timelineHooks, hooks);
}

export const MAX_SNAPSHOTS = 20;
export const MAX_AUTO_BACKUPS = 5;
const AUTO_BACKUP_LABEL_RE = /^(回溯前自動備份|回朔前自動備份|撤銷前自動備份|刪除前自動備份|切換分支前備份|編輯重推前備份|重生成前自動備份)/;

function isAutoSnapshot(snap) {
  return Boolean(snap?.isAuto || AUTO_BACKUP_LABEL_RE.test(String(snap?.label || '')));
}

function slimSnapshotMessage(m, { keepSuggestions = false } = {}) {
  if (!m || typeof m !== 'object') return null;
  // 快照瘦身：略過 thinking / errorDetail / usage，並僅保留最後一則 AI 訊息的 suggestions / directorIdeas，避免還原後退回預設模板
  const keptSuggestions = keepSuggestions && Array.isArray(m.suggestions) && m.suggestions.length > 0
    ? m.suggestions.slice(0, 3).map(s => String(s || '').slice(0, 200)).filter(Boolean)
    : [];
  const keptDirectorIdeas = keepSuggestions && Array.isArray(m.directorIdeas) && m.directorIdeas.length > 0
    ? m.directorIdeas.slice(0, 3).map(s => String(s || '').slice(0, 200)).filter(Boolean)
    : [];
  return {
    id: m.id,
    role: m.role,
    content: m.content ?? '',
    ...(m.timestamp ? { timestamp: m.timestamp } : {}),
    ...(m.usedModel ? { usedModel: m.usedModel } : {}),
    ...(m.fallbackFrom ? { fallbackFrom: m.fallbackFrom } : {}),
    ...(keptSuggestions.length > 0 ? { suggestions: keptSuggestions } : {}),
    ...(keptDirectorIdeas.length > 0 ? { directorIdeas: keptDirectorIdeas } : {}),
    ...(m.isError ? { isError: true } : {})
  };
}

function slimSnapshotCharacter(c) {
  if (!c || typeof c !== 'object') return null;
  const clone = JSON.parse(JSON.stringify(c));
  delete clone.isNew;
  delete clone.statusUpdated;
  delete clone.outfitUpdated;
  delete clone.locationUpdated;
  delete clone.relationshipUpdated;
  return clone;
}

// Pure testable helpers
export function createSnapshotRecord(script, label = '', options = {}) {
  const activeAct = Array.isArray(script?.acts) && script.acts.length > 0 ? getActiveAct(script) : null;
  const finalLabel = label || `手動存檔（共 ${script.messages.length} 則紀錄）`;
  const isAuto = Boolean(options?.auto || AUTO_BACKUP_LABEL_RE.test(finalLabel));
  const snap = {
    id: uid('snap'),
    label: finalLabel,
    ...(isAuto ? { isAuto: true } : {}),
    createdAt: nowTimeStr(),
    currentScene: script.currentScene,
    // 快照屬於哪一幕：還原時用來判斷是否跨幕，舊快照沒有此欄位時視為同幕。
    actId: activeAct ? activeAct.id : (script.activeActId || ''),
    actTitle: activeAct ? String(activeAct.title || '') : '',
    messageCount: script.messages.length,
    messages: (() => {
      const msgs = script.messages || [];
      let lastAiIdx = -1;
      for (let i = msgs.length - 1; i >= 0; i--) {
        if (msgs[i]?.role === 'ai' && !msgs[i]?.isError) {
          lastAiIdx = i;
          break;
        }
      }
      return msgs.map((m, i) => slimSnapshotMessage(m, { keepSuggestions: i === lastAiIdx })).filter(Boolean);
    })(),
    ...(Array.isArray(script.characters) ? { characters: script.characters.map(slimSnapshotCharacter).filter(Boolean) } : {}),
    ...(Array.isArray(script.clues) ? { clues: JSON.parse(JSON.stringify(script.clues)) } : {})
  };
  if (!Array.isArray(script.snapshots)) script.snapshots = [];
  script.snapshots.unshift(snap);

  // 自動備份獨立上限（保留最近 5 筆），避免洗掉使用者手動命名的分支存檔
  while (script.snapshots.filter(isAutoSnapshot).length > MAX_AUTO_BACKUPS) {
    const oldestAutoIdx = script.snapshots.findLastIndex(isAutoSnapshot);
    if (oldestAutoIdx === -1) break;
    script.snapshots.splice(oldestAutoIdx, 1);
  }
  while (script.snapshots.length > MAX_SNAPSHOTS) {
    const oldestAutoIdx = script.snapshots.findLastIndex(isAutoSnapshot);
    if (oldestAutoIdx !== -1) {
      script.snapshots.splice(oldestAutoIdx, 1);
    } else {
      script.snapshots.pop();
    }
  }
  return snap;
}

export function applyRewindToIndex(script, idx) {
  if (idx < 0 || idx >= script.messages.length) return { ok: false, droppedCount: 0 };
  const droppedCount = script.messages.length - 1 - idx;
  if (droppedCount <= 0) return { ok: false, droppedCount: 0 };
  const backup = createSnapshotRecord(script, `回溯前自動備份（原 ${script.messages.length} 則）`, { auto: true });
  script.messages = script.messages.slice(0, idx + 1);
  return { ok: true, droppedCount, backup };
}

export function applyUndoLastTurn(script) {
  if (script.messages.length <= 1) return { ok: false, restoredInput: null, restoredState: false };
  createSnapshotRecord(script, `撤銷前自動備份（原 ${script.messages.length} 則）`, { auto: true });
  const last = script.messages[script.messages.length - 1];
  let restoredInput = null;
  let restoredState = false;
  if (last.role === 'ai' && last.preTurnState && typeof last.preTurnState === 'object') {
    if (Array.isArray(last.preTurnState.characters)) {
      script.characters = JSON.parse(JSON.stringify(last.preTurnState.characters));
      restoredState = true;
    }
    if (Array.isArray(last.preTurnState.clues)) {
      script.clues = JSON.parse(JSON.stringify(last.preTurnState.clues));
      restoredState = true;
    }
  }
  if (last.role === 'ai' && script.messages.length >= 2 && script.messages[script.messages.length - 2].role !== 'ai') {
    restoredInput = script.messages[script.messages.length - 2].content;
    script.messages.splice(-2, 2);
  } else {
    script.messages.pop();
  }
  return { ok: true, restoredInput, restoredState };
}

export function applyRestoreSnapshot(script, snapId) {
  const snap = (script.snapshots || []).find(s => s.id === snapId);
  if (!snap) return { ok: false, snapshot: null };
  createSnapshotRecord(script, `切換分支前備份（原 ${script.messages.length} 則）`, { auto: true });
  script.messages = JSON.parse(JSON.stringify(snap.messages));
  if (snap.currentScene) script.currentScene = snap.currentScene;
  if (Array.isArray(snap.characters)) script.characters = JSON.parse(JSON.stringify(snap.characters));
  if (Array.isArray(snap.clues)) script.clues = JSON.parse(JSON.stringify(snap.clues));
  return { ok: true, snapshot: snap };
}

// UI-integrated wrappers
export function createSnapshot(label = '') {
  const script = getActiveScript();
  const snap = createSnapshotRecord(script, label);
  saveState();
  timelineHooks.renderSnapshots();
  return snap;
}

export function rewindToMessage(msgId) {
  const script = getActiveScript();
  const idx = script.messages.findIndex(m => m.id === msgId);
  if (idx === -1) return;

  const droppedCount = script.messages.length - 1 - idx;
  if (droppedCount <= 0) {
    timelineHooks.showToast('這已經是最新的一則輸出', 'info');
    return;
  }

  timelineHooks.openConfirm(
    '回溯至此節點？',
    `將回溯並移除此處之後的 ${droppedCount} 則紀錄。系統會自動將原本的進度備份至上方「管理劇本」存檔區，隨時可以恢復。`,
    () => {
      timelineHooks.abortActiveGeneration();
      applyRewindToIndex(script, idx);
      runtime.editingMessageId = null;
      saveState();
      timelineHooks.renderMessages();
      timelineHooks.renderSnapshots();
      timelineHooks.showToast(`已回溯至第 ${idx + 1} 則紀錄`, 'success');
    }
  );
}

export function undoLastTurn() {
  if (runtime.isGenerating) return;
  const script = getActiveScript();
  if (script.messages.length <= 1) {
    timelineHooks.showToast('已回到劇本開端，無法再撤銷', 'warn');
    return;
  }
  const res = applyUndoLastTurn(script);
  if (res.restoredInput !== null && typeof document !== 'undefined') {
    const input = document.getElementById('userInput');
    if (input) input.value = res.restoredInput;
  }
  saveState();
  if (res.restoredState) timelineHooks.renderAll();
  else {
    timelineHooks.renderMessages();
    timelineHooks.renderSnapshots();
  }
  const msg = res.restoredState
    ? '已撤銷上一輪（對話、人物與線索已還原，原輸入已放回輸入框）'
    : '已退回上一輪對話（人物與線索未變更），原輸入已放回輸入框';
  timelineHooks.showToast(msg, 'info');
}

export function applyDeleteMessage(script, msgId) {
  const idx = script.messages.findIndex(m => m.id === msgId);
  if (idx === -1) return { ok: false, backup: null };
  const backup = createSnapshotRecord(script, `刪除前自動備份（原 ${script.messages.length} 則）`, { auto: true });
  script.messages.splice(idx, 1);
  return { ok: true, backup };
}

export function deleteMessage(msgId) {
  const script = getActiveScript();
  const idx = script.messages.findIndex(m => m.id === msgId);
  if (idx === -1) return;
  createSnapshotRecord(script, `刪除前自動備份（第 ${idx + 1} 則）`, { auto: true });
  script.messages.splice(idx, 1);
  saveState();
  timelineHooks.renderMessages();
  timelineHooks.renderSnapshots();
  timelineHooks.showToast('已刪除該則紀錄（刪除前已自動備份至存檔點）', 'info');
}

export function restoreSnapshot(snapId) {
  const script = getActiveScript();
  const snap = script.snapshots.find(s => s.id === snapId);
  if (!snap) return;

  const activeAct = Array.isArray(script?.acts) && script.acts.length > 0 ? getActiveAct(script) : null;
  const isCrossAct = Boolean(snap.actId && activeAct?.id && snap.actId !== activeAct.id);
  const confirmTitle = isCrossAct ? '跨幕恢復存檔分支？' : '恢復此存檔分支？';
  const confirmMsg = isCrossAct
    ? `⚠️ 此存檔屬於「${snap.actTitle || '其他幕次'}」，目前位於「${activeAct.title}」。確定要將目前這一幕的劇情替換為「${snap.label}」（${snap.messageCount} 則紀錄）嗎？您目前的進度仍會先自動備份。`
    : `將把目前劇情替換為「${snap.label}」（${snap.messageCount} 則紀錄）。您目前的進度會先自動備份。`;

  timelineHooks.openConfirm(
    confirmTitle,
    confirmMsg,
    () => {
      timelineHooks.abortActiveGeneration();
      applyRestoreSnapshot(script, snapId);
      saveState();
      timelineHooks.renderAll();
      timelineHooks.showToast('已恢復至指定分支節點', 'success');
    }
  );
}

export function renameSnapshotRecord(script, snapId, newLabel) {
  const clean = String(newLabel || '').trim().slice(0, 60);
  if (!clean) return null;
  const snap = (script.snapshots || []).find(s => s.id === snapId);
  if (!snap) return null;
  snap.label = clean;
  if (snap.isAuto) delete snap.isAuto;
  return snap;
}

export function compareSnapshotWithCurrent(script, snapId) {
  const snap = (script.snapshots || []).find(s => s.id === snapId);
  if (!snap) return null;
  const curMsgs = script.messages || [];
  const snapMsgs = snap.messages || [];
  let shared = 0;
  const minLen = Math.min(curMsgs.length, snapMsgs.length);
  while (shared < minLen && curMsgs[shared].id === snapMsgs[shared].id && curMsgs[shared].content === snapMsgs[shared].content) {
    shared++;
  }
  const curTail = curMsgs.slice(shared);
  const snapTail = snapMsgs.slice(shared);
  const lastCur = curMsgs[curMsgs.length - 1];
  const lastSnap = snapMsgs[snapMsgs.length - 1];
  return {
    snapId: snap.id,
    label: snap.label,
    sharedCount: shared,
    currentAhead: curTail.length,
    snapshotAhead: snapTail.length,
    currentLatestPreview: lastCur ? String(lastCur.content || '').slice(0, 72) : '（無紀錄）',
    snapshotLatestPreview: lastSnap ? String(lastSnap.content || '').slice(0, 72) : '（無紀錄）'
  };
}

export function searchMessagesAcrossActs(script, query, maxResults = 60) {
  const q = String(query || '').trim().toLowerCase();
  if (!script || !q) return [];
  const acts = Array.isArray(script.acts) && script.acts.length > 0
    ? script.acts
    : [{ id: script.activeActId || 'act_default', title: '第一幕', messages: Array.isArray(script.messages) ? script.messages : [] }];
  const results = [];
  for (const act of acts) {
    const msgs = Array.isArray(act.messages) ? act.messages : [];
    for (let i = 0; i < msgs.length; i++) {
      const m = msgs[i];
      if (!m || m.isError) continue;
      const text = String(m.content || '');
      const idx = text.toLowerCase().indexOf(q);
      if (idx === -1) continue;
      const start = Math.max(0, idx - 28);
      const end = Math.min(text.length, idx + q.length + 52);
      const excerpt = (start > 0 ? '…' : '') + text.slice(start, end).replace(/\s+/g, ' ') + (end < text.length ? '…' : '');
      results.push({
        actId: act.id,
        actTitle: act.title || '第一幕',
        msgId: m.id,
        msgIndex: i,
        role: m.role || 'ai',
        timestamp: m.timestamp || '',
        excerpt
      });
      if (results.length >= maxResults) return results;
    }
  }
  return results;
}
