(function () {
  'use strict';

  const Matcher = window.QuizletMatcher;
  const Sel = window.QuizletSelectors;
  if (!Matcher || !Sel) return;

  const state = {
    autoEnabled: false,
    highlightOnly: false,
    delayMs: 500,
    collapsed: false,
    cards: [],
    setId: null,
    mode: Sel.detectMode(),
    isBusy: false,
    lastSignature: '',
    lastSolvedAt: 0,
    lastUrl: window.location.href
  };

  let hudEls = null;
  let solvedElements = new WeakSet();

  function isContextValid() {
    return typeof chrome !== 'undefined' && Boolean(chrome.runtime && chrome.runtime.id);
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  async function loadStateFromStorage() {
    if (!isContextValid()) return;
    try {
      const data = await chrome.storage.local.get(['qqaSettings', 'qqaSets', 'qqaActiveSetId']);
      if (data.qqaSettings) {
        state.autoEnabled = Boolean(data.qqaSettings.autoEnabled);
        state.highlightOnly = Boolean(data.qqaSettings.highlightOnly);
        state.delayMs = Number(data.qqaSettings.delayMs) || 500;
        state.collapsed = Boolean(data.qqaSettings.collapsed);
      }

      const urlSetId = Matcher.extractSetIdFromUrl(window.location.href);
      const sets = data.qqaSets || {};
      const targetId = urlSetId || data.qqaActiveSetId || null;
      state.setId = targetId;

      if (targetId && sets[targetId] && Array.isArray(sets[targetId].cards)) {
        state.cards = sets[targetId].cards;
      } else if (data.qqaActiveSetId && sets[data.qqaActiveSetId]) {
        state.setId = data.qqaActiveSetId;
        state.cards = sets[data.qqaActiveSetId].cards || [];
      } else {
        state.cards = [];
      }
    } catch (_) {
      // Ignore invalidated extension context after reload
    }
  }

  async function saveSettings() {
    if (!isContextValid()) return;
    try {
      await chrome.storage.local.set({
        qqaSettings: {
          autoEnabled: state.autoEnabled,
          highlightOnly: state.highlightOnly,
          delayMs: state.delayMs,
          collapsed: state.collapsed
        }
      });
    } catch (_) {
      // Ignore invalidated extension context after reload
    }
  }

  async function saveCardsForSet(setId, cards, title) {
    if (!isContextValid()) return;
    if (!setId || !Array.isArray(cards) || cards.length === 0) return;
    try {
      const data = await chrome.storage.local.get(['qqaSets']);
      const sets = data.qqaSets || {};
      sets[setId] = {
        title: title || document.title.replace(/\s*\|\s*Quizlet.*$/i, '').trim() || `Set ${setId}`,
        cards,
        updatedAt: Date.now()
      };
      await chrome.storage.local.set({
        qqaSets: sets,
        qqaActiveSetId: setId
      });
      state.setId = setId;
      state.cards = cards;
    } catch (_) {
      // Ignore invalidated extension context after reload
    }
  }

  function setStatus(message) {
    if (hudEls && hudEls.status) {
      hudEls.status.textContent = message;
    }
  }

  function updateHud() {
    if (!hudEls) return;
    hudEls.modeBadge.textContent = state.mode.toUpperCase();
    hudEls.cardCount.textContent = String(state.cards.length);
    hudEls.delayValue.textContent = `${state.delayMs}ms`;
    hudEls.delayInput.value = String(state.delayMs);
    if (hudEls.highlightOnlyInput) {
      hudEls.highlightOnlyInput.checked = state.highlightOnly;
    }

    if (state.autoEnabled) {
      hudEls.toggleBtn.textContent = '⏹ Kết thúc';
      hudEls.toggleBtn.classList.remove('qqa-btn-primary', 'qqa-active');
      hudEls.toggleBtn.classList.add('qqa-btn-stop');
      hudEls.toggleBtn.disabled = false;
    } else {
      hudEls.toggleBtn.textContent = '2. ▶ Bắt đầu';
      hudEls.toggleBtn.classList.remove('qqa-btn-stop', 'qqa-active');
      hudEls.toggleBtn.classList.add('qqa-btn-primary');
      hudEls.toggleBtn.disabled = state.cards.length === 0;
    }

    hudEls.card.classList.toggle('qqa-collapsed', state.collapsed);
  }

  function createHud() {
    if (document.getElementById(Sel.HUD_ROOT_ID)) return;

    const root = document.createElement('div');
    root.id = Sel.HUD_ROOT_ID;

    const logoUrl = isContextValid() ? chrome.runtime.getURL('icons/icon48.png') : '';

    root.innerHTML = `
      <div class="qqa-card">
        <div class="qqa-header" title="Nhấn để thu gọn / mở rộng">
          <div class="qqa-brand">
            ${logoUrl ? `<img class="qqa-logo" src="${logoUrl}" alt="Mèo Béo" />` : ''}
            <div class="qqa-brand-text">
              <span class="qqa-title">Mèo Béo giúp Quizlet</span>
              <span class="qqa-subtitle">Mạnh đẹp trai bố đời quá!!!</span>
            </div>
          </div>
          <span class="qqa-badge" id="qqa-mode-badge">SET</span>
        </div>
        <div class="qqa-body">
          <div class="qqa-row">
            <span class="qqa-meta">Thẻ đã nạp: <strong id="qqa-card-count">0</strong></span>
            <span class="qqa-meta">Alt+Q: Auto | Alt+A: 1 câu</span>
          </div>
          <div class="qqa-btn-group">
            <button class="qqa-btn qqa-btn-secondary" id="qqa-scan-btn">1. Quét thẻ & câu hỏi</button>
            <button class="qqa-btn qqa-btn-primary" id="qqa-toggle-btn">2. ▶ Bắt đầu</button>
          </div>
          <div class="qqa-btn-group">
            <button class="qqa-btn qqa-btn-secondary" id="qqa-solve-btn">Trả lời 1 câu</button>
            <button class="qqa-btn qqa-btn-secondary" id="qqa-clear-hl-btn">Xóa highlight</button>
          </div>
          <div class="qqa-slider-wrap">
            <span>Tốc độ:</span>
            <input type="range" id="qqa-delay-input" min="150" max="2000" step="50" value="500" />
            <span id="qqa-delay-value">500ms</span>
          </div>
          <label class="qqa-row" style="cursor:pointer;">
            <span class="qqa-meta">Chỉ gợi ý (không tự click)</span>
            <input type="checkbox" id="qqa-highlight-only" />
          </label>
          <div class="qqa-status" id="qqa-status">Sẵn sàng. Hãy mở bộ thẻ để quét hoặc bật Auto.</div>
        </div>
      </div>
    `;

    document.body.appendChild(root);

    hudEls = {
      root,
      card: root.querySelector('.qqa-card'),
      header: root.querySelector('.qqa-header'),
      modeBadge: root.querySelector('#qqa-mode-badge'),
      cardCount: root.querySelector('#qqa-card-count'),
      toggleBtn: root.querySelector('#qqa-toggle-btn'),
      solveBtn: root.querySelector('#qqa-solve-btn'),
      scanBtn: root.querySelector('#qqa-scan-btn'),
      clearHlBtn: root.querySelector('#qqa-clear-hl-btn'),
      delayInput: root.querySelector('#qqa-delay-input'),
      delayValue: root.querySelector('#qqa-delay-value'),
      highlightOnlyInput: root.querySelector('#qqa-highlight-only'),
      status: root.querySelector('#qqa-status')
    };

    hudEls.header.addEventListener('click', () => {
      state.collapsed = !state.collapsed;
      updateHud();
      saveSettings();
    });

    hudEls.toggleBtn.addEventListener('click', () => {
      if (state.autoEnabled) {
        stopAutoRun('Đã dừng theo yêu cầu.');
      } else {
        startAutoRun();
      }
    });

    hudEls.solveBtn.addEventListener('click', () => {
      solveCurrentStep(true);
    });

    hudEls.scanBtn.addEventListener('click', () => {
      scanAndSaveCurrentPage(true);
    });

    hudEls.clearHlBtn.addEventListener('click', () => {
      clearHighlights();
      solvedElements = new WeakSet();
      state.lastSignature = '';
    });

    hudEls.delayInput.addEventListener('input', (e) => {
      state.delayMs = Number(e.target.value) || 500;
      hudEls.delayValue.textContent = `${state.delayMs}ms`;
    });

    hudEls.delayInput.addEventListener('change', () => {
      saveSettings();
    });

    hudEls.highlightOnlyInput.addEventListener('change', (e) => {
      state.highlightOnly = Boolean(e.target.checked);
      saveSettings();
      setStatus(state.highlightOnly ? 'Chế độ Chỉ gợi ý: chỉ tô viền xanh, không tự click.' : 'Đã bật tự động click/điền.');
    });

    updateHud();
  }

  async function scanAndSaveCurrentPage(manual = false) {
    const mergedMap = new Map();
    const isGameMode = state.mode === 'live' || state.mode === 'blast' || state.mode === 'match';

    function collectScraped() {
      if (isGameMode) return;
      const batch = Sel.scrapeStudySetFromPage();
      for (const c of batch) {
        const key = `${Matcher.normalizeText(c.term)}|||${Matcher.normalizeText(c.definition)}`;
        if (!mergedMap.has(key)) mergedMap.set(key, c);
      }
    }

    collectScraped();

    if (manual && state.mode === 'set') {
      const prevY = window.scrollY;
      setStatus('Đang cuộn từng đoạn để quét toàn bộ thẻ...');
      const step = Math.max(450, Math.floor(window.innerHeight * 0.75));
      let y = 0;
      let maxSteps = 60;

      while (maxSteps-- > 0) {
        window.scrollTo(0, y);
        await sleep(280);

        const showMoreBtn = Sel.findShowMoreButton();
        if (showMoreBtn) {
          Sel.simulateClick(showMoreBtn);
          await sleep(550);
        }

        collectScraped();
        setStatus(`Đang quét... (${mergedMap.size} thẻ)`);

        const totalHeight = Math.max(document.body.scrollHeight, document.documentElement.scrollHeight);
        if (y + window.innerHeight >= totalHeight - 20) {
          break;
        }
        y += step;
      }
      window.scrollTo(0, prevY);
    } else if (manual && !isGameMode) {
      const showMoreBtn = Sel.findShowMoreButton();
      if (showMoreBtn) {
        Sel.simulateClick(showMoreBtn);
        await sleep(500);
        collectScraped();
      }
    }

    // Try API fetch to get ALL cards (bypass lazy-loading)
    const directUrlSetId = Matcher.extractSetIdFromUrl(window.location.href);
    const urlSetId = directUrlSetId || (!isGameMode ? (state.setId || 'custom_default') : null);
    if (urlSetId && urlSetId !== 'custom_default') {
      try {
        setStatus(`Đang tải thẻ từ API (Set ${urlSetId})...`);
        const apiCards = await Sel.fetchStudySetFromApi(urlSetId);
        if (apiCards.length > 0) {
          for (const c of apiCards) {
            const key = `${Matcher.normalizeText(c.term)}|||${Matcher.normalizeText(c.definition)}`;
            if (!mergedMap.has(key)) mergedMap.set(key, c);
          }
          setStatus(`API trả về ${apiCards.length} thẻ, tổng cộng: ${mergedMap.size} thẻ.`);
        }
      } catch (e) {
        console.warn('[QQA] API fetch failed:', e);
      }
    }

    const scraped = Array.from(mergedMap.values());

    if (scraped.length > 0 && urlSetId) {
      await saveCardsForSet(urlSetId, scraped);
    }

    const questionCount = Sel.countQuestionsOnPage();
    updateHud();

    if (scraped.length > 0 || (manual && state.cards.length > 0)) {
      if (questionCount > 0) {
        setStatus(`Đã quét: ${state.cards.length} thẻ | ${questionCount} câu hỏi. Nhấn "2. ▶ Bắt đầu"!`);
      } else {
        setStatus(`Đã lưu ${state.cards.length} thẻ. Chuyển sang Learn/Test/Match rồi nhấn Bắt đầu.`);
      }
      return state.cards.length;
    } else if (manual) {
      setStatus('Không tìm thấy thẻ. Hãy mở trang chính bộ thẻ hoặc dán dữ liệu trong Popup.');
    }
    return 0;
  }

  function clearHighlights() {
    document.querySelectorAll('.qqa-highlight-answer').forEach((el) => {
      el.classList.remove('qqa-highlight-answer');
    });
  }

  async function solveMatchMode(allowEarlyStop = false) {
    const tiles = Sel.findMatchTiles();
    if (tiles.length < 2) return false;

    const pairs = Matcher.findMatchPairs(
      tiles.map((t) => ({ id: t.id, text: t.text })),
      state.cards,
      0.62
    );

    if (pairs.length === 0) {
      setStatus('Match: Không tìm thấy cặp khớp trong bộ thẻ.');
      return false;
    }

    setStatus(`Match: Tìm thấy ${pairs.length} cặp, đang ghép...`);
    for (const pair of pairs) {
      if (allowEarlyStop && !state.autoEnabled) break;
      const tileA = tiles[pair.tileA.id]?.element;
      const tileB = tiles[pair.tileB.id]?.element;
      if (tileA && tileB && Sel.isVisible(tileA) && Sel.isVisible(tileB)) {
        tileA.classList.add('qqa-highlight-answer');
        tileB.classList.add('qqa-highlight-answer');
        if (!state.highlightOnly) {
          Sel.simulateClick(tileA);
          await sleep(Math.max(100, Math.floor(state.delayMs * 0.45)));
          if (allowEarlyStop && !state.autoEnabled) break;
          Sel.simulateClick(tileB);
          await sleep(Math.max(150, Math.floor(state.delayMs * 0.6)));
        }
      }
    }
    return true;
  }

  async function solveLiveMode(force = false) {
    const liveQ = Sel.findLiveQuestion(document);
    if (!liveQ) {
      if (!force) setStatus('Live: Đang chờ câu hỏi tiếp theo...');
      return force ? false : 'waiting';
    }

    const sig = `LIVE:${liveQ.promptText}|||${liveQ.options.map((o) => o.text).join('|')}`;
    if (!force && sig === state.lastSignature && Date.now() - state.lastSolvedAt < 2000) {
      return 'waiting';
    }

    const picked = Matcher.pickBestOption(
      liveQ.promptText,
      liveQ.options.map((o) => o.text),
      state.cards,
      0.55
    );

    if (picked) {
      clearHighlights();
      const targetEl = liveQ.options[picked.index].element;
      targetEl.classList.add('qqa-highlight-answer');
      setStatus(`Live: "${picked.option}" (${Math.round(picked.score * 100)}%)`);
      state.lastSignature = sig;
      state.lastSolvedAt = Date.now();
      if (!state.highlightOnly) {
        await sleep(Math.min(state.delayMs, 200));
        Sel.simulateClick(targetEl);
      }
      return true;
    }

    // In Quizlet Live Team mode, the correct option may be on a teammate's screen.
    // Never click a random/wrong option because that resets the team streak!
    state.lastSignature = sig;
    state.lastSolvedAt = Date.now();
    setStatus('Live: Đáp án nằm ở màn hình đồng đội (không click).');
    return force ? false : 'waiting';
  }

  async function solveBlastMode(force = false) {
    const blastQ = Sel.findBlastQuestion(document, solvedElements);
    if (!blastQ) {
      return force ? false : 'waiting';
    }

    const picked = Matcher.pickBestOption(
      blastQ.promptText,
      blastQ.targets.map((t) => t.text),
      state.cards,
      0.55
    );

    if (picked) {
      const targetEl = blastQ.targets[picked.index].element;
      clearHighlights();
      targetEl.classList.add('qqa-highlight-answer');
      solvedElements.add(targetEl);
      setStatus(`Blast: Bắn "${picked.option}" (${Math.round(picked.score * 100)}%)`);
      if (!state.highlightOnly) {
        Sel.simulateClick(targetEl);
      }
      return true;
    }

    return force ? false : 'waiting';
  }

  async function solveCurrentStep(force = false) {
    if (state.isBusy) return false;
    if (state.cards.length === 0) {
      if (force) setStatus('Chưa có dữ liệu thẻ! Hãy quét bộ thẻ hoặc nhập trong Popup.');
      return false;
    }

    state.isBusy = true;
    try {
      state.mode = Sel.detectMode();

      if (state.mode === 'match') {
        return await solveMatchMode(!force);
      }

      if (state.mode === 'live') {
        return await solveLiveMode(force);
      }

      if (state.mode === 'blast') {
        return await solveBlastMode(force);
      }

      // 1. Check True / False (Test mode)
      const tf = Sel.findTrueFalseQuestion(document, solvedElements);
      if (tf) {
        const sig = `TF:${tf.textA}|||${tf.textB}`;
        if (!force && sig === state.lastSignature && Date.now() - state.lastSolvedAt < 2500) {
          return 'waiting';
        }
        const check = Matcher.checkTrueFalsePair(tf.textA, tf.textB, state.cards);
        if (check.confident) {
          if (state.mode !== 'test') clearHighlights();
          const btn = check.matched ? tf.trueBtn : tf.falseBtn;
          btn.classList.add('qqa-highlight-answer');
          setStatus(`Đúng/Sai: ${check.matched ? 'TRUE (Đúng)' : 'FALSE (Sai)'}`);
          state.lastSignature = sig;
          state.lastSolvedAt = Date.now();
          if (tf.container) solvedElements.add(tf.container);
          if (state.mode === 'test') btn.scrollIntoView({ behavior: 'smooth', block: 'center' });
          if (!state.highlightOnly) {
            await sleep(Math.min(state.delayMs, 350));
            Sel.simulateClick(btn);
          }
          return true;
        }
      }

      // 2. Check Multiple Choice (Learn / Test)
      const mcq = Sel.findMultipleChoice(document, solvedElements);
      if (mcq) {
        const sig = `MCQ:${mcq.promptText}|||${mcq.options.map((o) => o.text).join('|')}`;
        if (!force && sig === state.lastSignature && Date.now() - state.lastSolvedAt < 2500) {
          return 'waiting';
        }
        const picked = Matcher.pickBestOption(
          mcq.promptText,
          mcq.options.map((o) => o.text),
          state.cards
        );
        if (picked) {
          if (state.mode !== 'test') clearHighlights();
          const targetEl = mcq.options[picked.index].element;
          targetEl.classList.add('qqa-highlight-answer');
          setStatus(`Trắc nghiệm: "${picked.option}" (${Math.round(picked.score * 100)}%)`);
          state.lastSignature = sig;
          state.lastSolvedAt = Date.now();
          if (mcq.container) solvedElements.add(mcq.container);
          if (state.mode === 'test') targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
          if (!state.highlightOnly) {
            await sleep(Math.min(state.delayMs, 350));
            Sel.simulateClick(targetEl);
          }
          return true;
        } else {
          if (mcq.container) solvedElements.add(mcq.container);
          setStatus(`Không tìm thấy đáp án cho: "${mcq.promptText.slice(0, 45)}..."`);
          return true;
        }
      }

      // 3. Check Written / Type Answer (Learn / Test / Write / Spell)
      const written = Sel.findWrittenQuestion(document, solvedElements);
      if (written) {
        const sig = `WRITTEN:${written.promptText}`;
        if (!force && sig === state.lastSignature && Date.now() - state.lastSolvedAt < 2500) {
          return 'waiting';
        }
        const cands = Matcher.findCandidates(written.promptText, state.cards, 0.55);
        if (cands.length > 0) {
          const answer = cands[0].answer;
          setStatus(`Điền đáp án: "${answer}"`);
          state.lastSignature = sig;
          state.lastSolvedAt = Date.now();
          if (written.container) solvedElements.add(written.container);
          if (state.mode === 'test') written.inputEl.scrollIntoView({ behavior: 'smooth', block: 'center' });

          if (!state.highlightOnly) {
            Sel.setNativeValue(written.inputEl, answer);
            await sleep(Math.min(state.delayMs, 350));

            if (written.submitBtn && state.mode !== 'test') {
              Sel.simulateClick(written.submitBtn);
            } else if (state.mode !== 'test') {
              written.inputEl.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true }));
              written.inputEl.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true }));
            }
          }
          return true;
        } else {
          if (written.container) solvedElements.add(written.container);
          setStatus(`Không tìm thấy từ khớp: "${written.promptText.slice(0, 45)}..."`);
          return true;
        }
      }

      // 3b. Check Select-dropdown Matching (Test mode)
      const selectMatch = Sel.findSelectMatchingQuestion(document, solvedElements);
      if (selectMatch) {
        const picked = Matcher.pickBestOption(
          selectMatch.promptText,
          selectMatch.options.map((o) => o.text),
          state.cards
        );
        if (picked) {
          const chosen = selectMatch.options[picked.index];
          selectMatch.selectEl.classList.add('qqa-highlight-answer');
          setStatus(`Chọn ghép nối: "${chosen.text}"`);
          if (selectMatch.container) solvedElements.add(selectMatch.container);
          if (state.mode === 'test') selectMatch.selectEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
          if (!state.highlightOnly) {
            selectMatch.selectEl.value = chosen.value;
            selectMatch.selectEl.dispatchEvent(new Event('change', { bubbles: true }));
          }
          return true;
        } else {
          if (selectMatch.container) solvedElements.add(selectMatch.container);
          return true;
        }
      }

      // 4. Check Continue / Next button (Learn feedback screen)
      const contBtn = Sel.findContinueButton();
      if (contBtn && state.autoEnabled) {
        setStatus('Chuyển câu tiếp theo...');
        await sleep(Math.min(state.delayMs, 350));
        Sel.simulateClick(contBtn);
        return true;
      }

      if (state.autoEnabled && Sel.hasPressAnyKeyPrompt()) {
        setStatus('Nhấn tiếp tục...');
        document.body.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space', keyCode: 32, bubbles: true }));
        document.body.dispatchEvent(new KeyboardEvent('keyup', { key: ' ', code: 'Space', keyCode: 32, bubbles: true }));
        return true;
      }
      return false;
    } finally {
      state.isBusy = false;
    }
  }

  let autoLoopRunning = false;

  function stopAutoRun(reason = 'Đã dừng.') {
    state.autoEnabled = false;
    updateHud();
    saveSettings();
    setStatus(reason);
  }

  async function startAutoRun() {
    if (state.cards.length === 0) {
      setStatus('Chưa có thẻ! Hãy bấm "1. Quét thẻ & câu hỏi" trước.');
      return;
    }
    state.mode = Sel.detectMode();
    if (state.mode === 'set' || state.mode === 'flashcards') {
      setStatus('Hãy vào chế độ Learn, Test, Match, Live hoặc Blast rồi bấm Bắt đầu.');
      return;
    }

    state.autoEnabled = true;
    updateHud();
    saveSettings();
    setStatus('Đang tự động trả lời...');

    if (autoLoopRunning) return;
    autoLoopRunning = true;
    let emptyTicks = 0;
    const isContinuousGame = state.mode === 'live' || state.mode === 'blast';
    const maxEmptyTicks = isContinuousGame
      ? Infinity
      : state.mode === 'match'
        ? 10
        : state.mode === 'test'
          ? 2
          : 5;

    try {
      while (state.autoEnabled) {
        const solved = await solveCurrentStep(false);
        if (!state.autoEnabled) break;

        if (solved === 'waiting') {
          await sleep(state.mode === 'blast' ? 150 : 300);
        } else if (solved) {
          emptyTicks = 0;
          const waitMs = state.mode === 'blast'
            ? Math.max(120, Math.min(state.delayMs, 350))
            : Math.max(150, state.delayMs);
          await sleep(waitMs);
        } else {
          emptyTicks++;
          if (emptyTicks >= maxEmptyTicks) {
            stopAutoRun('✅ Đã hoàn thành tất cả câu hỏi! Tự động dừng.');
            break;
          }
          await sleep(400);
        }
      }
    } finally {
      autoLoopRunning = false;
    }
  }

  function registerHotkeys() {
    window.addEventListener('keydown', (e) => {
      if (!e.altKey) return;
      const key = e.key.toLowerCase();
      if (key === 'q') {
        e.preventDefault();
        if (state.autoEnabled) {
          stopAutoRun('Đã dừng (Alt+Q).');
        } else {
          startAutoRun();
        }
      } else if (key === 'a') {
        e.preventDefault();
        solveCurrentStep(true);
      } else if (key === 's') {
        e.preventDefault();
        scanAndSaveCurrentPage(true);
      }
    });
  }

  function registerMessageListener() {
    chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
      if (!msg || !msg.type) return;

      if (msg.type === 'GET_STATUS') {
        sendResponse({
          mode: state.mode,
          setId: state.setId,
          cardCount: state.cards.length,
          autoEnabled: state.autoEnabled,
          delayMs: state.delayMs
        });
        return;
      }

      if (msg.type === 'SCAN_PAGE') {
        scanAndSaveCurrentPage(true)
          .then((count) => {
            sendResponse({ count, questionCount: Sel.countQuestionsOnPage(), setId: state.setId });
          })
          .catch(() => sendResponse({ count: 0, questionCount: 0, setId: state.setId }));
        return true;
      }

      if (msg.type === 'SOLVE_ONCE') {
        solveCurrentStep(true)
          .then(() => sendResponse({ ok: true }))
          .catch(() => sendResponse({ ok: false }));
        return true;
      }

      if (msg.type === 'UPDATE_SETTINGS') {
        loadStateFromStorage()
          .then(() => {
            if (typeof msg.delayMs === 'number') state.delayMs = msg.delayMs;
            if (typeof msg.autoEnabled === 'boolean') {
              if (msg.autoEnabled) {
                startAutoRun();
              } else {
                stopAutoRun('Đã dừng từ Popup.');
              }
            } else {
              updateHud();
            }
            sendResponse({ ok: true });
          })
          .catch(() => sendResponse({ ok: false }));
        return true;
      }
    });
  }

  async function init() {
    await loadStateFromStorage();
    // Always start paused on fresh page load so user follows Step 1 -> Step 2
    state.autoEnabled = false;
    createHud();
    registerHotkeys();
    registerMessageListener();

    if (state.mode === 'set') {
      const count = await scanAndSaveCurrentPage(false);
      if (count === 0) {
        setTimeout(() => scanAndSaveCurrentPage(false), 1500);
      }
    }

    // Handle SPA route changes
    const routeTimer = setInterval(async () => {
      if (!isContextValid()) {
        clearInterval(routeTimer);
        state.autoEnabled = false;
        return;
      }
      if (window.location.href !== state.lastUrl) {
        state.lastUrl = window.location.href;
        state.mode = Sel.detectMode();
        state.lastSignature = '';
        solvedElements = new WeakSet();
        if (state.autoEnabled) {
          stopAutoRun('Đã chuyển trang, tạm dừng.');
        }
        await loadStateFromStorage();
        updateHud();
        if (state.mode === 'set') {
          setTimeout(() => scanAndSaveCurrentPage(false), 800);
        }
      }
    }, 600);
  }

  init();
})();
