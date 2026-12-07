// Shared API error parsing and formatting utilities (prevents truncation of JSON error bodies)

function capText(str, maxLen) {
  const s = String(str || '');
  if (s.length <= maxLen) return s;
  return `${s.slice(0, maxLen)}\n…（內容過長，僅顯示前 ${maxLen} 字元）`;
}

export function parseApiErrorBody(rawText, httpStatus = null) {
  const trimmed = String(rawText || '').trim();
  if (!trimmed) {
    return { summary: '無詳細錯誤訊息', rawDetail: '' };
  }

  try {
    const parsed = JSON.parse(trimmed);
    const rawDetail = capText(JSON.stringify(parsed, null, 2), 8000);
    const root = Array.isArray(parsed) ? parsed[0] : parsed;
    const errObj = (root && typeof root === 'object' && root.error !== undefined) ? root.error : root;

    let summary = '';
    if (typeof errObj === 'string' && errObj.trim()) {
      summary = capText(errObj.trim(), 2000);
    } else if (errObj && typeof errObj === 'object') {
      const msg = String(errObj.message || errObj.detail || errObj.error_description || '').trim();
      const rawTag = errObj.status || errObj.type || errObj.code || '';
      const tagStr = String(rawTag).trim();
      const tag = tagStr && (httpStatus == null || tagStr !== String(httpStatus)) ? tagStr : '';
      if (msg) {
        summary = capText(tag ? `[${tag}] ${msg}` : msg, 2000);
      } else {
        summary = capText(JSON.stringify(parsed), 2000);
      }
    } else {
      summary = capText(JSON.stringify(parsed), 2000);
    }

    return { summary, rawDetail };
  } catch (e) {
    return {
      summary: capText(trimmed, 2000),
      rawDetail: capText(trimmed, 8000)
    };
  }
}

export function createApiError(prefix, status, rawText, meta = {}) {
  const { summary, rawDetail } = parseApiErrorBody(rawText, status);
  const err = new Error(`${prefix} (${status})：${summary}`);
  err.status = status;
  const header = `HTTP ${status}${meta.model ? ` · Model: ${meta.model}` : ''}`;
  err.debugDetail = rawDetail ? `${header}\n${rawDetail}` : header;
  return err;
}
