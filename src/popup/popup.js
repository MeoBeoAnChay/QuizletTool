(function () {
  'use strict';

  const Matcher = window.QuizletMatcher;

  const els = {
    tabMode: document.getElementById('tab-mode'),
    activeCount: document.getElementById('active-count'),
    setSelect: document.getElementById('set-select'),
    scanBtn: document.getElementById('scan-btn'),
    copyTsvBtn: document.getElementById('copy-tsv-btn'),
    deleteSetBtn: document.getElementById('delete-set-btn'),
    autoBtn: document.getElementById('auto-btn'),
    solveBtn: document.getElementById('solve-btn'),
    delayRange: document.getElementById('delay-range'),
    delayLabel: document.getElementById('delay-label'),
    searchInput: document.getElementById('search-input'),
    searchResults: document.getElementById('search-results'),
    sepSelect: document.getElementById('sep-select'),
    importText: document.getElementById('import-text'),
    importTitle: document.getElementById('import-title'),
    importBtn: document.getElementById('import-btn'),
    toast: document.getElementById('toast')
  };

  let state = {
    sets: {},
    activeSetId: null,
    autoEnabled: false,
    delayMs: 500
  };

  function showToast(msg, isError = false) {
    els.toast.style.color = isError ? '#fca5a5' : '#a7f3d0';
    els.toast.textContent = msg;
    setTimeout(() => {
      if (els.toast.textContent === msg) els.toast.textContent = '';
    }, 3000);
  }

  async function getActiveQuizletTab() {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    const tab = tabs[0];
    if (tab && tab.url && (tab.url.includes('quizlet.com') || tab.url.includes('quizlet.live'))) {
      return tab;
    }
    return null;
  }

  async function sendToActiveTab(message) {
    const tab = await getActiveQuizletTab();
    if (!tab) return null;
    try {
      return await chrome.tabs.sendMessage(tab.id, message);
    } catch (_) {
      return null;
    }
  }

  function renderSets() {
    els.setSelect.innerHTML = '';
    const entries = Object.entries(state.sets);

    if (entries.length === 0) {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = '-- Chưa có bộ thẻ nào --';
      els.setSelect.appendChild(opt);
      els.activeCount.textContent = '0 thẻ';
      return;
    }

    entries.sort((a, b) => (b[1].updatedAt || 0) - (a[1].updatedAt || 0));

    for (const [id, setObj] of entries) {
      const opt = document.createElement('option');
      opt.value = id;
      const count = Array.isArray(setObj.cards) ? setObj.cards.length : 0;
      opt.textContent = `${setObj.title || id} (${count} thẻ)`;
      if (id === state.activeSetId) opt.selected = true;
      els.setSelect.appendChild(opt);
    }

    if (!state.activeSetId || !state.sets[state.activeSetId]) {
      state.activeSetId = entries[0][0];
      els.setSelect.value = state.activeSetId;
    }

    const activeCards = state.sets[state.activeSetId]?.cards || [];
    els.activeCount.textContent = `${activeCards.length} thẻ`;
  }

  function renderControls() {
    if (state.autoEnabled) {
      els.autoBtn.textContent = '⏹ Kết thúc';
      els.autoBtn.classList.add('active');
    } else {
      els.autoBtn.textContent = '▶ Bắt đầu';
      els.autoBtn.classList.remove('active');
    }
    els.delayRange.value = String(state.delayMs);
    els.delayLabel.textContent = `${state.delayMs}ms`;
  }

  function renderSearchResults(query) {
    els.searchResults.innerHTML = '';
    const q = Matcher.normalizeText(query);
    if (!q) return;

    const cards = state.sets[state.activeSetId]?.cards || [];
    const matches = cards.filter((c) => {
      return (
        Matcher.normalizeText(c.term).includes(q) ||
        Matcher.normalizeText(c.definition).includes(q)
      );
    }).slice(0, 15);

    if (matches.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'result-item';
      empty.textContent = 'Không tìm thấy kết quả phù hợp.';
      els.searchResults.appendChild(empty);
      return;
    }

    for (const card of matches) {
      const item = document.createElement('div');
      item.className = 'result-item';
      const t = document.createElement('div');
      t.className = 'result-term';
      t.textContent = card.term;
      const d = document.createElement('div');
      d.className = 'result-def';
      d.textContent = card.definition;
      item.appendChild(t);
      item.appendChild(d);
      els.searchResults.appendChild(item);
    }
  }

  async function loadAll() {
    const data = await chrome.storage.local.get(['qqaSets', 'qqaActiveSetId', 'qqaSettings']);
    state.sets = data.qqaSets || {};
    state.activeSetId = data.qqaActiveSetId || null;
    if (data.qqaSettings) {
      state.autoEnabled = Boolean(data.qqaSettings.autoEnabled);
      state.delayMs = Number(data.qqaSettings.delayMs) || 500;
    }

    const tabStatus = await sendToActiveTab({ type: 'GET_STATUS' });
    if (tabStatus) {
      els.tabMode.textContent = String(tabStatus.mode || 'SET').toUpperCase();
      if (tabStatus.setId && state.sets[tabStatus.setId]) {
        state.activeSetId = tabStatus.setId;
      }
      state.autoEnabled = Boolean(tabStatus.autoEnabled);
      state.delayMs = Number(tabStatus.delayMs) || state.delayMs;
    } else {
      els.tabMode.textContent = 'OFFLINE';
    }

    renderSets();
    renderControls();
  }

  async function saveSettingsAndSync() {
    const existing = await chrome.storage.local.get(['qqaSettings']);
    await chrome.storage.local.set({
      qqaActiveSetId: state.activeSetId,
      qqaSettings: {
        ...(existing.qqaSettings || {}),
        autoEnabled: state.autoEnabled,
        delayMs: state.delayMs
      }
    });
    await sendToActiveTab({
      type: 'UPDATE_SETTINGS',
      autoEnabled: state.autoEnabled,
      delayMs: state.delayMs
    });
  }

  els.setSelect.addEventListener('change', async () => {
    state.activeSetId = els.setSelect.value || null;
    renderSets();
    renderSearchResults(els.searchInput.value);
    await saveSettingsAndSync();
  });

  els.scanBtn.addEventListener('click', async () => {
    const res = await sendToActiveTab({ type: 'SCAN_PAGE' });
    if (!res) {
      showToast('Hãy mở một tab quizlet.com rồi thử lại.', true);
      return;
    }
    if (res.count > 0) {
      const qInfo = res.questionCount > 0 ? ` | ${res.questionCount} câu hỏi` : '';
      showToast(`Đã quét ${res.count} thẻ${qInfo}!`);
      await loadAll();
    } else {
      showToast('Không thấy thẻ trên trang này. Hãy mở trang chính bộ thẻ.', true);
    }
  });

  els.copyTsvBtn.addEventListener('click', async () => {
    const cards = state.sets[state.activeSetId]?.cards || [];
    if (cards.length === 0) {
      showToast('Chưa có thẻ để copy.', true);
      return;
    }
    const tsv = cards.map((c) => `${c.term}\t${c.definition}`).join('\n');
    try {
      await navigator.clipboard.writeText(tsv);
      showToast(`Đã copy ${cards.length} thẻ (TSV)!`);
    } catch (_) {
      showToast('Không thể truy cập clipboard.', true);
    }
  });

  els.deleteSetBtn.addEventListener('click', async () => {
    if (!state.activeSetId || !state.sets[state.activeSetId]) return;
    delete state.sets[state.activeSetId];
    state.activeSetId = Object.keys(state.sets)[0] || null;
    await chrome.storage.local.set({
      qqaSets: state.sets,
      qqaActiveSetId: state.activeSetId
    });
    renderSets();
    await saveSettingsAndSync();
    showToast('Đã xóa bộ thẻ.');
  });

  els.autoBtn.addEventListener('click', async () => {
    state.autoEnabled = !state.autoEnabled;
    renderControls();
    await saveSettingsAndSync();
  });

  els.solveBtn.addEventListener('click', async () => {
    const res = await sendToActiveTab({ type: 'SOLVE_ONCE' });
    if (!res) showToast('Không kết nối được với tab Quizlet.', true);
  });

  els.delayRange.addEventListener('input', () => {
    state.delayMs = Number(els.delayRange.value) || 500;
    els.delayLabel.textContent = `${state.delayMs}ms`;
  });

  els.delayRange.addEventListener('change', async () => {
    await saveSettingsAndSync();
  });

  els.searchInput.addEventListener('input', () => {
    renderSearchResults(els.searchInput.value);
  });

  els.importBtn.addEventListener('click', async () => {
    const raw = els.importText.value;
    const sep = els.sepSelect.value === 'tab' ? '\t' : els.sepSelect.value;
    const cards = Matcher.parseImportedText(raw, sep, '\n');

    if (cards.length === 0) {
      showToast('Không đọc được thẻ nào. Kiểm tra lại dấu phân tách.', true);
      return;
    }

    const tab = await getActiveQuizletTab();
    const urlSetId = tab ? Matcher.extractSetIdFromUrl(tab.url) : null;
    const setId = urlSetId || `manual_${Date.now()}`;
    const title = els.importTitle.value.trim() || `Bộ thẻ nhập tay (${cards.length})`;

    state.sets[setId] = {
      title,
      cards,
      updatedAt: Date.now()
    };
    state.activeSetId = setId;

    await chrome.storage.local.set({
      qqaSets: state.sets,
      qqaActiveSetId: setId
    });

    els.importText.value = '';
    els.importTitle.value = '';
    renderSets();
    await saveSettingsAndSync();
    showToast(`Đã lưu ${cards.length} thẻ thành công!`);
  });

  loadAll();

  // Keep Popup button in sync with HUD auto-stop state while popup is open
  setInterval(async () => {
    const tabStatus = await sendToActiveTab({ type: 'GET_STATUS' });
    if (tabStatus && typeof tabStatus.autoEnabled === 'boolean' && tabStatus.autoEnabled !== state.autoEnabled) {
      state.autoEnabled = tabStatus.autoEnabled;
      renderControls();
    }
  }, 600);
})();
