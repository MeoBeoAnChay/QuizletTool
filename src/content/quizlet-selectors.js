(function (global) {
  'use strict';

  const HUD_ROOT_ID = 'qqa-hud-root';

  function isVisible(el) {
    if (!el || !(el instanceof Element)) return false;
    if (el.closest(`#${HUD_ROOT_ID}`)) return false;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || parseFloat(style.opacity) === 0) {
      return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function cleanDomText(el) {
    if (!el) return '';
    // Clone to strip shortcut number badges (1, 2, 3, 4) or screen-reader-only labels
    const clone = el.cloneNode(true);
    clone.querySelectorAll('[aria-hidden="true"], .sr-only, [data-testid*="shortcut"]').forEach((n) => {
      if (/^[1-9A-D]$/i.test((n.textContent || '').trim())) {
        n.remove();
      }
    });
    return (clone.innerText || clone.textContent || '').replace(/\s+/g, ' ').trim();
  }

  function detectMode() {
    const host = window.location.hostname.toLowerCase();
    const path = window.location.pathname.toLowerCase();
    if (host.includes('quizlet.live') || path.includes('/live')) return 'live';
    if (path.includes('/blast')) return 'blast';
    if (path.includes('/learn')) return 'learn';
    if (path.includes('/test')) return 'test';
    if (path.includes('/match') || path.includes('/micromatch')) return 'match';
    if (path.includes('/flashcards') || path.includes('/flash-cards')) return 'flashcards';
    if (path.includes('/write')) return 'write';
    if (path.includes('/spell')) return 'spell';
    return 'set';
  }

  /**
   * Scrape Term <-> Definition pairs from a Quizlet study set page or embedded __NEXT_DATA__.
   * @returns {Array<{term: string, definition: string}>}
   */
  function scrapeStudySetFromPage() {
    const cards = [];
    const seen = new Set();

    function addCard(term, definition) {
      const t = (term || '').replace(/\s+/g, ' ').trim();
      const d = (definition || '').replace(/\s+/g, ' ').trim();
      if (!t || !d) return;
      const key = `${t.toLowerCase()}|||${d.toLowerCase()}`;
      if (!seen.has(key)) {
        seen.add(key);
        cards.push({ term: t, definition: d });
      }
    }

    // Strategy 1: DOM term cards on the set page
    const rowSelectors = [
      '[data-testid="set-page-term-card"]',
      '[data-testid*="term-card"]',
      '.SetPageTerms-term',
      '.SetPageTerm-content',
      '.SetPageTerm',
      '[class*="SetPageTerm-inner"]'
    ];
    for (const sel of rowSelectors) {
      const rows = document.querySelectorAll(sel);
      if (rows.length > 0) {
        rows.forEach((row) => {
          const termTexts = row.querySelectorAll('.TermText, .FormattedText');
          const wordEl =
            row.querySelector('[data-testid="set-page-term-card-side-term"]') ||
            row.querySelector('[data-testid*="side-term"]') ||
            row.querySelector('.SetPageTerm-wordText') ||
            termTexts[0];
          const defEl =
            row.querySelector('[data-testid="set-page-term-card-side-definition"]') ||
            row.querySelector('[data-testid*="side-definition"]') ||
            row.querySelector('.SetPageTerm-definitionText') ||
            termTexts[1];

          if (wordEl && defEl && wordEl !== defEl) {
            addCard(wordEl.innerText || wordEl.textContent, defEl.innerText || defEl.textContent);
          }
        });
        if (cards.length > 0) break;
      }
    }

    // Strategy 2: Pairwise .TermText fallback if Strategy 1 found nothing
    if (cards.length === 0) {
      const termTexts = document.querySelectorAll('.SetPageTerms-termsList .TermText, [class*="SetPageTerms"] .TermText, [class*="SetPageTerms"] .FormattedText');
      if (termTexts.length >= 2) {
        for (let i = 0; i + 1 < termTexts.length; i += 2) {
          addCard(termTexts[i].innerText, termTexts[i + 1].innerText);
        }
      }
    }

    // Strategy 3: Embedded __NEXT_DATA__ JSON (if present in SSR HTML)
    try {
      const nextDataEl = document.getElementById('__NEXT_DATA__');
      if (nextDataEl && nextDataEl.textContent) {
        const data = JSON.parse(nextDataEl.textContent);
        const stack = [data];
        while (stack.length > 0) {
          const node = stack.pop();
          if (!node || typeof node !== 'object') continue;
          if (Array.isArray(node)) {
            for (const item of node) stack.push(item);
          } else {
            if (typeof node.word === 'string' && typeof node.definition === 'string') {
              addCard(node.word, node.definition);
            } else if (Array.isArray(node.cardSides) && node.cardSides.length >= 2) {
              const side0 = node.cardSides[0]?.media?.[0]?.plainText;
              const side1 = node.cardSides[1]?.media?.[0]?.plainText;
              if (side0 && side1) addCard(side0, side1);
            }
            for (const val of Object.values(node)) {
              if (val && typeof val === 'object') stack.push(val);
            }
          }
        }
      }
    } catch (_) {
      // Ignore JSON parse errors
    }

    // Strategy 4: Fetch study set data from Quizlet API if URL contains a set ID
    // (this is async, but scrapeStudySetFromPage is sync – so we store a promise
    //  and the caller can await fetchStudySetFromApi() separately)

    // Strategy 5: Parse all visible two-column rows (generic table / list fallback)
    if (cards.length === 0) {
      const allTermTexts = document.querySelectorAll('.TermText, .FormattedText');
      if (allTermTexts.length >= 2) {
        // Group by closest shared parent (term-card row)
        const parentGroups = new Map();
        for (const el of allTermTexts) {
          const p = el.parentElement?.parentElement || el.parentElement;
          if (!p) continue;
          if (!parentGroups.has(p)) parentGroups.set(p, []);
          parentGroups.get(p).push(el);
        }
        for (const group of parentGroups.values()) {
          if (group.length >= 2) {
            addCard(group[0].innerText, group[1].innerText);
          }
        }

        // Fallback: sequential pairs if grouping didn't work
        if (cards.length === 0) {
          for (let i = 0; i + 1 < allTermTexts.length; i += 2) {
            addCard(allTermTexts[i].innerText, allTermTexts[i + 1].innerText);
          }
        }
      }
    }

    return cards;
  }

  /**
   * Async: Fetch study set cards from Quizlet's internal API endpoint.
   * This gets ALL cards regardless of lazy-loading / scroll position.
   * @param {string} setId
   * @returns {Promise<Array<{term: string, definition: string}>>}
   */
  async function fetchStudySetFromApi(setId) {
    if (!setId) return [];
    const cards = [];
    const seen = new Set();

    function addCard(term, definition) {
      const t = (term || '').replace(/\s+/g, ' ').trim();
      const d = (definition || '').replace(/\s+/g, ' ').trim();
      if (!t || !d) return;
      const key = `${t.toLowerCase()}|||${d.toLowerCase()}`;
      if (!seen.has(key)) {
        seen.add(key);
        cards.push({ term: t, definition: d });
      }
    }

    // Helper to deep-walk a JSON object and extract cards from various formats
    function extractCardsFromJson(json) {
      const stack = [json];
      while (stack.length > 0) {
        const node = stack.pop();
        if (!node || typeof node !== 'object') continue;
        if (Array.isArray(node)) {
          for (const item of node) stack.push(item);
          continue;
        }
        // Format: { word, definition }
        if (typeof node.word === 'string' && typeof node.definition === 'string') {
          addCard(node.word, node.definition);
        }
        // Format: { cardSides: [{ media: [{ plainText }] }, ...] }
        if (Array.isArray(node.cardSides) && node.cardSides.length >= 2) {
          const side0 = node.cardSides[0]?.media?.[0]?.plainText;
          const side1 = node.cardSides[1]?.media?.[0]?.plainText;
          if (side0 && side1) addCard(side0, side1);
        }
        // Format: { term: { _text }, definition: { _text } } or { front, back }
        if (typeof node.front === 'string' && typeof node.back === 'string') {
          addCard(node.front, node.back);
        }
        for (const val of Object.values(node)) {
          if (val && typeof val === 'object') stack.push(val);
        }
      }
    }

    // Quizlet exposes study set data at multiple API-like endpoints
    const urls = [
      `https://quizlet.com/webapi/3.4/studiable-item-documents?filters%5BstudiableContainerId%5D=${setId}&filters%5BstudiableContainerType%5D=1&perPage=500&page=1`,
      `https://quizlet.com/webapi/3.2/sets/${setId}/terms?limit=500`,
      `https://quizlet.com/webapi/3.4/sets/${setId}?include=terms`,
      `https://quizlet.com/webapi/3.2/studiable-item-documents?filters%5BstudiableContainerId%5D=${setId}&filters%5BstudiableContainerType%5D=1&perPage=500&page=1`
    ];

    for (const url of urls) {
      try {
        const resp = await fetch(url, {
          credentials: 'include',
          headers: { 'Accept': 'application/json' }
        });
        if (!resp.ok) continue;
        const json = await resp.json();
        extractCardsFromJson(json);

        // Handle pagination: check if there are more pages
        if (json.responses) {
          for (const r of json.responses) {
            const paging = r?.paging;
            if (paging && paging.page < paging.totalPages) {
              for (let page = 2; page <= paging.totalPages && page <= 10; page++) {
                try {
                  const pageUrl = url.replace(/page=\d+/, `page=${page}`);
                  const pageResp = await fetch(pageUrl, {
                    credentials: 'include',
                    headers: { 'Accept': 'application/json' }
                  });
                  if (pageResp.ok) {
                    const pageJson = await pageResp.json();
                    extractCardsFromJson(pageJson);
                  }
                } catch (_) { /* skip page */ }
              }
            }
          }
        }

        if (cards.length > 0) break;
      } catch (_) {
        // Network/CORS error, try next URL
      }
    }

    return cards;
  }

  const UI_LABEL_RE = /^(definition|term|định nghĩa|thuật ngữ|choose an answer|chọn một đáp án|chọn đáp án đúng|your answer|câu trả lời của bạn|don't know\??|không biết\??|\d+\s*(of|\/)\s*\d+)$/i;

  function isUiLabel(text) {
    if (!text) return true;
    const trimmed = text.trim();
    if (!trimmed) return true;
    if (/^[-_=•·.~*─—\s]+$/.test(trimmed)) return true;
    return UI_LABEL_RE.test(trimmed);
  }

  /**
   * Find visible question prompt elements inside a container or document.
   */
  function findPromptElement(root = document) {
    const selectors = [
      '[data-testid="question-text"]',
      '[data-testid="Prompt"]',
      '[data-testid="prompt-text"]',
      '[data-testid*="prompt"]',
      '[class*="QuestionText"]',
      '[class*="PromptText"]',
      '[class*="FormattedText"][data-testid]',
      '.FormattedText',
      '.TermText'
    ];

    for (const sel of selectors) {
      const els = Array.from(root.querySelectorAll(sel)).filter(isVisible);
      for (const el of els) {
        if (el.closest('[role="button"], button, [data-testid*="option"]')) continue;
        const text = cleanDomText(el);
        if (text && !isUiLabel(text)) return { element: el, text };
      }
    }

    // Fallback inside a specific question container: find meaningful non-button text
    if (root !== document) {
      const textBlocks = Array.from(root.querySelectorAll('div, p, span, h1, h2, h3')).filter((el) => {
        if (!isVisible(el)) return false;
        if (el.closest('[role="button"], button, [data-testid*="option"], input, textarea, select')) return false;
        // Prefer leaf-ish text nodes so we don't grab the entire card wrapper
        const hasChildBlock = el.querySelector('button, [role="button"], input, textarea');
        if (hasChildBlock) return false;
        const txt = cleanDomText(el);
        return txt.length > 0 && !isUiLabel(txt);
      });
      if (textBlocks.length > 0) {
        const parts = [];
        const seen = new Set();
        for (const el of textBlocks) {
          const t = cleanDomText(el);
          if (!t || isUiLabel(t) || seen.has(t)) continue;
          seen.add(t);
          parts.push(t);
          if (parts.length >= 6) break;
        }
        if (parts.length > 0) {
          return { element: textBlocks[0], text: parts.join(' ') };
        }
      }
    }

    return null;
  }

  function isOptionSelected(el) {
    if (!el) return false;
    if (el.getAttribute('aria-checked') === 'true' || el.getAttribute('aria-pressed') === 'true') {
      return true;
    }
    if (el.getAttribute('data-selected') === 'true') return true;
    const input = el.querySelector('input[type="radio"], input[type="checkbox"]');
    return Boolean(input && input.checked);
  }

  function isValidOptionButton(el) {
    if (!isVisible(el)) return false;
    const aria = (el.getAttribute('aria-label') || '').toLowerCase();
    if (/audio|sound|speak|play|hint|skip|close|menu|edit|star|flag|settings/i.test(aria)) return false;
    const txt = cleanDomText(el);
    if (!txt) return false;
    if (/^(true|false|đúng|sai|don't know\??|không biết\??|continue|tiếp tục|skip|bỏ qua|hint|gợi ý|answer|submit|trả lời)$/i.test(txt)) {
      return false;
    }
    return true;
  }

  function dedupeNestedElements(elements) {
    return elements.filter((el) => !elements.some((other) => other !== el && other.contains(el)));
  }

  /**
   * Detect the next unanswered Multiple Choice question and its option buttons.
   */
  function findMultipleChoice(root = document, solvedElements = null) {
    const groups = [];
    const seenContainers = new Set();

    function addGroup(container, rawOptions) {
      const options = dedupeNestedElements(rawOptions.filter(isValidOptionButton));
      if (options.length < 2 || options.length > 6) return;
      if (seenContainers.has(container)) return;
      seenContainers.add(container);
      groups.push({ parent: container, options });
    }

    // Strategy 1: Explicit Quizlet option selectors
    const optionSelectors = [
      '[data-testid^="option-"]',
      '[data-testid*="mcq-option"]',
      '[data-testid*="answer-option"]',
      '[class*="MultipleChoice"] [role="button"]',
      '[class*="AnswerOption"]'
    ];

    for (const sel of optionSelectors) {
      const candidates = Array.from(root.querySelectorAll(sel)).filter(isValidOptionButton);
      const byParent = new Map();
      for (const el of candidates) {
        const parent = el.parentElement;
        if (!parent) continue;
        if (!byParent.has(parent)) byParent.set(parent, []);
        byParent.get(parent).push(el);
      }
      for (const [parent, group] of byParent.entries()) {
        addGroup(parent, group);
      }
      if (groups.length > 0) break;
    }

    // Strategy 2: Anchor by "Choose an answer" / question card containers (handles 2x2 grids & <button> / radio elements)
    if (groups.length === 0) {
      const labels = Array.from(root.querySelectorAll('div, span, p, h1, h2, h3, h4')).filter((el) => {
        if (!isVisible(el)) return false;
        const txt = cleanDomText(el);
        return /^(choose an answer|chọn một đáp án|chọn đáp án đúng)$/i.test(txt);
      });

      for (const lbl of labels) {
        let cur = lbl.parentElement;
        for (let depth = 0; depth < 5 && cur && cur !== document.body; depth++) {
          const btns = dedupeNestedElements(
            Array.from(cur.querySelectorAll('button, [role="button"], [role="radio"], [tabindex="0"], label')).filter(isValidOptionButton)
          );
          if (btns.length >= 2 && btns.length <= 6) {
            addGroup(cur, btns);
            break;
          }
          cur = cur.parentElement;
        }
      }
    }

    // Strategy 3: Structural fallback on button / [role="button"] / [role="radio"] sharing parent or grandparent
    if (groups.length === 0) {
      const candidates = dedupeNestedElements(
        Array.from(root.querySelectorAll('main button, main [role="button"], main [role="radio"], article button, article [role="button"], article [role="radio"], section button, section [role="button"], section [role="radio"]'))
          .filter(isValidOptionButton)
      );

      for (const level of [1, 2]) {
        const byAncestor = new Map();
        for (const el of candidates) {
          const anc = level === 1 ? el.parentElement : el.parentElement?.parentElement;
          if (!anc || anc === document.body || anc.tagName === 'MAIN') continue;
          if (!byAncestor.has(anc)) byAncestor.set(anc, []);
          byAncestor.get(anc).push(el);
        }
        for (const [anc, group] of byAncestor.entries()) {
          addGroup(anc, group);
        }
        if (groups.length > 0) break;
      }
    }

    for (const { parent, options } of groups) {
      const optTexts = options.map(cleanDomText);
      const isTF = optTexts.length === 2 &&
        optTexts.some((t) => /^(true|đúng)$/i.test(t)) &&
        optTexts.some((t) => /^(false|sai)$/i.test(t));
      if (isTF) continue;

      const container = parent.closest('article, section, [data-testid*="question"], [data-testid*="Question"], [class*="Question"]') || parent.parentElement || parent;
      if (solvedElements && (solvedElements.has(parent) || solvedElements.has(container))) continue;
      if (options.some(isOptionSelected)) continue;

      const prompt = findPromptElement(container) || findPromptElement(parent) || findPromptElement(root);
      if (!prompt) continue;

      return {
        container: parent,
        promptEl: prompt.element,
        promptText: prompt.text,
        options: options.map((el, idx) => ({ element: el, text: optTexts[idx] }))
      };
    }

    return null;
  }

  /**
   * Detect the next unanswered True/False question (typically in Test mode).
   */
  function findTrueFalseQuestion(root = document, solvedElements = null) {
    const buttons = Array.from(root.querySelectorAll('button, [role="button"]')).filter(isVisible);
    const trueBtns = buttons.filter((b) => /^(true|đúng)$/i.test(cleanDomText(b)));

    for (const trueBtn of trueBtns) {
      const cardRoot = trueBtn.closest('article, section, [class*="Question"], [data-testid*="question"]') || trueBtn.parentElement?.parentElement || root;
      if (solvedElements && solvedElements.has(cardRoot)) continue;

      const localButtons = Array.from(cardRoot.querySelectorAll('button, [role="button"]')).filter(isVisible);
      const falseBtn = localButtons.find((b) => /^(false|sai)$/i.test(cleanDomText(b)));
      if (!falseBtn) continue;
      if (isOptionSelected(trueBtn) || isOptionSelected(falseBtn)) continue;

      const promptEls = Array.from(
        cardRoot.querySelectorAll('.FormattedText, [data-testid*="prompt"], [data-testid*="term"], [data-testid*="definition"], .TermText')
      ).filter((el) => isVisible(el) && !el.closest('button, [role="button"]'));

      const texts = [];
      for (const el of promptEls) {
        const t = cleanDomText(el);
        if (t && !texts.includes(t)) texts.push(t);
      }

      if (texts.length < 2) continue;

      return {
        container: cardRoot,
        textA: texts[0],
        textB: texts[1],
        trueBtn,
        falseBtn
      };
    }

    return null;
  }

  /**
   * Detect the next unanswered Written / Type-answer question (Learn / Test / Write / Spell).
   */
  function findWrittenQuestion(root = document, solvedElements = null) {
    const inputs = Array.from(
      root.querySelectorAll('main input[type="text"], main input:not([type]), main textarea, article input[type="text"], article input:not([type]), article textarea')
    ).filter((el) => {
      if (!isVisible(el) || el.disabled || el.readOnly) return false;
      if (solvedElements && solvedElements.has(el)) return false;
      if ((el.value || '').trim().length > 0) return false;
      const placeholder = (el.getAttribute('placeholder') || '').toLowerCase();
      const aria = (el.getAttribute('aria-label') || '').toLowerCase();
      if (placeholder.includes('search') || placeholder.includes('tìm') || aria.includes('search')) {
        return false;
      }
      return true;
    });

    for (const inputEl of inputs) {
      const container = inputEl.closest('form, article, section, [class*="Question"], [data-testid*="question"]') || inputEl.parentElement?.parentElement || root;
      const prompt = findPromptElement(container) || findPromptElement(root);
      if (!prompt) continue;

      const submitBtn = Array.from(container.querySelectorAll('button[type="submit"], button'))
        .filter(isVisible)
        .find((b) => {
          if (b.type === 'submit') return true;
          const txt = cleanDomText(b);
          return /^(answer|submit|check|trả lời|kiểm tra|gửi)$/i.test(txt);
        });

      return {
        container: inputEl,
        promptText: prompt.text,
        inputEl,
        submitBtn: submitBtn || null
      };
    }

    return null;
  }

  /**
   * Detect an unanswered dropdown (<select>) matching row in Test mode.
   */
  function findSelectMatchingQuestion(root = document, solvedElements = null) {
    const selects = Array.from(root.querySelectorAll('main select, article select, section select')).filter((el) => {
      if (!isVisible(el) || el.disabled) return false;
      if (solvedElements && solvedElements.has(el)) return false;
      if (el.selectedIndex > 0) return false;
      return el.options && el.options.length >= 2;
    });

    for (const selectEl of selects) {
      const container = selectEl.closest('tr, li, [data-testid*="question"], [class*="Matching"], article, section') || selectEl.parentElement?.parentElement || root;
      const prompt = findPromptElement(container);
      if (!prompt) continue;

      const options = Array.from(selectEl.options).map((opt, idx) => ({
        index: idx,
        value: opt.value,
        text: (opt.textContent || '').trim()
      }));

      return {
        container: selectEl,
        promptText: prompt.text,
        selectEl,
        options
      };
    }

    return null;
  }

  /**
   * Detect visible tiles in Match / Multiplayer Match mode.
   */
  function findMatchTiles() {
    const selectors = [
      '[data-testid*="match"] [role="button"]',
      '.MatchModeQuestionGridBoard-tile',
      '[class*="MatchMode"] [role="button"]',
      '[class*="MultiplayerMatch"] [role="button"]',
      '[class*="MultiplayerMatch"] button',
      '[class*="MatchTile"]',
      '[class*="MatchCard"]',
      '[data-testid*="tile"]'
    ];

    const isUsableTile = (el) => {
      if (!isVisible(el)) return false;
      if (el.getAttribute('aria-disabled') === 'true' || el.disabled) return false;
      const style = window.getComputedStyle(el);
      if (style.pointerEvents === 'none') return false;
      const txt = cleanDomText(el);
      if (!txt) return false;
      if (/^(start game|bắt đầu|play again|chơi lại|quit|thoát|pause|tạm dừng)$/i.test(txt)) return false;
      return true;
    };

    let tiles = [];
    for (const sel of selectors) {
      const found = dedupeNestedElements(Array.from(document.querySelectorAll(sel)).filter(isUsableTile));
      if (found.length >= 2) {
        tiles = found;
        break;
      }
    }

    // Structural fallback on Match / Multiplayer Match pages
    if (tiles.length < 2 && detectMode() === 'match') {
      const candidates = dedupeNestedElements(
        Array.from(document.querySelectorAll('main button, main [role="button"], button, [role="button"]')).filter((el) => {
          if (!isUsableTile(el)) return false;
          const rect = el.getBoundingClientRect();
          return rect.top > 55 && rect.width >= 60 && rect.height >= 40;
        })
      );
      if (candidates.length >= 4 && candidates.length <= 24) {
        tiles = candidates;
      }
    }

    return tiles.map((el, idx) => ({
      id: idx,
      element: el,
      text: cleanDomText(el)
    }));
  }

  /**
   * Detect current question and answer options in Quizlet Live (individual or team mode).
   */
  function findLiveQuestion(root = document) {
    const isLiveOption = (el) => {
      if (!isValidOptionButton(el)) return false;
      if (el.disabled || el.getAttribute('aria-disabled') === 'true') return false;
      const rect = el.getBoundingClientRect();
      if (rect.top < 50 || rect.width < 80 || rect.height < 32) return false;
      const txt = cleanDomText(el);
      if (/^(leave|exit|thoát|join|tham gia|start|bắt đầu|ready|sẵn sàng|copy|share|chia sẻ|\d+\s*\/\s*\d+)$/i.test(txt)) {
        return false;
      }
      return true;
    };

    const optionSelectors = [
      '[data-testid^="option-"]',
      '[data-testid*="answer-option"]',
      '[class*="StudentAnswerOption"]',
      '[class*="LiveGameAnswerOption"]',
      '[class*="AnswerOption"]'
    ];

    let options = [];
    for (const sel of optionSelectors) {
      const found = dedupeNestedElements(
        Array.from(root.querySelectorAll(sel)).filter(isLiveOption)
      );
      if (found.length >= 2 && found.length <= 8) {
        options = found;
        break;
      }
    }

    // Fallback 1: Group button / [role="button"] / [tabindex="0"] by shared parent or grandparent
    if (options.length < 2) {
      const candidates = dedupeNestedElements(
        Array.from(root.querySelectorAll('button, [role="button"], [tabindex="0"]')).filter(isLiveOption)
      );
      for (const level of [1, 2]) {
        const byAnc = new Map();
        for (const el of candidates) {
          const anc = level === 1 ? el.parentElement : el.parentElement?.parentElement;
          if (!anc || anc === document.body) continue;
          if (!byAnc.has(anc)) byAnc.set(anc, []);
          byAnc.get(anc).push(el);
        }
        for (const group of byAnc.values()) {
          if (group.length >= 2 && group.length <= 8) {
            options = group;
            break;
          }
        }
        if (options.length >= 2) break;
      }
    }

    // Fallback 2: Clickable <div> cards (cursor: pointer) grouped by parent/grandparent
    if (options.length < 2) {
      const pointerDivs = dedupeNestedElements(
        Array.from(root.querySelectorAll('div')).filter((el) => {
          if (!isLiveOption(el)) return false;
          if (el.querySelector('button, [role="button"]')) return false;
          const style = window.getComputedStyle(el);
          return style.cursor === 'pointer';
        })
      );
      for (const level of [1, 2]) {
        const byAnc = new Map();
        for (const el of pointerDivs) {
          const anc = level === 1 ? el.parentElement : el.parentElement?.parentElement;
          if (!anc || anc === document.body) continue;
          if (!byAnc.has(anc)) byAnc.set(anc, []);
          byAnc.get(anc).push(el);
        }
        for (const group of byAnc.values()) {
          if (group.length >= 2 && group.length <= 6) {
            options = group;
            break;
          }
        }
        if (options.length >= 2) break;
      }
    }

    if (options.length < 2) return null;

    const optionSet = new Set(options);
    const optionsTop = Math.min(...options.map((o) => o.getBoundingClientRect().top));

    const isPromptCandidate = (el) => {
      if (!isVisible(el)) return false;
      if (optionSet.has(el) || el.closest('button, [role="button"]')) return false;
      if (options.some((opt) => el.contains(opt) || opt.contains(el))) return false;
      const rect = el.getBoundingClientRect();
      if (rect.top < 55 || rect.bottom > optionsTop + 25) return false;
      const t = cleanDomText(el);
      if (!t || isUiLabel(t)) return false;
      if (/^(quizlet live|team|solo|waiting|đang chờ|streak|score|điểm|\d+\s*\/\s*\d+)$/i.test(t)) return false;
      return true;
    };

    const promptSelectors = [
      '[data-testid*="prompt"]',
      '[data-testid*="question"]',
      '[class*="StudentPrompt"]',
      '[class*="LiveGameStudentPrompt"]',
      '[class*="Prompt"]',
      '.FormattedText',
      '.TermText',
      '[role="heading"]',
      'h1',
      'h2',
      'h3'
    ];

    let promptEl = null;
    let promptText = '';
    for (const sel of promptSelectors) {
      const els = Array.from(root.querySelectorAll(sel)).filter(isPromptCandidate);
      if (els.length > 0) {
        promptEl = els[0];
        promptText = cleanDomText(els[0]);
        break;
      }
    }

    // Fallback: pick largest-font visible text block located above the options grid
    if (!promptText) {
      const leafBlocks = Array.from(root.querySelectorAll('div, span, p, h1, h2, h3, h4')).filter((el) => {
        if (!isPromptCandidate(el)) return false;
        if (el.children.length > 0 && Array.from(el.children).some((c) => cleanDomText(c).length > 0)) {
          return false;
        }
        return true;
      });
      if (leafBlocks.length > 0) {
        leafBlocks.sort((a, b) => {
          const fsB = parseFloat(window.getComputedStyle(b).fontSize) || 0;
          const fsA = parseFloat(window.getComputedStyle(a).fontSize) || 0;
          return fsB - fsA;
        });
        promptEl = leafBlocks[0];
        promptText = cleanDomText(leafBlocks[0]);
      }
    }

    if (!promptText) return null;

    return {
      promptEl,
      promptText,
      options: options.map((el) => ({ element: el, text: cleanDomText(el) }))
    };
  }

  /**
   * Detect current prompt and moving clickable targets (asteroids/bubbles) in Quizlet Blast.
   */
  function findBlastQuestion(root = document, clickedTargets = null) {
    const targetSelectors = [
      '[data-testid*="asteroid"]',
      '[data-testid*="target"]',
      '[class*="Asteroid"]',
      '[class*="BlastTarget"]',
      '[class*="Blast"] button',
      '[class*="Blast"] [role="button"]',
      'main button',
      'main [role="button"]',
      'button',
      '[role="button"]'
    ];

    const isUsableTarget = (el) => {
      if (!isVisible(el)) return false;
      if (clickedTargets && clickedTargets.has(el)) return false;
      if (el.disabled || el.getAttribute('aria-disabled') === 'true') return false;
      const rect = el.getBoundingClientRect();
      if (rect.top < 50 || rect.width < 40 || rect.height < 24) return false;
      const aria = (el.getAttribute('aria-label') || '').toLowerCase();
      if (/pause|sound|audio|music|mute|settings|close|exit|quit|help/i.test(aria)) return false;
      const txt = cleanDomText(el);
      if (!txt || isUiLabel(txt)) return false;
      if (/^(start|play|bắt đầu|chơi lại|play again|pause|tạm dừng|quit|thoát|resume|tiếp tục)$/i.test(txt)) {
        return false;
      }
      return true;
    };

    let targets = [];
    for (const sel of targetSelectors) {
      const found = dedupeNestedElements(Array.from(root.querySelectorAll(sel)).filter(isUsableTarget));
      if (found.length >= 1) {
        targets = found;
        break;
      }
    }

    if (targets.length === 0) return null;

    const targetSet = new Set(targets);
    const promptSelectors = [
      '[data-testid*="prompt"]',
      '[data-testid*="question"]',
      '[class*="BlastPrompt"]',
      '[class*="Prompt"]',
      '[class*="Question"]',
      '.FormattedText',
      '.TermText',
      '[role="heading"]',
      'h1',
      'h2',
      'h3'
    ];

    let promptText = '';
    for (const sel of promptSelectors) {
      const els = Array.from(root.querySelectorAll(sel)).filter((el) => {
        if (!isVisible(el)) return false;
        if (targetSet.has(el) || el.closest('button, [role="button"]')) return false;
        if (targets.some((t) => el.contains(t))) return false;
        const t = cleanDomText(el);
        return t && !isUiLabel(t) && !/^(score|điểm|time|thời gian|wave|round|blast)$/i.test(t);
      });
      if (els.length > 0) {
        promptText = cleanDomText(els[0]);
        break;
      }
    }

    if (!promptText) return null;

    return {
      promptText,
      targets: targets.map((el) => ({ element: el, text: cleanDomText(el) }))
    };
  }

  /**
   * Count currently visible questions / match tiles on the page.
   */
  function countQuestionsOnPage() {
    const mode = detectMode();
    if (mode === 'match') {
      const tiles = findMatchTiles();
      return Math.floor(tiles.length / 2);
    }
    if (mode === 'live') {
      return findLiveQuestion(document) ? 1 : 0;
    }
    if (mode === 'blast') {
      return findBlastQuestion(document) ? 1 : 0;
    }

    let count = 0;
    const seen = new WeakSet();

    // Count unanswered or total MCQ / TF / Written blocks
    let safety = 0;
    while (safety < 100) {
      safety++;
      const tf = findTrueFalseQuestion(document, seen);
      if (tf) {
        if (tf.container) seen.add(tf.container);
        count++;
        continue;
      }
      const mcq = findMultipleChoice(document, seen);
      if (mcq) {
        if (mcq.container) seen.add(mcq.container);
        count++;
        continue;
      }
      const written = findWrittenQuestion(document, seen);
      if (written) {
        if (written.container) seen.add(written.container);
        count++;
        continue;
      }
      const selectMatch = findSelectMatchingQuestion(document, seen);
      if (selectMatch) {
        if (selectMatch.container) seen.add(selectMatch.container);
        count++;
        continue;
      }
      break;
    }

    return count;
  }

  /**
   * Find a Continue / Next / Got it button after answering in Learn mode.
   */
  function findContinueButton() {
    const buttons = Array.from(document.querySelectorAll('button, [role="button"]')).filter(isVisible);
    return buttons.find((b) =>
      /^(continue|next|got it|tiếp tục|tiếp theo|đã hiểu|press any key to continue)$/i.test(cleanDomText(b))
    ) || null;
  }

  /**
   * Find "See more" / "Show all" button on long study set pages.
   */
  function findShowMoreButton() {
    const buttons = Array.from(document.querySelectorAll('button, [role="button"]')).filter(isVisible);
    return buttons.find((b) =>
      /^(see more|show more|show all|hiển thị thêm|xem thêm|xem tất cả)/i.test(cleanDomText(b))
    ) || null;
  }

  /**
   * Detect Quizlet Learn "Press any key to continue" banner.
   */
  function hasPressAnyKeyPrompt() {
    const els = Array.from(document.querySelectorAll('main span, main div, main p')).filter(isVisible);
    return els.some((el) => /press any key to continue|nhấn phím bất kỳ để tiếp tục/i.test(cleanDomText(el)));
  }

  /**
   * Set value on a React-controlled input or textarea and trigger input/change events.
   */
  function setNativeValue(el, value) {
    const proto = el.tagName === 'TEXTAREA'
      ? window.HTMLTextAreaElement.prototype
      : window.HTMLInputElement.prototype;
    const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
    if (descriptor && descriptor.set) {
      descriptor.set.call(el, value);
    } else {
      el.value = value;
    }
    el.focus();
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  /**
   * Simulate a realistic click sequence for React event handlers.
   */
  function simulateClick(el) {
    if (!el) return;
    el.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true }));
    el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    el.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, cancelable: true }));
    el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true }));
    el.click();
  }

  global.QuizletSelectors = {
    HUD_ROOT_ID,
    isVisible,
    cleanDomText,
    detectMode,
    scrapeStudySetFromPage,
    fetchStudySetFromApi,
    findPromptElement,
    findMultipleChoice,
    findTrueFalseQuestion,
    findWrittenQuestion,
    findSelectMatchingQuestion,
    findMatchTiles,
    findLiveQuestion,
    findBlastQuestion,
    countQuestionsOnPage,
    findContinueButton,
    findShowMoreButton,
    hasPressAnyKeyPrompt,
    setNativeValue,
    simulateClick
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
