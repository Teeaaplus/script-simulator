// Shared DOM helpers: element lookup, focus+select, Enter-to-commit binding
export const $ = (id) => document.getElementById(id);
export const focusAndSelect = (el) => { if (el) setTimeout(() => { el.focus(); el.select(); }, 30); };
export const bindEnterCommit = (id, fn) => {
  $(id)?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.isComposing) {
      e.preventDefault();
      fn();
    }
  });
};
