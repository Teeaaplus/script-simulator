// Markdown novel export, JSON backup download helpers, and clipboard copy
import { getValidStoryMessages } from './state.js';

const exportHooks = {
  showToast: () => {}
};

export function setExportHooks(hooks = {}) {
  Object.assign(exportHooks, hooks);
}

export function exportScriptAsMarkdown(script, includeThinking = false) {
  const lines = [
    `# ${script.title}`,
    '',
    `- **題材**：${script.genre || '未分類'}`,
    `- **最後場景**：${script.currentScene || '未設定'}`,
    '',
    '## 世界觀與背景',
    script.worldview || '（無）',
    ''
  ];
  if (script.storySummary && script.storySummary.trim()) {
    lines.push('## 前情提要', script.storySummary.trim(), '');
  }
  lines.push('## 人物檔案');
  if (script.characters.length === 0) {
    lines.push('（無）', '');
  } else {
    script.characters.forEach(c => {
      lines.push(`- **${c.name}**（${c.role || '角色'}）${c.active ? '' : ' [場外]'}：${c.traits || c.motivation || ''}`);
    });
    lines.push('');
  }
  if (script.clues.length > 0) {
    lines.push('## 關鍵線索');
    script.clues.forEach((cl, i) => lines.push(`${i + 1}. ${cl}`));
    lines.push('');
  }
  lines.push('---', '', '## 故事正文', '');
  getValidStoryMessages(script).forEach((m, idx) => {
    if (m.role === 'ai') {
      lines.push(`### 第 ${idx + 1} 幕${m.timestamp ? ` · ${m.timestamp}` : ''}`);
      if (includeThinking && m.thinking) {
        lines.push('', `> **AI 思考**：${String(m.thinking).replace(/\n/g, '\n> ')}`);
      }
      lines.push('', m.content || '', '');
    } else if (m.role === 'director') {
      if (includeThinking) {
        lines.push(`> 🎬 **導演指令**：${m.content}`, '');
      }
    } else {
      lines.push(`> **玩家行動**：${m.content}`, '');
    }
  });

  const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${(script.title || 'story').replace(/[\\/:*?"<>|]/g, '_')}.md`;
  a.click();
  URL.revokeObjectURL(url);
}



export function copyTextToClipboard(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(() => {
      exportHooks.showToast('已複製內容到剪貼簿', 'success');
    }).catch(() => fallbackCopy(text));
  } else {
    fallbackCopy(text);
  }
}

export function fallbackCopy(text) {
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  try {
    document.execCommand('copy');
    exportHooks.showToast('已複製內容到剪貼簿', 'success');
  } catch (e) {
    exportHooks.showToast('複製失敗，請手動選取', 'error');
  }
  ta.remove();
}



export function downloadTextFile(filename, content, mimeType = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
