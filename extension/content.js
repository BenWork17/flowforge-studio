// FlowForge Companion — 100% ToS-Safe Assistive Prompt Filler (Isolated World)
// HARD INVARIANTS:
// - NEVER reads extToken or chrome.storage.
// - NEVER calls fetch() or contacts 127.0.0.1:3001 or any private API.
// - NEVER clicks Generate / Create / Download / Submit buttons.
// - NEVER touches CAPTCHAs, cookies, or authentication state.
// - ONLY fills the prompt text input when explicitly triggered by user click in Side Panel.

(() => {
  if (globalThis.__flowForgeCompanionContentReady) return;
  globalThis.__flowForgeCompanionContentReady = true;

  const MAX_SHADOW_DEPTH = 12;
  const CANDIDATE_SELECTOR =
    'textarea, [contenteditable="true"], [contenteditable="plaintext-only"], [contenteditable=""], [role="textbox"]';

  const PROMPT_HINT_RE =
    /prompt|describe|mô tả|nhập|video|scene|cảnh|idea|ý tưởng|what do you want|create|story|generate|tạo/i;
  const SEARCH_HINT_RE = /\b(search|tìm kiếm|filter|lọc|rename|đổi tên|title|tiêu đề)\b/i;

  function isElementVisible(el) {
    if (!el || !el.isConnected) return false;
    if (el.disabled || el.readOnly) return false;
    if (el.getAttribute('aria-disabled') === 'true' || el.getAttribute('aria-readonly') === 'true') {
      return false;
    }
    if (el.getAttribute('aria-hidden') === 'true') return false;

    let style;
    try {
      style = window.getComputedStyle(el);
    } catch {
      return false;
    }
    if (!style) return false;
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) {
      return false;
    }

    const rect = el.getBoundingClientRect();
    if (!rect || rect.width < 40 || rect.height < 18) return false;
    // Skip elements completely offscreen
    if (rect.bottom < 0 || rect.top > window.innerHeight + 400) return false;
    return true;
  }

  /**
   * Recursive open-Shadow-DOM walker with depth cap 12.
   * Collects visible candidate prompt input elements without touching closed shadow roots.
   */
  function querySelectorAllDeep(root, selector, maxDepth = MAX_SHADOW_DEPTH) {
    const results = [];
    const seen = new Set();

    function walk(node, depth) {
      if (!node || depth > maxDepth) return;
      if (typeof node.querySelectorAll === 'function') {
        let matches = [];
        try {
          matches = node.querySelectorAll(selector);
        } catch {
          matches = [];
        }
        for (const el of matches) {
          if (!seen.has(el)) {
            seen.add(el);
            if (isElementVisible(el)) {
              results.push(el);
            }
          }
        }

        // Traverse elements looking for open shadow roots
        let allEls = [];
        try {
          allEls = node.querySelectorAll('*');
        } catch {
          allEls = [];
        }
        for (const el of allEls) {
          if (el.shadowRoot) {
            walk(el.shadowRoot, depth + 1);
          }
        }
      }
    }

    walk(root, 0);
    return results;
  }

  function getDeepActiveElement(root = document, depth = 0) {
    if (!root || depth > MAX_SHADOW_DEPTH) return null;
    const active = root.activeElement;
    if (!active) return null;
    if (active.shadowRoot) {
      return getDeepActiveElement(active.shadowRoot, depth + 1) || active;
    }
    return active;
  }

  function getCandidateHints(el) {
    const parts = [
      el.getAttribute('placeholder') || '',
      el.getAttribute('aria-label') || '',
      el.getAttribute('data-placeholder') || '',
      el.getAttribute('title') || '',
      el.getAttribute('name') || '',
      el.id || '',
    ];
    const labelledBy = el.getAttribute('aria-labelledby');
    if (labelledBy) {
      for (const id of labelledBy.split(/\s+/)) {
        const labelEl = document.getElementById(id);
        if (labelEl && labelEl.textContent) {
          parts.push(labelEl.textContent.slice(0, 120));
        }
      }
    }
    return parts.join(' ').trim();
  }

  function scoreCandidate(el, activeEl) {
    const rect = el.getBoundingClientRect();
    const hints = getCandidateHints(el);
    const tag = (el.tagName || '').toUpperCase();
    const role = (el.getAttribute('role') || '').toLowerCase();
    const type = (el.getAttribute('type') || '').toLowerCase();

    if (role === 'searchbox' || type === 'search') return -100;

    let score = 0;
    if (tag === 'TEXTAREA') score += 30;
    else if (el.isContentEditable) score += 26;
    else if (role === 'textbox') score += 20;

    if (PROMPT_HINT_RE.test(hints)) score += 45;
    if (SEARCH_HINT_RE.test(hints) && !PROMPT_HINT_RE.test(hints)) score -= 40;

    // Composer dimensions: Flow prompt boxes are wide and multi-line/tall
    if (rect.width >= 300) score += 20;
    else if (rect.width >= 200) score += 10;
    else if (rect.width < 160) score -= 15;

    if (rect.height >= 44) score += 16;
    else if (rect.height >= 28) score += 8;

    // Composer is usually anchored toward center/bottom of Google Flow viewport
    if (rect.bottom >= window.innerHeight * 0.35) score += 12;

    if (activeEl && (activeEl === el || el.contains(activeEl))) {
      score += 14;
    }

    return score;
  }

  function findBestPromptInput() {
    const candidates = querySelectorAllDeep(document, CANDIDATE_SELECTOR, MAX_SHADOW_DEPTH);
    if (!candidates.length) return null;

    const activeEl = getDeepActiveElement();
    let bestEl = null;
    let bestScore = -Infinity;

    for (const el of candidates) {
      const score = scoreCandidate(el, activeEl);
      if (score > bestScore) {
        bestScore = score;
        bestEl = el;
      }
    }

    return bestScore >= 10 ? bestEl : null;
  }

  function delay(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function readElementText(el) {
    const tag = (el.tagName || '').toUpperCase();
    if (tag === 'TEXTAREA' || tag === 'INPUT') {
      return String(el.value || '');
    }
    return String(el.innerText || el.textContent || '');
  }

  function textWasAccepted(el, promptText) {
    const current = readElementText(el).trim();
    if (!current) return false;
    const probe = promptText.trim().slice(0, Math.min(20, promptText.trim().length));
    return current.includes(probe);
  }

  function selectAllInContentEditable(el) {
    try {
      const selection = window.getSelection();
      if (selection) {
        const range = document.createRange();
        range.selectNodeContents(el);
        selection.removeAllRanges();
        selection.addRange(range);
      }
    } catch {
      // Fallback to execCommand selectAll below
    }
    try {
      document.execCommand('selectAll', false);
    } catch {
      // Ignore
    }
  }

  async function fillTextareaElement(el, promptText) {
    try {
      el.scrollIntoView({ behavior: 'instant', block: 'nearest' });
    } catch {
      // Ignore
    }
    el.focus();

    const tag = (el.tagName || '').toUpperCase();
    const proto =
      tag === 'TEXTAREA' ? window.HTMLTextAreaElement?.prototype : window.HTMLInputElement?.prototype;
    const nativeSetter = proto ? Object.getOwnPropertyDescriptor(proto, 'value')?.set : null;

    if (typeof nativeSetter === 'function') {
      nativeSetter.call(el, promptText);
    } else {
      el.value = promptText;
    }

    try {
      el.dispatchEvent(
        new InputEvent('input', {
          bubbles: true,
          composed: true,
          inputType: 'insertReplacementText',
          data: promptText,
        }),
      );
    } catch {
      el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    }
    el.dispatchEvent(new Event('change', { bubbles: true, composed: true }));

    await delay(40);
    if (textWasAccepted(el, promptText)) {
      return {
        ok: true,
        method: 'textarea_native_setter',
        elementTag: tag.toLowerCase(),
        previewLength: promptText.length,
      };
    }

    return {
      ok: false,
      method: 'textarea_native_setter',
      reason: 'textarea_value_reverted',
    };
  }

  async function fillContentEditableElement(el, promptText) {
    try {
      el.scrollIntoView({ behavior: 'instant', block: 'nearest' });
    } catch {
      // Ignore
    }
    el.focus();

    // Strategy 1: select-all -> delete -> execCommand('insertText')
    selectAllInContentEditable(el);
    try {
      document.execCommand('delete', false);
    } catch {
      // Ignore
    }
    try {
      document.execCommand('insertText', false, promptText);
    } catch {
      // Ignore and try paste fallback
    }

    await delay(50);
    if (textWasAccepted(el, promptText)) {
      return {
        ok: true,
        method: 'contenteditable_execCommand',
        elementTag: (el.tagName || 'div').toLowerCase(),
        previewLength: promptText.length,
      };
    }

    // Strategy 2: Synthetic ClipboardEvent('paste') for Slate / ProseMirror / Lexical
    el.focus();
    selectAllInContentEditable(el);
    try {
      const dt = new DataTransfer();
      dt.setData('text/plain', promptText);
      const pasteEvent = new ClipboardEvent('paste', {
        bubbles: true,
        cancelable: true,
        composed: true,
        clipboardData: dt,
      });
      el.dispatchEvent(pasteEvent);
    } catch {
      // Ignore
    }

    await delay(50);
    if (textWasAccepted(el, promptText)) {
      return {
        ok: true,
        method: 'contenteditable_synthetic_paste',
        elementTag: (el.tagName || 'div').toLowerCase(),
        previewLength: promptText.length,
      };
    }

    return {
      ok: false,
      method: 'contenteditable_failed',
      reason: 'rich_editor_rejected_input',
    };
  }

  async function fillFlowPrompt(promptText) {
    if (typeof promptText !== 'string' || !promptText.trim()) {
      return { ok: false, method: 'none', reason: 'empty_prompt' };
    }

    const target = findBestPromptInput();
    if (!target) {
      return { ok: false, method: 'none', reason: 'no_prompt_input_found' };
    }

    const tag = (target.tagName || '').toUpperCase();
    if (tag === 'TEXTAREA' || tag === 'INPUT') {
      return await fillTextareaElement(target, promptText);
    }
    return await fillContentEditableElement(target, promptText);
  }

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!sender || sender.id !== chrome.runtime.id) return false;
    if (!message || typeof message.type !== 'string') return false;

    if (message.type === 'PING_FLOW_TAB') {
      const target = findBestPromptInput();
      sendResponse({
        ok: true,
        url: window.location.href,
        hasPromptInput: Boolean(target),
        inputTag: target ? (target.tagName || '').toLowerCase() : null,
      });
      return false;
    }

    if (message.type === 'FILL_FLOW_PROMPT') {
      fillFlowPrompt(String(message.promptText || ''))
        .then((res) => sendResponse(res))
        .catch((err) => {
          sendResponse({
            ok: false,
            method: 'none',
            reason: err instanceof Error ? err.message : 'unexpected_error',
          });
        });
      return true;
    }

    return false;
  });
})();
