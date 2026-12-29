/* VOCAB CLASH cross-origin data migration receiver.
 * Safely merges all 7 IndexedDB stores + localStorage settings from the old
 * GitHub Pages origin (via postMessage, URL hash, portable transfer code, or
 * .json file) without overwriting existing data on the new site.
 */
(function (root) {
  'use strict';

  const doc = root.document;
  if (!doc) return;

  const APP_ID = 'vocab-clash-migration';
  const VERSION = 1;
  const CODE_PREFIX = 'VC-MIGRATE-V1:';
  const PROD_SOURCE_ORIGIN = 'https://chien930207-cyber.github.io';
  const DONE_SESSION_KEY = 'vc-migrate-done';
  const SKIP_KEYS = new Set(['vocab-clash-format-signal-v1', 'vc2-relay']);
  const MAX_DECOMPRESSED_BYTES = 16 * 1024 * 1024;

  const DB_SPECS = [
    { name: 'vocab-clash-learning-v1', store: 'words', version: 1, mode: 'words' },
    { name: 'vocab-clash-progress-v1', store: 'attempts', version: 1, mode: 'put' },
    { name: 'vocab-clash-ai-history-v1', store: 'matches', version: 1, mode: 'put' },
    { name: 'vocab-clash-daily-usage-v1', store: 'days', version: 1, mode: 'days' },
    { name: 'vocab-clash-usage-time-v1', store: 'totals', version: 1, mode: 'totals' },
    { name: 'vocab-clash-library-discovery-v1', store: 'state', version: 1, mode: 'discovery' },
    { name: 'vocab-clash-first-match-v1', store: 'state', version: 1, mode: 'firstMatch' }
  ];

  function isLocalHost(hostname) {
    return hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '[::1]';
  }

  function isAllowedOrigin(origin) {
    if (typeof origin !== 'string' || !origin) return false;
    if (origin === PROD_SOURCE_ORIGIN) return true;
    if (isLocalHost(root.location.hostname)) {
      try {
        const u = new URL(origin);
        return u.protocol === 'http:' && isLocalHost(u.hostname);
      } catch (_) {
        return false;
      }
    }
    return false;
  }

  function ownsKey(k) {
    if (typeof k !== 'string' || SKIP_KEYS.has(k)) return false;
    return /^(?:vocab-clash-|vocabclash[-_:]|vc[234]-)/i.test(k) || /^vc-(?:study-|battle-music-|engagement-)/.test(k);
  }

  function rewriteNamespaceKey(k) {
    if (!/^vc-engagement-/.test(k)) return k;
    try {
      const currentHome = new URL('./', root.location.href);
      currentHome.search = '';
      currentHome.hash = '';
      return k.replace(/https:\/\/chien930207-cyber\.github\.io\/VOCAB-CLASH\//i, currentHome.href);
    } catch (_) {
      return k;
    }
  }

  function openDB(spec) {
    return new Promise((resolve, reject) => {
      if (!root.indexedDB) {
        reject(new Error('IndexedDB unavailable'));
        return;
      }
      const req = root.indexedDB.open(spec.name, spec.version);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(spec.store)) {
          db.createObjectStore(spec.store, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('Failed to open ' + spec.name));
    });
  }

  function isValidWordShape(r) {
    if (!r || typeof r !== 'object' || Array.isArray(r)) return false;
    if (typeof r.word !== 'string' || !r.word.trim() || !Array.isArray(r.events)) return false;
    if (root.VocabWrongBook?.validateRecord) {
      try { root.VocabWrongBook.validateRecord(r); } catch (_) { return false; }
    }
    return true;
  }

  function isValidAttemptOrMatch(modeName, r) {
    if (!r || typeof r !== 'object' || Array.isArray(r)) return false;
    if (modeName === 'vocab-clash-progress-v1') {
      if (root.VocabProgress?.valid) {
        try { root.VocabProgress.valid(r); return true; } catch (_) { return false; }
      }
      return typeof r.word === 'string' && typeof r.correct === 'boolean' && Number.isFinite(r.at);
    }
    if (modeName === 'vocab-clash-ai-history-v1') {
      if (root.VocabAIHistory?.validateImport) {
        try { root.VocabAIHistory.validateImport([r]); return true; } catch (_) { return false; }
      }
      return Number.isFinite(r.at || r.completedAt || r.finishedAt);
    }
    return true;
  }

  function mergeRecordByMode(mode, existing, incoming) {
    if (mode === 'words') {
      if (!isValidWordShape(incoming)) return existing || null;
      if (!existing) return incoming;
      if (root.VocabWrongBook?.mergeRecord) {
        try {
          return root.VocabWrongBook.mergeRecord(existing, incoming);
        } catch (_) {
          return existing;
        }
      }
      return existing;
    }
    if (!existing) return incoming;
    if (mode === 'totals') {
      const exMs = Number(existing.totalMs) || 0;
      const inMs = Number(incoming.totalMs) || 0;
      const exLeg = Number(existing.legacyForegroundMs) || 0;
      const inLeg = Number(incoming.legacyForegroundMs) || 0;
      const next = exMs >= inMs ? { ...existing } : { ...incoming };
      next.totalMs = Math.max(exMs, inMs);
      next.legacyForegroundMs = Math.max(exLeg, inLeg);
      next.through = Math.max(Number(existing.through) || 0, Number(incoming.through) || 0);
      return next;
    }
    if (mode === 'days') {
      return {
        ...existing,
        ...incoming,
        id: existing.id,
        elapsed: Math.min(600000, Math.max(Number(existing.elapsed) || 0, Number(incoming.elapsed) || 0)),
        through: Math.max(Number(existing.through) || 0, Number(incoming.through) || 0),
        lastPromptAt: Math.max(Number(existing.lastPromptAt) || 0, Number(incoming.lastPromptAt) || 0),
        shown: {
          share: !!(existing.shown?.share || incoming.shown?.share),
          install: !!(existing.shown?.install || incoming.shown?.install)
        }
      };
    }
    if (mode === 'discovery') {
      const exM = Array.isArray(existing.matches) ? existing.matches : [];
      const inM = Array.isArray(incoming.matches) ? incoming.matches : [];
      const matches = [...new Set(exM.concat(inM).filter(x => typeof x === 'string' && x && x.length <= 180))].slice(0, 2);
      return {
        ...existing,
        ...incoming,
        id: existing.id,
        matches,
        visited: !!(existing.visited || incoming.visited),
        shown: !!(existing.shown || incoming.shown),
        shownAt: Math.max(Number(existing.shownAt) || 0, Number(incoming.shownAt) || 0),
        at: Math.max(Number(existing.at) || 0, Number(incoming.at) || 0)
      };
    }
    if (mode === 'firstMatch') {
      const exDone = existing.status === 'seen' || existing.status === 'existing';
      const inDone = incoming.status === 'seen' || incoming.status === 'existing';
      if (exDone) return existing;
      if (inDone) return incoming;
      return existing;
    }
    return incoming;
  }

  function writeStoreRecords(spec, records) {
    if (!Array.isArray(records) || !records.length) return Promise.resolve(0);
    const capped = records.slice(0, 25000);
    return openDB(spec).then(db => new Promise((resolve, reject) => {
      let count = 0;
      const tx = db.transaction(spec.store, 'readwrite');
      const store = tx.objectStore(spec.store);
      const needsMerge = spec.mode !== 'put';

      for (const incoming of capped) {
        if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) continue;
        if (typeof incoming.id !== 'string' || !incoming.id || incoming.id.length > 220) continue;
        if (needsMerge) {
          const getReq = store.get(incoming.id);
          getReq.onsuccess = () => {
            const next = mergeRecordByMode(spec.mode, getReq.result, incoming);
            if (!next) return;
            try {
              store.put(next);
              count += 1;
            } catch (_) {}
          };
        } else {
          if (!isValidAttemptOrMatch(spec.name, incoming)) continue;
          const getReq = store.get(incoming.id);
          getReq.onsuccess = () => {
            if (getReq.result) return;
            try {
              store.put(incoming);
              count += 1;
            } catch (_) {}
          };
        }
      }

      tx.oncomplete = () => {
        try { db.close(); } catch (_) {}
        resolve(count);
      };
      tx.onerror = () => {
        try { db.close(); } catch (_) {}
        reject(tx.error || new Error('Transaction failed for ' + spec.name));
      };
      tx.onabort = () => {
        try { db.close(); } catch (_) {}
        reject(tx.error || new Error('Transaction aborted for ' + spec.name));
      };
    }));
  }

  function validatePayload(payload) {
    return !!(
      payload &&
      typeof payload === 'object' &&
      payload.app === APP_ID &&
      payload.version === VERSION &&
      typeof payload.databases === 'object'
    );
  }

  async function importPayload(payload) {
    if (!validatePayload(payload)) {
      throw new Error('無效的搬家紀錄格式');
    }

    let localStorageKeys = 0;
    if (payload.localStorage && typeof payload.localStorage === 'object') {
      for (const [k, v] of Object.entries(payload.localStorage)) {
        if (!ownsKey(k) || typeof v !== 'string') continue;
        try {
          const destKey = rewriteNamespaceKey(k);
          if (k === 'vc2-name') {
            const curName = root.localStorage.getItem('vc2-name') || '';
            if (curName && !/^Player_\d{4}$/.test(curName)) continue;
            root.localStorage.setItem(destKey, v);
            localStorageKeys += 1;
            continue;
          }
          if (k === 'vc3-recent-lexemes') {
            let exArr = [], inArr = [];
            try { exArr = JSON.parse(root.localStorage.getItem(destKey) || '[]'); } catch (_) {}
            try { inArr = JSON.parse(v); } catch (_) { continue; }
            if (!Array.isArray(exArr)) exArr = [];
            if (!Array.isArray(inArr)) continue;
            const mergedArr = [...new Set(exArr.concat(inArr).filter(x => typeof x === 'string' && x && x.length <= 120))].slice(-40);
            root.localStorage.setItem(destKey, JSON.stringify(mergedArr));
            localStorageKeys += 1;
            continue;
          }
          // Preserve existing user preferences; only fill keys that are not yet set locally.
          if (root.localStorage.getItem(destKey) !== null) continue;
          root.localStorage.setItem(destKey, v);
          localStorageKeys += 1;
        } catch (_) {}
      }
    }

    const stats = {
      words: 0,
      attempts: 0,
      matches: 0,
      localStorageKeys,
      totalMs: 0
    };

    for (const spec of DB_SPECS) {
      const records = payload.databases?.[spec.name];
      if (!Array.isArray(records) || !records.length) continue;
      const written = await writeStoreRecords(spec, records);
      if (spec.name === 'vocab-clash-learning-v1') stats.words = written;
      else if (spec.name === 'vocab-clash-progress-v1') stats.attempts = written;
      else if (spec.name === 'vocab-clash-ai-history-v1') stats.matches = written;
      else if (spec.name === 'vocab-clash-usage-time-v1') {
        const totalRec = records.find(r => r && typeof r.totalMs === 'number');
        if (totalRec) stats.totalMs = totalRec.totalMs;
      }
    }

    return stats;
  }

  function base64UrlToBytes(str) {
    const clean = str.replace(/\s+/g, '');
    if (!clean || !/^[A-Za-z0-9\-_+=]+$/.test(clean)) {
      throw new Error('搬家代碼格式錯誤，請確認是否完整複製（以 VC-MIGRATE-V1: 開頭）。');
    }
    const padded = clean.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((clean.length + 3) % 4);
    let bin;
    try {
      bin = root.atob(padded);
    } catch (_) {
      throw new Error('搬家代碼格式錯誤，請確認是否完整複製（以 VC-MIGRATE-V1: 開頭）。');
    }
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
    return out;
  }

  async function gunzipBase64UrlToJson(b64) {
    const bytes = base64UrlToBytes(b64);
    if (typeof root.DecompressionStream !== 'function') {
      throw new Error('此瀏覽器不支援解壓縮搬家代碼，請改用 .json 檔案匯入');
    }
    const ds = new root.DecompressionStream('gzip');
    const reader = new Blob([bytes]).stream().pipeThrough(ds).getReader();
    const chunks = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > MAX_DECOMPRESSED_BYTES) {
          try { await reader.cancel(); } catch (_) {}
          throw new Error('搬家紀錄解壓後超過 16 MB 上限，已停止匯入。');
        }
        chunks.push(value);
      }
    } catch (err) {
      if (err?.message?.includes('16 MB')) throw err;
      throw new Error('搬家代碼無法解壓縮，請確認是否完整複製或改用 .json 檔案匯入。');
    }
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const c of chunks) {
      merged.set(c, offset);
      offset += c.byteLength;
    }
    const text = new TextDecoder('utf-8').decode(merged);
    try {
      return JSON.parse(text);
    } catch (_) {
      throw new Error('搬家代碼內容損毀，請重新複製或改用 .json 檔案匯入。');
    }
  }

  async function decodeTransferText(rawText) {
    const text = String(rawText || '').trim();
    if (!text) throw new Error('請先貼上搬家代碼或選擇 .json 檔案');
    if (text.toUpperCase().startsWith(CODE_PREFIX)) {
      const b64 = text.slice(CODE_PREFIX.length).trim();
      return gunzipBase64UrlToJson(b64);
    }
    if (text.startsWith('#vc-migrate=')) {
      return gunzipBase64UrlToJson(text.slice('#vc-migrate='.length));
    }
    if (text.startsWith('#vc-migrate-raw=')) {
      try {
        return JSON.parse(decodeURIComponent(text.slice('#vc-migrate-raw='.length)));
      } catch (_) {
        throw new Error('網址搬家紀錄格式無效，請改用搬家代碼或 .json 檔案匯入。');
      }
    }
    try {
      return JSON.parse(text);
    } catch (_) {
      throw new Error('搬家代碼或 JSON 檔案格式錯誤，請確認是否完整複製。');
    }
  }

  function cleanRedirectUrl() {
    const u = new URL(root.location.href);
    u.searchParams.delete('migrate');
    if (/^#vc-migrate(?:-raw)?=/.test(u.hash)) u.hash = '';
    return u.href;
  }

  function saveDoneAndReload(stats) {
    try {
      root.VocabAnalytics?.track?.('migration_complete', {
        words: stats.words || 0,
        attempts: stats.attempts || 0,
        matches: stats.matches || 0
      });
    } catch (_) {}
    try {
      root.sessionStorage.setItem(DONE_SESSION_KEY, JSON.stringify(stats));
    } catch (_) {}
    root.location.replace(cleanRedirectUrl());
  }

  async function importFromText(rawText) {
    const payload = await decodeTransferText(rawText);
    const stats = await importPayload(payload);
    saveDoneAndReload(stats);
    return stats;
  }

  function ensureStyles() {
    if (doc.getElementById('vc-migrate-style')) return;
    const style = doc.createElement('style');
    style.id = 'vc-migrate-style';
    style.textContent = [
      '#vcMigrateOverlay{box-sizing:border-box;position:fixed;inset:0;width:100vw;height:100dvh;max-width:none;max-height:none;margin:0;border:0;z-index:9999;background:rgba(2,6,23,.92);backdrop-filter:blur(8px);padding:20px;font-family:"Noto Sans TC",system-ui,sans-serif;color:#f1f5f9}',
      '#vcMigrateOverlay[open]{display:grid;place-items:center}',
      '#vcMigrateOverlay:not([open]){display:none}',
      '#vcMigrateOverlay::backdrop{background:rgba(2,6,23,.72)}',
      '#vcMigrateCard{width:min(440px,100%);max-height:calc(100dvh - 40px);overflow-y:auto;background:#0f172a;border:1px solid #164e63;border-radius:20px;padding:26px 22px;text-align:center;box-shadow:0 24px 60px rgba(0,0,0,.55)}',
      '#vcMigrateCard h2{margin:0 0 10px;font-size:20px;font-weight:800;color:#67e8f9;text-wrap:balance;line-break:strict;overflow-wrap:break-word}',
      '#vcMigrateCard p{margin:0 0 14px;font-size:14px;line-height:1.7;color:#cbd5e1;text-wrap:balance;line-break:strict;overflow-wrap:break-word}',
      '#vcMigrateCard .vc-clause,#vcMigrateBanner .vc-clause{display:inline-block;max-width:100%}',
      '#vcMigCodeInput{width:100%;box-sizing:border-box;min-height:82px;margin:6px 0 10px;padding:10px 12px;border-radius:12px;border:1px solid #334155;background:#020617;color:#e2e8f0;font-family:ui-monospace,Consolas,monospace;font-size:12px;line-height:1.5;resize:vertical;overflow-wrap:anywhere}',
      '#vcMigStatus{margin:10px 0 0;padding:10px 12px;border-radius:10px;background:#451a03;border:1px solid #d97706;color:#fde68a;font-size:13px;line-height:1.6;text-align:left;text-wrap:balance;line-break:strict;overflow-wrap:break-word}',
      '#vcMigStatus[hidden]{display:none}',
      '.vc-mig-actions{display:flex;flex-direction:column;gap:10px;margin-top:12px}',
      '.vc-mig-btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;width:100%;min-height:46px;padding:10px 16px;border-radius:12px;border:1px solid #334155;background:#1e293b;color:#f1f5f9;font-size:14px;font-weight:700;cursor:pointer;text-decoration:none}',
      '.vc-mig-btn.primary{background:linear-gradient(90deg,#06b6d4,#3b82f6);border-color:transparent;color:#020617}',
      '.vc-mig-btn.ghost{background:transparent;color:#94a3b8;min-height:40px;font-size:13px}',
      '.vc-mig-divider{margin:6px 0 2px;font-size:12px;color:#64748b;text-wrap:balance;line-break:strict;overflow-wrap:break-word}',
      '.vc-mig-spinner{width:36px;height:36px;margin:0 auto 16px;border:3px solid #1e293b;border-top-color:#22d3ee;border-radius:50%;animation:vcMigSpin .85s linear infinite}',
      '@keyframes vcMigSpin{to{transform:rotate(360deg)}}',
      '#vcMigrateBanner{position:fixed;left:50%;bottom:20px;transform:translateX(-50%);z-index:9500;max-width:min(520px,calc(100vw - 24px));display:flex;align-items:center;gap:12px;padding:12px 16px;border-radius:14px;background:#083344;border:1px solid #22d3ee;color:#ecfeff;font-size:13px;line-height:1.5;box-shadow:0 14px 36px rgba(0,0,0,.45);text-wrap:balance;line-break:strict;overflow-wrap:break-word}',
      '#vcMigrateBanner button{flex-shrink:0;background:transparent;border:1px solid rgba(103,232,249,.45);color:#67e8f9;border-radius:8px;padding:4px 10px;font-size:12px;font-weight:700;cursor:pointer}'
    ].join('');
    doc.head.appendChild(style);
  }

  function ensureOverlayDialog(isRouteMode) {
    let overlay = doc.getElementById('vcMigrateOverlay');
    if (!overlay || overlay.tagName !== 'DIALOG') {
      overlay?.remove();
      overlay = doc.createElement('dialog');
      overlay.id = 'vcMigrateOverlay';
      overlay.setAttribute('aria-labelledby', 'vcMigTitle');
      overlay.innerHTML = '<div id="vcMigrateCard"></div>';
      overlay.addEventListener('cancel', () => {
        if (overlay.dataset.routeMode === '1') {
          root.setTimeout(() => root.location.replace(cleanRedirectUrl()), 0);
        } else {
          root.setTimeout(() => removeOverlay(), 0);
        }
      });
      doc.body.appendChild(overlay);
    }
    overlay.dataset.routeMode = isRouteMode ? '1' : '0';
    if (typeof overlay.showModal === 'function') {
      if (!overlay.open) {
        try { overlay.showModal(); } catch (_) { overlay.setAttribute('open', ''); }
      }
    } else {
      overlay.setAttribute('open', '');
    }
    return overlay;
  }

  function removeOverlay() {
    const el = doc.getElementById('vcMigrateOverlay');
    if (!el) return;
    try { if (el.open && el.close) el.close(); } catch (_) {}
    el.remove();
  }

  function showLoadingOverlay(title, message) {
    ensureStyles();
    const overlay = ensureOverlayDialog(false);
    const card = overlay.querySelector('#vcMigrateCard');
    card.innerHTML = '<div class="vc-mig-spinner"></div><h2 id="vcMigTitle"></h2><p id="vcMigMsg"></p><div class="vc-mig-actions" id="vcMigActions"></div>';
    card.querySelector('#vcMigTitle').textContent = title;
    card.querySelector('#vcMigMsg').textContent = message;
  }

  function openImportModal(options) {
    ensureStyles();
    const isRouteMode = !!options?.routeMode;
    const overlay = ensureOverlayDialog(isRouteMode);
    const card = overlay.querySelector('#vcMigrateCard');
    card.replaceChildren();

    const title = doc.createElement('h2');
    title.id = 'vcMigTitle';
    title.textContent = options?.title || '匯入舊網址的單字紀錄';
    const desc = doc.createElement('p');
    if (options?.message) {
      desc.textContent = options.message;
    } else {
      desc.innerHTML = '<span class="vc-clause">貼上在舊 App 複製的「搬家代碼」，</span><span class="vc-clause">或選擇下載的 .json 紀錄檔；</span><span class="vc-clause">匯入會與現有紀錄安全合併。</span>';
    }

    const statusEl = doc.createElement('div');
    statusEl.id = 'vcMigStatus';
    statusEl.setAttribute('role', 'alert');
    statusEl.hidden = true;
    const setStatus = text => {
      statusEl.textContent = text || '';
      statusEl.hidden = !text;
    };

    const actions = doc.createElement('div');
    actions.className = 'vc-mig-actions';

    const pasteBtn = doc.createElement('button');
    pasteBtn.type = 'button';
    pasteBtn.id = 'vcMigPasteBtn';
    pasteBtn.className = 'vc-mig-btn primary';
    pasteBtn.textContent = options?.prefillCode ? '確認並匯入此搬家紀錄' : '一鍵從剪貼簿貼上並匯入';

    const divLabel = doc.createElement('div');
    divLabel.className = 'vc-mig-divider';
    divLabel.textContent = '— 或手動貼上代碼／選擇檔案 —';

    const textarea = doc.createElement('textarea');
    textarea.id = 'vcMigCodeInput';
    textarea.rows = 3;
    textarea.placeholder = '在此長按貼上 VC-MIGRATE-V1:... 搬家代碼';
    textarea.setAttribute('aria-label', '搬家代碼');
    if (typeof options?.prefillCode === 'string' && options.prefillCode) {
      textarea.value = options.prefillCode;
    }

    const submitCodeBtn = doc.createElement('button');
    submitCodeBtn.type = 'button';
    submitCodeBtn.id = 'vcMigCodeSubmit';
    submitCodeBtn.className = 'vc-mig-btn';
    submitCodeBtn.textContent = '匯入貼上的代碼';

    const fileInput = doc.createElement('input');
    fileInput.type = 'file';
    fileInput.accept = '.json,application/json';
    fileInput.setAttribute('aria-label', '選擇搬家紀錄 JSON 檔案');
    fileInput.hidden = true;

    const fileBtn = doc.createElement('button');
    fileBtn.type = 'button';
    fileBtn.id = 'vcMigFileBtn';
    fileBtn.className = 'vc-mig-btn';
    fileBtn.textContent = '選擇紀錄檔（.json）匯入';

    const cancelBtn = doc.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'vc-mig-btn ghost';
    cancelBtn.textContent = isRouteMode ? '先回到 VOCAB CLASH 首頁' : '取消';

    const runImport = async raw => {
      try {
        showLoadingOverlay('正在匯入單字紀錄…', '請稍候，正在安全合併至本機資料庫。');
        await importFromText(raw);
      } catch (err) {
        openImportModal({
          routeMode: isRouteMode,
          prefillCode: raw,
          title: '匯入失敗',
          message: '請確認貼上的是完整的搬家代碼，或選擇 VOCAB CLASH 匯出的 .json 檔案。'
        });
        const s = doc.getElementById('vcMigStatus');
        if (s && err?.message) {
          s.textContent = err.message;
          s.hidden = false;
        }
      }
    };

    pasteBtn.addEventListener('click', async () => {
      if (options?.prefillCode && textarea.value.trim()) {
        await runImport(textarea.value.trim());
        return;
      }
      if (root.navigator?.clipboard?.readText) {
        try {
          const text = await root.navigator.clipboard.readText();
          if (text && text.trim()) {
            await runImport(text);
            return;
          }
          setStatus('剪貼簿目前是空的，請先回舊 App 點「複製搬家代碼」。');
          return;
        } catch (_) {
          // iOS Safari / standalone PWA often requires manual paste inside a textarea
        }
      }
      textarea.focus();
      setStatus('請長按上方輸入框點「貼上」，再按「匯入貼上的代碼」。');
    });

    submitCodeBtn.addEventListener('click', () => {
      const val = textarea.value.trim();
      if (!val) {
        textarea.focus();
        setStatus('請先在輸入框貼上搬家代碼。');
        return;
      }
      runImport(val);
    });

    fileBtn.addEventListener('click', () => {
      fileInput.value = '';
      fileInput.click();
    });

    fileInput.addEventListener('change', async () => {
      const file = fileInput.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        await runImport(text);
      } catch (err) {
        setStatus('無法讀取檔案：' + (err?.message || '請重試'));
      }
    });

    cancelBtn.addEventListener('click', () => {
      if (isRouteMode) {
        root.location.replace(cleanRedirectUrl());
      } else {
        removeOverlay();
      }
    });

    actions.append(pasteBtn, divLabel, textarea, submitCodeBtn, fileInput, fileBtn, cancelBtn);
    card.append(title, desc, actions, statusEl);
  }

  function startPostMessageReceiver() {
    showLoadingOverlay('正在接收舊網址的單字紀錄…', '請保持這個視窗開啟，完成後會自動回到首頁。');
    let finished = false;
    let attempts = 0;
    const targetOpenerOrigin = isLocalHost(root.location.hostname) ? '*' : PROD_SOURCE_ORIGIN;

    const ping = () => {
      if (finished || !root.opener) return;
      try {
        root.opener.postMessage({ type: 'vc-migrate-ready', version: VERSION }, targetOpenerOrigin);
      } catch (_) {}
    };

    const timer = root.setInterval(() => {
      attempts += 1;
      if (finished) {
        root.clearInterval(timer);
        return;
      }
      if (!root.opener || attempts > 25) {
        root.clearInterval(timer);
        openImportModal({
          routeMode: true,
          title: '改用搬家代碼或紀錄檔匯入',
          message: '沒有自動收到舊網址資料（iOS 主畫面 App 或隱私設定會隔離跨網域視窗）。請貼上搬家代碼或選擇 .json 檔案匯入。'
        });
        return;
      }
      ping();
    }, 400);

    root.addEventListener('message', async event => {
      if (finished) return;
      if (!isAllowedOrigin(event.origin)) return;
      const data = event.data;
      if (!data || data.type !== 'vc-migrate-payload') return;
      finished = true;
      root.clearInterval(timer);
      try {
        const stats = await importPayload(data.payload);
        try {
          event.source?.postMessage({ type: 'vc-migrate-ack', ok: true, stats }, event.origin);
        } catch (_) {}
        saveDoneAndReload(stats);
      } catch (err) {
        try {
          event.source?.postMessage({ type: 'vc-migrate-ack', ok: false, error: String(err?.message || err) }, event.origin);
        } catch (_) {}
        openImportModal({
          routeMode: true,
          title: '搬移紀錄時發生錯誤',
          message: '你可以改用搬家代碼或下載的 .json 檔案重新匯入，原本在舊網址的資料仍完整保留。'
        });
      }
    });

    ping();
  }

  function maybeShowDoneBanner() {
    let raw = null;
    try {
      raw = root.sessionStorage.getItem(DONE_SESSION_KEY);
      if (raw) root.sessionStorage.removeItem(DONE_SESSION_KEY);
    } catch (_) {
      return;
    }
    if (!raw) return;
    let stats;
    try {
      stats = JSON.parse(raw);
    } catch (_) {
      return;
    }
    ensureStyles();
    const parts = [];
    if (stats.words > 0) parts.push(stats.words + ' 個收藏／錯題');
    if (stats.attempts > 0) parts.push(stats.attempts + ' 筆作答紀錄');
    if (stats.matches > 0) parts.push(stats.matches + ' 場 AI 紀錄');
    const detail = parts.length ? '（' + parts.join('、') + '）' : '（含設定與偏好）';
    const banner = doc.createElement('div');
    banner.id = 'vcMigrateBanner';
    banner.setAttribute('role', 'status');
    banner.setAttribute('aria-live', 'polite');
    const msg = doc.createElement('span');
    msg.textContent = '✅ 已從舊網址成功匯入單字紀錄 ' + detail;
    const close = doc.createElement('button');
    close.type = 'button';
    close.textContent = '知道了';
    close.addEventListener('click', () => banner.remove());
    banner.append(msg, close);
    doc.body.appendChild(banner);
    root.setTimeout(() => {
      if (banner.isConnected) banner.remove();
    }, 12000);
  }

  function bindSettingsButton() {
    const btn = doc.getElementById('openMigrateImportBtn');
    if (!btn || btn.dataset.vcMigBound === '1') return;
    btn.dataset.vcMigBound = '1';
    btn.addEventListener('click', () => {
      const dlg = doc.getElementById('settingsDialog');
      if (dlg && dlg.open) {
        try { dlg.close(); } catch (_) {}
      }
      openImportModal({ routeMode: false });
    });
  }

  async function boot() {
    bindSettingsButton();
    const params = new URLSearchParams(root.location.search);
    const hash = root.location.hash || '';

    if (hash.startsWith('#vc-migrate=') || hash.startsWith('#vc-migrate-raw=')) {
      // Strip fragment immediately to avoid repeated prompt on reload and never auto-import without user consent.
      try {
        const clean = new URL(root.location.href);
        clean.hash = '';
        root.history.replaceState(null, '', clean.href);
      } catch (_) {}
      openImportModal({
        routeMode: true,
        prefillCode: hash,
        title: '確認匯入搬家紀錄',
        message: '偵測到網址內含搬家紀錄，請確認來源可信後再點「確認並匯入此搬家紀錄」。不會覆寫既有自訂設定。'
      });
      return;
    }

    const migrateMode = params.get('migrate');
    if (migrateMode === '1') {
      startPostMessageReceiver();
      return;
    }
    if (migrateMode === 'file') {
      openImportModal({ routeMode: true });
      return;
    }

    maybeShowDoneBanner();
  }

  root.VocabMigrate = Object.freeze({
    openImportModal,
    importFromText,
    decodeTransferText,
    importPayload,
    ownsKey,
    DB_SPECS
  });

  if (doc.readyState === 'loading') {
    doc.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
