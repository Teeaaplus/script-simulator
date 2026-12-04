// xAI Grok streaming provider (delegates to OpenAI-compatible endpoint with xAI defaults)
import { callRealOpenAI } from './openai.js';

export const XAI_BASE_URL = 'https://api.x.ai/v1';
export const XAI_DEFAULT_MODEL = 'grok-4.3';

export async function callRealXai(script, ctx = {}) {
  return callRealOpenAI(
    script,
    {
      baseUrl: XAI_BASE_URL,
      defaultModel: XAI_DEFAULT_MODEL,
      providerLabel: 'xAI Grok',
      providerKey: 'xai'
    },
    ctx
  );
}
