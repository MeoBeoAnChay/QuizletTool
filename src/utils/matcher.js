(function (global) {
  'use strict';

  /**
   * Normalize text for reliable comparison across DOM whitespace and casing.
   * @param {string} text
   * @returns {string}
   */
  function normalizeText(text) {
    if (text == null) return '';
    return String(text)
      .normalize('NFC')
      .replace(/[\u00a0\u200b\ufeff]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();
  }

  /**
   * Strip punctuation while preserving Unicode letters, numbers, and spaces.
   * @param {string} text
   * @returns {string}
   */
  function stripPunctuation(text) {
    return normalizeText(text)
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  /**
   * Compute Levenshtein edit distance between two strings.
   * Uses a two-row DP array to keep memory O(min(m, n)).
   * @param {string} a
   * @param {string} b
   * @returns {number}
   */
  function levenshtein(a, b) {
    if (a === b) return 0;
    if (!a.length) return b.length;
    if (!b.length) return a.length;

    if (a.length > b.length) {
      const tmp = a;
      a = b;
      b = tmp;
    }

    const m = a.length;
    const n = b.length;
    let prev = new Array(m + 1);
    let curr = new Array(m + 1);

    for (let i = 0; i <= m; i++) prev[i] = i;

    for (let j = 1; j <= n; j++) {
      curr[0] = j;
      const bj = b.charCodeAt(j - 1);
      for (let i = 1; i <= m; i++) {
        const cost = a.charCodeAt(i - 1) === bj ? 0 : 1;
        const del = prev[i] + 1;
        const ins = curr[i - 1] + 1;
        const sub = prev[i - 1] + cost;
        curr[i] = Math.min(del, ins, sub);
      }
      const swap = prev;
      prev = curr;
      curr = swap;
    }

    return prev[m];
  }

  /**
   * Compute similarity score in [0, 1] between two strings.
   * @param {string} rawA
   * @param {string} rawB
   * @returns {number}
   */
  function similarityScore(rawA, rawB) {
    const a = normalizeText(rawA);
    const b = normalizeText(rawB);
    if (!a || !b) return 0;
    if (a === b) return 1.0;

    const cleanA = stripPunctuation(a);
    const cleanB = stripPunctuation(b);
    if (cleanA && cleanA === cleanB) return 0.98;

    const targetA = cleanA || a;
    const targetB = cleanB || b;
    const maxLen = Math.max(targetA.length, targetB.length);
    const minLen = Math.min(targetA.length, targetB.length);

    // Substring containment (useful when Quizlet truncates long definitions or has multi-line Japanese/Vietnamese notes)
    const minSubLen = /[\u3040-\u30ff\u4e00-\u9faf]/.test(targetA + targetB) ? 2 : 4;
    if (minLen >= minSubLen && (targetA.includes(targetB) || targetB.includes(targetA))) {
      const ratio = minLen / maxLen;
      return Math.max(0.72, 0.72 + 0.25 * ratio);
    }

    // Token overlap (Dice coefficient on words)
    const tokensA = new Set(targetA.split(' ').filter(Boolean));
    const tokensB = new Set(targetB.split(' ').filter(Boolean));
    let intersection = 0;
    for (const t of tokensA) {
      if (tokensB.has(t)) intersection++;
    }
    const tokenDice = (tokensA.size + tokensB.size) > 0
      ? (2 * intersection) / (tokensA.size + tokensB.size)
      : 0;

    // Character-level Levenshtein similarity (skip full DP for very long strings)
    let editSim = 0;
    if (maxLen <= 250) {
      const dist = levenshtein(targetA, targetB);
      editSim = 1 - dist / maxLen;
    }

    return Math.max(tokenDice * 0.92, editSim);
  }

  /**
   * Find candidate answers from study-set cards for a given question text.
   * Searches both Term -> Definition and Definition -> Term.
   * @param {string} query
   * @param {Array<{term: string, definition: string}>} cards
   * @param {number} [minScore=0.55]
   * @returns {Array<{answer: string, matchedSide: 'term'|'definition', card: {term: string, definition: string}, score: number}>}
   */
  function findCandidates(query, cards, minScore = 0.55) {
    if (!query || !Array.isArray(cards) || cards.length === 0) return [];

    const results = [];
    for (const card of cards) {
      if (!card || (!card.term && !card.definition)) continue;

      const termScore = similarityScore(query, card.term);
      if (termScore >= minScore && card.definition) {
        results.push({
          answer: card.definition,
          matchedSide: 'term',
          card,
          score: termScore
        });
      }

      const defScore = similarityScore(query, card.definition);
      if (defScore >= minScore && card.term) {
        results.push({
          answer: card.term,
          matchedSide: 'definition',
          card,
          score: defScore
        });
      }
    }

    results.sort((a, b) => b.score - a.score);

    // Deduplicate identical normalized answers, keeping highest score
    const seen = new Set();
    const deduped = [];
    for (const item of results) {
      const key = `${item.matchedSide}:${normalizeText(item.answer)}`;
      if (!seen.has(key)) {
        seen.add(key);
        deduped.push(item);
      }
    }
    return deduped;
  }

  /**
   * Pick the best matching option index for a Multiple Choice question.
   * @param {string} query
   * @param {string[]} options
   * @param {Array<{term: string, definition: string}>} cards
   * @param {number} [minScore=0.55]
   * @returns {{index: number, option: string, score: number, answer: string}|null}
   */
  function pickBestOption(query, options, cards, minScore = 0.55) {
    if (!query || !Array.isArray(options) || options.length === 0 || !Array.isArray(cards)) {
      return null;
    }

    const candidates = findCandidates(query, cards, 0.45);
    let best = null;

    for (let i = 0; i < options.length; i++) {
      const optText = options[i];
      if (!optText) continue;

      for (const cand of candidates) {
        const optScore = similarityScore(optText, cand.answer);
        const combined = cand.score * 0.5 + optScore * 0.5;
        if (optScore >= minScore && combined >= minScore) {
          if (!best || combined > best.score) {
            best = {
              index: i,
              option: optText,
              score: combined,
              answer: cand.answer
            };
          }
        }
      }
    }

    // Fallback: if query was partially cut off, check option -> card -> query
    if (!best) {
      for (let i = 0; i < options.length; i++) {
        const optCands = findCandidates(options[i], cards, 0.75);
        for (const cand of optCands) {
          const qScore = similarityScore(query, cand.answer);
          const combined = cand.score * 0.5 + qScore * 0.5;
          if (qScore >= minScore && combined >= minScore) {
            if (!best || combined > best.score) {
              best = {
                index: i,
                option: options[i],
                score: combined,
                answer: options[i]
              };
            }
          }
        }
      }
    }

    return best;
  }

  /**
   * Evaluate whether two texts form a matching Term <-> Definition pair (for True/False mode).
   * @param {string} textA
   * @param {string} textB
   * @param {Array<{term: string, definition: string}>} cards
   * @param {number} [threshold=0.72]
   * @returns {{matched: boolean, confident: boolean, score: number}}
   */
  function checkTrueFalsePair(textA, textB, cards, threshold = 0.72) {
    if (!textA || !textB || !Array.isArray(cards) || cards.length === 0) {
      return { matched: false, confident: false, score: 0 };
    }

    let bestPairScore = 0;
    let bestSideMatch = 0;

    for (const card of cards) {
      const s1 = Math.min(similarityScore(textA, card.term), similarityScore(textB, card.definition));
      const s2 = Math.min(similarityScore(textA, card.definition), similarityScore(textB, card.term));
      bestPairScore = Math.max(bestPairScore, s1, s2);

      const singleSide = Math.max(
        similarityScore(textA, card.term),
        similarityScore(textA, card.definition),
        similarityScore(textB, card.term),
        similarityScore(textB, card.definition)
      );
      bestSideMatch = Math.max(bestSideMatch, singleSide);
    }

    if (bestPairScore >= threshold) {
      return { matched: true, confident: true, score: bestPairScore };
    }

    if (bestSideMatch >= threshold) {
      return { matched: false, confident: true, score: bestPairScore };
    }

    return { matched: false, confident: false, score: bestPairScore };
  }

  /**
   * Find Term <-> Definition pairs among visible tiles in Match mode.
   * @param {Array<{id: any, text: string}>} tiles
   * @param {Array<{term: string, definition: string}>} cards
   * @param {number} [minScore=0.65]
   * @returns {Array<{tileA: {id: any, text: string}, tileB: {id: any, text: string}, score: number}>}
   */
  function findMatchPairs(tiles, cards, minScore = 0.65) {
    if (!Array.isArray(tiles) || tiles.length < 2 || !Array.isArray(cards) || cards.length === 0) {
      return [];
    }

    const possiblePairs = [];
    for (let i = 0; i < tiles.length; i++) {
      for (let j = i + 1; j < tiles.length; j++) {
        const a = tiles[i];
        const b = tiles[j];
        if (!a.text || !b.text) continue;

        let bestScore = 0;
        for (const card of cards) {
          const s1 = Math.min(similarityScore(a.text, card.term), similarityScore(b.text, card.definition));
          const s2 = Math.min(similarityScore(a.text, card.definition), similarityScore(b.text, card.term));
          const pairScore = Math.max(s1, s2);
          if (pairScore > bestScore) bestScore = pairScore;
        }

        if (bestScore >= minScore) {
          possiblePairs.push({ tileA: a, tileB: b, score: bestScore });
        }
      }
    }

    possiblePairs.sort((p1, p2) => p2.score - p1.score);

    const used = new Set();
    const chosen = [];
    for (const pair of possiblePairs) {
      if (used.has(pair.tileA.id) || used.has(pair.tileB.id)) continue;
      used.add(pair.tileA.id);
      used.add(pair.tileB.id);
      chosen.push(pair);
    }

    return chosen;
  }

  /**
   * Parse imported study-set text (e.g., from Quizlet Export).
   * @param {string} rawText
   * @param {string} [termSep='\t']
   * @param {string} [cardSep='\n']
   * @returns {Array<{term: string, definition: string}>}
   */
  function parseImportedText(rawText, termSep = '\t', cardSep = '\n') {
    if (!rawText || typeof rawText !== 'string') return [];

    const normalized = rawText.replace(/\r\n/g, '\n');
    const blocks = normalized.split(cardSep);
    const cards = [];
    const seen = new Set();

    for (const block of blocks) {
      const trimmed = block.trim();
      if (!trimmed) continue;

      const idx = trimmed.indexOf(termSep);
      if (idx === -1) continue;

      const term = trimmed.slice(0, idx).trim();
      const definition = trimmed.slice(idx + termSep.length).trim();
      if (!term || !definition) continue;

      const key = `${normalizeText(term)}|||${normalizeText(definition)}`;
      if (!seen.has(key)) {
        seen.add(key);
        cards.push({ term, definition });
      }
    }

    return cards;
  }

  /**
   * Extract Quizlet study set ID from a quizlet.com URL.
   * @param {string} url
   * @returns {string|null}
   */
  function extractSetIdFromUrl(url) {
    if (!url) return null;
    const match = String(url).match(/quizlet\.com\/(?:[a-z]{2}\/)?(\d{5,})(?:\/|$|\?)/i);
    return match ? match[1] : null;
  }

  const api = {
    normalizeText,
    stripPunctuation,
    levenshtein,
    similarityScore,
    findCandidates,
    pickBestOption,
    checkTrueFalsePair,
    findMatchPairs,
    parseImportedText,
    extractSetIdFromUrl
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  global.QuizletMatcher = api;
})(typeof globalThis !== 'undefined' ? globalThis : window);
