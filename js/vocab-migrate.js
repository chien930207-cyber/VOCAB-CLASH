/* VOCAB CLASH cross-origin data migration receiver.
 * Safely merges all 7 IndexedDB stores + localStorage settings from the old
 * GitHub Pages origin without overwriting existing data on the new site.
 */
(function (root) {
  'use strict';

  const doc = root.document;
  if (!doc) return;

  const APP_ID = 'vocab-clash-migration';
  const VERSION = 1;
  const PROD_SOURCE_ORIGIN = 'https://chien930207-cyber.github.io';
  const DONE_SESSION_KEY = 'vc-migrate-done';
  const SKIP_KEYS = new Set(['vocab-clash-format-signal-v1']);

  const DB_SPECS = [
    { name: 'vocab-clash-learning-v1', store: 'words', version: 1, mode: 'words' },
    { name: 'vocab-clash-progress-v1', store: 'attempts', version: 1, mode: 'put' },
    { name: 'vocab-clash-ai-history-v1', store: 'matches', version: 1, mode: 'put' },
    { name: 'vocab-clash-daily-usage-v1', store: 'days', version: 1, mode: 'put' },
    { name: 'vocab-clash-usage-time-v1', store: 'totals', version: 1, mode: 'totals' },
    { name: 'vocab-clash-library-discovery-v1', store: 'state', version: 1, mode: 'put' },
    { name: 'vocab-clash-first-match-v1', store: 'state', version: 1, mode: 'put' }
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
        return u.protocol === 'http:' && (u.hostname === '127.0.0.1' || u.hostname === 'localhost');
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

  function writeStoreRecords(spec, records) {
    if (!Array.isArray(records) || !records.length) return Promise.resolve(0);
    return openDB(spec).then(db => new Promise((resolve, reject) => {
      let count = 0;
      const tx = db.transaction(spec.store, 'readwrite');
      const store = tx.objectStore(spec.store);

      for (const incoming of records) {
        if (!incoming || typeof incoming !== 'object' || incoming.id == null) continue;
        if (spec.mode === 'words' || spec.mode === 'totals') {
          const getReq = store.get(incoming.id);
          getReq.onsuccess = () => {
            const existing = getReq.result;
            let next = incoming;
            if (existing) {
              if (spec.mode === 'words' && root.VocabWrongBook?.mergeRecord) {
                try {
                  next = root.VocabWrongBook.mergeRecord(existing, incoming);
                } catch (_) {
                  next = incoming;
                }
              } else if (spec.mode === 'totals') {
                const exMs = Number(existing.totalMs) || 0;
                const inMs = Number(incoming.totalMs) || 0;
                next = exMs >= inMs ? existing : incoming;
              }
            }
            try {
              store.put(next);
              count += 1;
            } catch (_) {}
          };
        } else {
          try {
            store.put(incoming);
            count += 1;
          } catch (_) {}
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
          root.localStorage.setItem(rewriteNamespaceKey(k), v);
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

  function cleanRedirectUrl() {
    const u = new URL(root.location.href);
    u.searchParams.delete('migrate');
    if (/^#vc-migrate(?:-raw)?=/.test(u.hash)) u.hash = '';
    return u.href;
  }

  function saveDoneAndReload(stats) {
    try {
      root.sessionStorage.setItem(DONE_SESSION_KEY, JSON.stringify(stats));
    } catch (_) {}
    root.location.replace(cleanRedirectUrl());
  }

  function ensureStyles() {
    if (doc.getElementById('vc-migrate-style')) return;
    const style = doc.createElement('style');
    style.id = 'vc-migrate-style';
    style.textContent = [
      '#vcMigrateOverlay{position:fixed;inset:0;z-index:9999;background:rgba(2,6,23,.92);backdrop-filter:blur(8px);display:grid;place-items:center;padding:20px;font-family:"Noto Sans TC",system-ui,sans-serif;color:#f1f5f9}',
      '#vcMigrateCard{width:min(440px,100%);background:#0f172a;border:1px solid #164e63;border-radius:20px;padding:28px 24px;text-align:center;box-shadow:0 24px 60px rgba(0,0,0,.55)}',
      '#vcMigrateCard h2{margin:0 0 10px;font-size:20px;font-weight:800;color:#67e8f9}',
      '#vcMigrateCard p{margin:0 0 18px;font-size:14px;line-height:1.7;color:#cbd5e1}',
      '.vc-mig-actions{display:flex;flex-direction:column;gap:10px;margin-top:14px}',
      '.vc-mig-btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;width:100%;min-height:44px;padding:10px 16px;border-radius:12px;border:1px solid #334155;background:#1e293b;color:#f1f5f9;font-size:14px;font-weight:700;cursor:pointer;text-decoration:none}',
      '.vc-mig-btn.primary{background:linear-gradient(90deg,#06b6d4,#3b82f6);border-color:transparent;color:#020617}',
      '.vc-mig-spinner{width:36px;height:36px;margin:0 auto 16px;border:3px solid #1e293b;border-top-color:#22d3ee;border-radius:50%;animation:vcMigSpin .85s linear infinite}',
      '@keyframes vcMigSpin{to{transform:rotate(360deg)}}',
      '#vcMigrateBanner{position:fixed;left:50%;bottom:20px;transform:translateX(-50%);z-index:9500;max-width:min(520px,calc(100vw - 24px));display:flex;align-items:center;gap:12px;padding:12px 16px;border-radius:14px;background:#083344;border:1px solid #22d3ee;color:#ecfeff;font-size:13px;line-height:1.5;box-shadow:0 14px 36px rgba(0,0,0,.45)}',
      '#vcMigrateBanner button{flex-shrink:0;background:transparent;border:1px solid rgba(103,232,249,.45);color:#67e8f9;border-radius:8px;padding:4px 10px;font-size:12px;font-weight:700;cursor:pointer}'
    ].join('');
    doc.head.appendChild(style);
  }

  function showOverlay(title, message, options) {
    ensureStyles();
    let overlay = doc.getElementById('vcMigrateOverlay');
    if (!overlay) {
      overlay = doc.createElement('div');
      overlay.id = 'vcMigrateOverlay';
      overlay.innerHTML = '<div id="vcMigrateCard"><div class="vc-mig-spinner" id="vcMigSpin"></div><h2 id="vcMigTitle"></h2><p id="vcMigMsg"></p><div class="vc-mig-actions" id="vcMigActions"></div></div>';
      doc.body.appendChild(overlay);
    }
    doc.getElementById('vcMigTitle').textContent = title;
    doc.getElementById('vcMigMsg').textContent = message;
    doc.getElementById('vcMigSpin').style.display = options?.spinner === false ? 'none' : 'block';
    const actions = doc.getElementById('vcMigActions');
    actions.replaceChildren();
    if (options?.showFileImport) {
      const input = doc.createElement('input');
      input.type = 'file';
      input.accept = '.json,application/json';
      input.hidden = true;
      input.addEventListener('change', async () => {
        const file = input.files?.[0];
        if (!file) return;
        try {
          showOverlay('正在匯入單字紀錄…', '請稍候，正在寫入本機資料庫。', { spinner: true });
          const text = await file.text();
          const payload = JSON.parse(text);
          const stats = await importPayload(payload);
          saveDoneAndReload(stats);
        } catch (err) {
          showOverlay('匯入失敗', '請確認選擇的是 VOCAB CLASH 搬家紀錄檔（.json）。' + (err?.message ? '\n' + err.message : ''), {
            spinner: false,
            showFileImport: true,
            showSkip: true
          });
        }
      });
      const btn = doc.createElement('button');
      btn.type = 'button';
      btn.className = 'vc-mig-btn primary';
      btn.textContent = '選擇紀錄檔（.json）匯入';
      btn.addEventListener('click', () => input.click());
      actions.append(input, btn);
    }
    if (options?.showSkip) {
      const skip = doc.createElement('button');
      skip.type = 'button';
      skip.className = 'vc-mig-btn';
      skip.textContent = '先回到 VOCAB CLASH 首頁';
      skip.addEventListener('click', () => {
        root.location.replace(cleanRedirectUrl());
      });
      actions.append(skip);
    }
  }

  function base64UrlToBytes(str) {
    const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
    const bin = root.atob(padded);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
    return out;
  }

  async function decodeHashPayload(hash) {
    if (hash.startsWith('#vc-migrate-raw=')) {
      const raw = decodeURIComponent(hash.slice('#vc-migrate-raw='.length));
      return JSON.parse(raw);
    }
    if (hash.startsWith('#vc-migrate=')) {
      const b64 = hash.slice('#vc-migrate='.length);
      const bytes = base64UrlToBytes(b64);
      if (typeof root.DecompressionStream !== 'function') {
        throw new Error('此瀏覽器不支援解壓縮網址資料，請改用 .json 檔案匯入');
      }
      const ds = new root.DecompressionStream('gzip');
      const stream = new Blob([bytes]).stream().pipeThrough(ds);
      const text = await new Response(stream).text();
      return JSON.parse(text);
    }
    return null;
  }

  function startPostMessageReceiver() {
    showOverlay('正在接收舊網址的單字紀錄…', '請保持這個視窗開啟，完成後會自動回到首頁。', { spinner: true });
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
        showOverlay(
          '沒有自動收到舊網址資料',
          '可能受到瀏覽器彈出視窗或隱私限制影響。你可以改用下載的 .json 檔案手動匯入，或直接開始使用。',
          { spinner: false, showFileImport: true, showSkip: true }
        );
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
        showOverlay(
          '搬移紀錄時發生錯誤',
          '你可以改用下載的 .json 檔案重新匯入，原本在舊網址的資料仍完整保留。',
          { spinner: false, showFileImport: true, showSkip: true }
        );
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

  async function boot() {
    const params = new URLSearchParams(root.location.search);
    const hash = root.location.hash || '';

    if (hash.startsWith('#vc-migrate=') || hash.startsWith('#vc-migrate-raw=')) {
      showOverlay('正在匯入搬家紀錄…', '請稍候，正在寫入本機資料庫。', { spinner: true });
      try {
        const payload = await decodeHashPayload(hash);
        const stats = await importPayload(payload);
        saveDoneAndReload(stats);
      } catch (err) {
        showOverlay('網址匯入失敗', '請改用下載的 .json 檔案匯入，舊網址的紀錄不會遺失。', {
          spinner: false,
          showFileImport: true,
          showSkip: true
        });
      }
      return;
    }

    const migrateMode = params.get('migrate');
    if (migrateMode === '1') {
      startPostMessageReceiver();
      return;
    }
    if (migrateMode === 'file') {
      showOverlay('匯入舊網址的單字紀錄', '請選擇在舊網址下載的 vocab-clash-migration.json 檔案，匯入會與現有紀錄安全合併。', {
        spinner: false,
        showFileImport: true,
        showSkip: true
      });
      return;
    }

    maybeShowDoneBanner();
  }

  root.VocabMigrate = Object.freeze({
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
