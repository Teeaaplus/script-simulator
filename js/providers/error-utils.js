// Shared API error parsing, plain-language classification, and debug formatting utilities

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

export function classifyApiErrorReason(status, rawTextOrSummary = '') {
  const text = String(rawTextOrSummary || '');

  if (
    status === 402 ||
    /prepayment|credits?\s*(are\s*)?depleted|insufficient[_ ]?balance|payment[_ ]?required|credit balance is too low|out of credits/i.test(text)
  ) {
    return { label: '額度不足', message: 'API 額度或餘額不足，請前往供應商後台確認額度或儲值' };
  }

  if (
    status === 429 ||
    /rate[_ ]?limit|too many requests|resource[_ ]?exhausted|exceeded your current quota|insufficient[_ ]?quota|quota/i.test(text)
  ) {
    return { label: '目前限流或額度達上限', message: '目前限流或免費額度已達上限，請稍後再試或切換其他模型' };
  }

  if (
    status === 401 ||
    /invalid[_ ]?api[_ ]?key|api[_ ]?key not valid|api[_ ]?key.*expired|API_KEY_INVALID|API_KEY_EXPIRED|API_KEY_SERVICE_BLOCKED|API_KEY_HTTP_REFERRER_BLOCKED|API_KEY_IP_ADDRESS_BLOCKED|unauthorized|authentication[_ ]?error|incorrect api key/i.test(text)
  ) {
    return { label: '金鑰無效', message: 'API Key 無效或已過期，請檢查「AI 設定」中的金鑰' };
  }

  if (
    status === 403 ||
    /permission[_ ]?denied|forbidden|location is not supported|not available in your country|region/i.test(text)
  ) {
    return { label: '權限不足或地區受限', message: '權限不足，或目前帳號／地區無法存取此模型' };
  }

  if (status === 404 || /not found|does not exist|deprecated/i.test(text)) {
    return { label: '模型不存在', message: '找不到指定模型（名稱有誤或已下架），請切換其他模型' };
  }

  if (/context[_ ]?length|too many tokens|maximum context|token limit|input.*too long/i.test(text)) {
    return { label: '內容過長', message: '對話內容超出模型上限，建議先按「一鍵 AI 摘要舊劇情」或調小記憶視窗' };
  }

  if (/SAFETY|PROHIBITED_CONTENT|RECITATION|BLOCKLIST|SPII|content_filter|refusal|policy/i.test(text)) {
    return { label: '安全過濾攔截', message: '內容觸發模型安全過濾，請微調描述或切換其他模型' };
  }

  if (
    (typeof status === 'number' && status >= 500) ||
    /overloaded|unavailable|service unavailable|bad gateway|internal error|high demand|capacity/i.test(text)
  ) {
    return { label: '伺服器忙碌', message: '模型伺服器目前忙碌或暫時異常，請稍後再試' };
  }

  if (/逾時|timeout|timed out/i.test(text)) {
    return { label: '連線逾時', message: '連線逾時，模型回應過慢，請稍後重試' };
  }

  if (/網路錯誤|failed to fetch|network/i.test(text)) {
    return { label: '網路異常', message: '網路連線異常，請檢查網路狀態或 API 端點' };
  }

  if (/串流中斷|串流未完整結束|空回覆|未回傳有效內容/i.test(text)) {
    return { label: '輸出中斷', message: '模型回覆中途異常中斷或未輸出內容，請重試' };
  }

  if (status === 400) {
    return { label: '請求參數錯誤', message: '請求參數或格式不符，請檢查模型與設定' };
  }

  return {
    label: '暫時無法輸出',
    message: status ? `API 暫時無法回應（狀態碼 ${status}），請稍後再試` : '模型暫時無法輸出，請稍後再試'
  };
}

export function createApiError(prefix, status, rawText, meta = {}) {
  const { summary, rawDetail } = parseApiErrorBody(rawText, status);
  const reason = classifyApiErrorReason(status, `${summary} ${rawText}`);
  const err = new Error(reason.message);
  err.reasonLabel = reason.label;
  err.status = status;
  err.rawSummary = summary;
  const header = `${prefix} · HTTP ${status}${meta.model ? ` · Model: ${meta.model}` : ''}`;
  const detailBody = rawDetail || (summary && summary !== '無詳細錯誤訊息' ? summary : '');
  err.debugDetail = detailBody ? `${header}\n${detailBody}` : header;
  return err;
}

export function createStreamError(prefix, rawObjOrMsg, meta = {}) {
  const isObj = rawObjOrMsg && typeof rawObjOrMsg === 'object';
  const rawMsg = isObj
    ? String(rawObjOrMsg.message || rawObjOrMsg?.error?.message || JSON.stringify(rawObjOrMsg))
    : String(rawObjOrMsg || '');
  const reason = classifyApiErrorReason(null, rawMsg);
  const err = new Error(reason.message);
  err.reasonLabel = reason.label;
  const header = `${prefix}${meta.model ? ` · Model: ${meta.model}` : ''}`;
  const prettyDetail = isObj ? capText(JSON.stringify(rawObjOrMsg, null, 2), 8000) : capText(rawMsg, 8000);
  err.debugDetail = prettyDetail ? `${header}\n${prettyDetail}` : header;
  return err;
}
