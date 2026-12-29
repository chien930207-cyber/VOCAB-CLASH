/* VOCAB CLASH - Battle room invite, QR code, quick share, and friend quick-join UI.
 * Adapted from TEMPOLIVE's room invite workflow; zero external dependencies.
 */
(function (root) {
  'use strict';

  const doc = root.document;
  if (!doc) return;

  const $ = id => doc.getElementById(id);
  const isLocalHost = () => ['localhost', '127.0.0.1', '[::1]'].includes(root.location.hostname);
  const validCode = code => typeof code === 'string' && /^[0-9]{4}$/.test(code);

  const ICONS = {
    share: '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.6 13.5 6.8 4M15.4 6.5l-6.8 4"/></svg>',
    qr: '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3h-3zM18 14h3v3M14 19h3M19 19h2"/></svg>',
    copy: '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>',
    link: '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/></svg>',
    download: '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12m0 0-4-4m4 4 4-4"/><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/></svg>',
    close: '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="m6 6 12 12M18 6 6 18"/></svg>',
    line: '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M12 4C6.9 4 2.8 7.2 2.8 11.2c0 3.6 3.2 6.5 7.5 7.1.3.1.7.2.8.5.1.3.1.7 0 1l-.1.7c0 .4.3.7 1 .4 1.6-.7 6.3-3.7 8.2-6.5.7-1 1-2.1 1-3.2C21.2 7.2 17.1 4 12 4Z" fill="currentColor"/></svg>'
  };

  let demoState = null;
  let lastRoomCode = '';
  let sharing = false;
  let handledInvite = false;
  let cachedQrAsset = null;

  function track(eventName, params = {}) {
    try { root.VocabAnalytics?.track?.(eventName, params); } catch (_) {}
  }

  function notify(message, type = 'info') {
    try { root.dispatchEvent(new CustomEvent('vocab-notice', { detail: { message, type } })); } catch (_) {}
  }

  function currentRoomState() {
    if (demoState && doc.body?.dataset?.view === 'waiting') {
      return { ...demoState, view: 'waiting' };
    }
    if (typeof root.VocabRoomState === 'function') {
      return root.VocabRoomState();
    }
    const rawCode = $('displayRoomCode')?.textContent?.trim() || '';
    return {
      room: validCode(rawCode) ? rawCode : '',
      role: 'p1',
      phase: 'waiting',
      view: doc.body?.dataset?.view || 'lobby',
      guestConnected: false,
      relayUrl: '',
      isAi: false
    };
  }

  function buildInviteLink(roomCode, relayUrl = '') {
    const code = String(roomCode || '').normalize('NFKC').trim();
    if (!validCode(code)) return '';
    const canonical = doc.querySelector('link[rel="canonical"]')?.href || 'https://vocab-clash.pages.dev/';
    let base = canonical;
    if (root.location.protocol === 'https:' && !isLocalHost() && !/\.github\.io$/i.test(root.location.hostname)) {
      try {
        const current = new URL('./', root.location.href);
        current.search = '';
        current.hash = '';
        base = current.href;
      } catch (_) {}
    }
    const url = new URL(base);
    url.searchParams.set('room', code);
    if (typeof relayUrl === 'string' && relayUrl.trim()) {
      url.searchParams.set('relay', relayUrl.trim());
    }
    return url.href;
  }

  function inviteMessage(code, link) {
    return `來和我對戰一場 VOCAB CLASH 英文單字！\n房號：${code}\n${link}`;
  }

  function lineShareUrl(code, link) {
    return 'https://line.me/R/share?text=' + encodeURIComponent(`來和我對戰一場 VOCAB CLASH 英文單字！房號：${code}\n${link}`);
  }

  function setStatus(id, text) {
    const el = $(id);
    if (!el) return;
    el.textContent = text || '';
    el.hidden = !text;
  }

  function bindBackdropClose(dlg) {
    dlg.addEventListener('click', event => {
      if (event.target !== dlg) return;
      const r = dlg.getBoundingClientRect();
      if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) {
        dlg.close();
      }
    });
  }

  // Mount waiting-room invite bar right after #waitingTransport
  const waitingAnchor = $('waitingTransport');
  const invite = doc.createElement('div');
  invite.id = 'vcRoomInvite';
  invite.hidden = true;
  invite.innerHTML =
    '<div class="vc-invite-actions">' +
      '<button type="button" class="vc-invite-primary vc-invite-full" id="vcShareRoomBtn">' + ICONS.share + '<span>分享房間</span></button>' +
      '<button type="button" class="vc-invite-btn vc-invite-full" id="vcShowRoomQrBtn">' + ICONS.qr + '<span>顯示 QR Code</span></button>' +
    '</div>' +
    '<p id="vcRoomInviteStatus" class="vc-invite-status" role="status" aria-live="polite" hidden></p>' +
    '<input type="text" id="vcRoomInviteManual" class="vc-invite-manual" readonly hidden aria-label="對戰邀請連結">';
  if (waitingAnchor) {
    waitingAnchor.insertAdjacentElement('afterend', invite);
  }

  // Minimal fallback Share Dialog (only shown when OS navigator.share is unavailable)
  const shareDialog = doc.createElement('dialog');
  shareDialog.id = 'vcRoomShareDialog';
  shareDialog.setAttribute('aria-labelledby', 'vcRoomShareTitle');
  shareDialog.innerHTML =
    '<div class="vc-invite-dialog-head">' +
      '<h2 id="vcRoomShareTitle">分享對戰房間</h2>' +
      '<button type="button" class="vc-invite-close" id="vcRoomShareClose" aria-label="關閉">' + ICONS.close + '</button>' +
    '</div>' +
    '<div class="vc-invite-dialog-body">' +
      '<p class="vc-invite-dialog-sub">此瀏覽器不支援系統分享，可直接透過 LINE 傳送或複製邀請訊息。</p>' +
      '<div class="vc-invite-preview">' +
        '<strong id="vcRoomShareCode"></strong>' +
        '<span id="vcRoomShareUrl"></span>' +
      '</div>' +
      '<a class="vc-share-line vc-invite-full" id="vcRoomShareLine" target="_blank" rel="noopener noreferrer">' + ICONS.line + '<span>透過 LINE 分享</span></a>' +
      '<button type="button" class="vc-invite-btn vc-invite-full" id="vcRoomShareCopyMsg">' + ICONS.copy + '<span>複製邀請訊息</span></button>' +
      '<p id="vcRoomShareStatus" class="vc-invite-status" role="status" aria-live="polite" hidden></p>' +
    '</div>';
  doc.body.append(shareDialog);

  // QR Code Dialog (only Share QR Code and Download Image)
  const qrDialog = doc.createElement('dialog');
  qrDialog.id = 'vcRoomQrDialog';
  qrDialog.setAttribute('aria-labelledby', 'vcRoomQrTitle');
  qrDialog.innerHTML =
    '<div class="vc-invite-dialog-head">' +
      '<h2 id="vcRoomQrTitle">掃描 QR Code 加入對戰</h2>' +
      '<button type="button" class="vc-invite-close" id="vcRoomQrClose" aria-label="關閉">' + ICONS.close + '</button>' +
    '</div>' +
    '<div class="vc-invite-dialog-body vc-qr-body">' +
      '<div class="vc-qr-stage"><div id="vcRoomQrSvg"></div></div>' +
      '<div class="vc-invite-code-pill" id="vcRoomQrBadge"></div>' +
      '<p class="vc-invite-dialog-sub">用手機相機掃描即可快速加入</p>' +
      '<button type="button" class="vc-invite-primary vc-invite-full" id="vcRoomQrShareImg">' + ICONS.share + '<span>分享 QR Code</span></button>' +
      '<button type="button" class="vc-invite-btn vc-invite-full" id="vcRoomQrDownload">' + ICONS.download + '<span>下載圖片</span></button>' +
      '<p id="vcRoomQrStatus" class="vc-invite-status" role="status" aria-live="polite" hidden></p>' +
    '</div>';
  doc.body.append(qrDialog);

  // Friend Quick-Join Modal (opened on ?room=XXXX)
  const joinDialog = doc.createElement('dialog');
  joinDialog.id = 'vcJoinInviteDialog';
  joinDialog.setAttribute('aria-labelledby', 'vcJoinInviteTitle');
  joinDialog.innerHTML =
    '<button type="button" class="vc-invite-close vc-join-close" id="vcJoinInviteClose" aria-label="關閉邀請">' + ICONS.close + '</button>' +
    '<p class="vc-join-kicker">好友對戰邀請</p>' +
    '<h2 id="vcJoinInviteTitle" tabindex="-1">加入對戰房間</h2>' +
    '<div class="vc-join-code-box">' +
      '<span>房號</span>' +
      '<strong id="vcJoinInviteCode">----</strong>' +
    '</div>' +
    '<p class="vc-invite-dialog-sub"><span class="vc-clause">確認暱稱後，</span><span class="vc-clause">點一下就能直接連線開戰。</span></p>' +
    '<p id="vcJoinRelayWarn" class="vc-invite-status" role="alert" style="background:#451a03;border:1px solid #d97706;color:#fde68a;border-radius:10px;padding:8px 10px;font-size:12px;margin:0 0 10px" hidden></p>' +
    '<label class="vc-join-label" for="vcInviteNickname">你的暱稱</label>' +
    '<input type="text" id="vcInviteNickname" maxlength="12" autocomplete="nickname" placeholder="輸入對戰暱稱">' +
    '<button type="button" class="vc-invite-primary vc-invite-full" id="vcInviteJoinBtn">立即加入對戰</button>' +
    '<button type="button" class="vc-invite-link-btn" id="vcInviteDismissBtn">先看大廳</button>' +
    '<p class="vc-invite-dialog-sub" style="margin-top:10px;font-size:12px;opacity:.85"><span class="vc-clause">已裝桌面 App？</span><span class="vc-clause">直接打開 App 輸入上方房號加入，</span><span class="vc-clause">單字紀錄會繼續累積在同一處。</span></p>';
  doc.body.append(joinDialog);

  bindBackdropClose(shareDialog);
  bindBackdropClose(qrDialog);
  bindBackdropClose(joinDialog);
  $('vcRoomShareClose').addEventListener('click', () => shareDialog.close());
  $('vcRoomQrClose').addEventListener('click', () => qrDialog.close());
  $('vcJoinInviteClose').addEventListener('click', () => joinDialog.close());

  function buildQrAsset(link, code) {
    const key = link + '|' + code;
    if (cachedQrAsset && cachedQrAsset.key === key) return cachedQrAsset;
    const canvas = doc.createElement('canvas');
    root.VocabQR.toCanvas(canvas, link, {
      size: 600,
      margin: 4,
      dark: '#060b20',
      light: '#ffffff',
      caption: 'VOCAB CLASH · 房號 ' + code
    });
    const dataUrl = canvas.toDataURL('image/png');
    const b64 = dataUrl.split(',')[1] || '';
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const blob = new Blob([bytes], { type: 'image/png' });
    const filename = 'VOCAB-CLASH-room-' + code + '.png';
    let file = null;
    try { file = new File([blob], filename, { type: 'image/png' }); } catch (_) {}
    cachedQrAsset = { key, blob, file, dataUrl, filename };
    return cachedQrAsset;
  }

  function paintShareDialog() {
    const s = currentRoomState();
    const link = buildInviteLink(s.room, s.relayUrl);
    if (!link) { if (shareDialog.open) shareDialog.close(); return; }
    $('vcRoomShareCode').textContent = '房號 ' + s.room;
    $('vcRoomShareUrl').textContent = link;
    $('vcRoomShareLine').href = lineShareUrl(s.room, link);
  }

  function openShareDialog() {
    const s = currentRoomState();
    if (!buildInviteLink(s.room, s.relayUrl)) return;
    setStatus('vcRoomShareStatus', '');
    paintShareDialog();
    if (!shareDialog.open) shareDialog.showModal();
  }

  function paintQrDialog() {
    const s = currentRoomState();
    const link = buildInviteLink(s.room, s.relayUrl);
    if (!link) { if (qrDialog.open) qrDialog.close(); return; }
    $('vcRoomQrBadge').textContent = '房號 ' + s.room;
    $('vcRoomQrShareImg').disabled = sharing;
    const host = $('vcRoomQrSvg');
    host.replaceChildren();
    if (root.VocabQR) {
      host.append(root.VocabQR.toSvg(link, {
        margin: 4,
        dark: '#060b20',
        light: '#ffffff',
        label: '加入房間 ' + s.room + ' QR Code'
      }));
      try { buildQrAsset(link, s.room); } catch (_) {}
    }
  }

  function openQrDialog() {
    const s = currentRoomState();
    if (!buildInviteLink(s.room, s.relayUrl)) return;
    setStatus('vcRoomQrStatus', '');
    paintQrDialog();
    if (!qrDialog.open) qrDialog.showModal();
    track('room_qr_open');
  }

  async function writeClipboardText(text) {
    if (root.navigator.clipboard && root.isSecureContext) {
      await root.navigator.clipboard.writeText(text);
      return true;
    }
    throw new Error('Clipboard unavailable');
  }

  async function copyWithFallback(text, statusId, successMsg, eventName) {
    const s = currentRoomState();
    if (!s.room) return false;
    try {
      await writeClipboardText(text);
      setStatus(statusId, successMsg);
      if (statusId === 'vcRoomInviteStatus') $('vcRoomInviteManual').hidden = true;
      notify(successMsg, 'success');
      if (eventName) track(eventName);
      return true;
    } catch (_) {
      let copied = false;
      const temp = doc.createElement('textarea');
      temp.value = text;
      temp.setAttribute('readonly', '');
      temp.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
      const mount = doc.querySelector('dialog[open]') || doc.body;
      mount.append(temp);
      temp.focus({ preventScroll: true });
      temp.select();
      try { copied = doc.execCommand('copy') === true; } catch (_) {}
      temp.remove();
      if (copied) {
        setStatus(statusId, successMsg);
        if (statusId === 'vcRoomInviteStatus') $('vcRoomInviteManual').hidden = true;
        notify(successMsg, 'success');
        if (eventName) track(eventName);
        return true;
      }
      if (statusId !== 'vcRoomInviteStatus') {
        if (shareDialog.open) shareDialog.close();
        if (qrDialog.open) qrDialog.close();
      }
      const field = $('vcRoomInviteManual');
      field.value = text;
      field.hidden = false;
      field.focus({ preventScroll: true });
      field.select();
      field.setSelectionRange(0, text.length);
      setStatus('vcRoomInviteStatus', '請長按或按 Ctrl+C 複製上方連結');
      return false;
    }
  }

  function triggerRoomShare() {
    const s = currentRoomState();
    const link = buildInviteLink(s.room, s.relayUrl);
    if (!link || sharing) return;
    if (typeof root.navigator.share !== 'function') {
      track('room_share_click', { channel: 'dialog' });
      openShareDialog();
      return;
    }
    const code = s.room;
    let job;
    try {
      job = root.navigator.share({
        title: 'VOCAB CLASH 單字對戰',
        text: `來和我對戰一場英文單字！房號：${code}`,
        url: link
      });
    } catch (error) {
      if (error?.name === 'AbortError') setStatus('vcRoomInviteStatus', '已取消分享');
      else openShareDialog();
      return;
    }
    sharing = true;
    syncInviteUI();
    Promise.resolve(job).then(() => {
      if (currentRoomState().room === code) {
        setStatus('vcRoomInviteStatus', '已完成分享');
        track('room_share_click', { channel: 'native' });
      }
    }).catch(error => {
      if (currentRoomState().room !== code) return;
      if (error?.name === 'AbortError') setStatus('vcRoomInviteStatus', '已取消分享');
      else openShareDialog();
    }).finally(() => {
      sharing = false;
      syncInviteUI();
    });
  }

  function downloadQrImage() {
    const s = currentRoomState();
    const link = buildInviteLink(s.room, s.relayUrl);
    if (!link || !root.VocabQR) return;
    try {
      const asset = buildQrAsset(link, s.room);
      const a = doc.createElement('a');
      a.href = asset.dataUrl;
      a.download = asset.filename;
      doc.body.append(a);
      a.click();
      a.remove();
      setStatus('vcRoomQrStatus', '已下載 QR Code 圖片');
      notify('已下載 QR Code 圖片', 'success');
      track('room_qr_download');
    } catch (_) {
      setStatus('vcRoomQrStatus', '無法產生 QR 圖片，請改用複製連結');
    }
  }

  async function fallbackShareQr(asset, code) {
    if (currentRoomState().room !== code) return;
    if (asset?.blob && root.navigator.clipboard?.write && typeof root.ClipboardItem === 'function') {
      try {
        await root.navigator.clipboard.write([new root.ClipboardItem({ 'image/png': asset.blob })]);
        if (currentRoomState().room === code) {
          setStatus('vcRoomQrStatus', '已複製 QR 圖片，可直接貼給朋友！');
          notify('已複製 QR 圖片', 'success');
          track('room_qr_share', { channel: 'clipboard' });
        }
        return;
      } catch (_) {}
    }
    if (currentRoomState().room === code) {
      setStatus('vcRoomQrStatus', '此瀏覽器不支援直接分享，請點「下載圖片」後傳給朋友');
    }
  }

  function shareQrImage() {
    const s = currentRoomState();
    const link = buildInviteLink(s.room, s.relayUrl);
    if (!link || sharing || !root.VocabQR) return;
    let asset;
    try { asset = buildQrAsset(link, s.room); } catch (_) {
      setStatus('vcRoomQrStatus', '無法產生 QR 圖片');
      return;
    }
    const code = s.room;
    if (typeof root.navigator.share === 'function') {
      let payload = null;
      const fullPayload = asset.file ? { files: [asset.file], title: 'VOCAB CLASH', text: `來和我對戰一場英文單字！房號：${code}` } : null;
      const fileOnly = asset.file ? { files: [asset.file] } : null;
      if (fullPayload && typeof root.navigator.canShare === 'function' && root.navigator.canShare(fullPayload)) payload = fullPayload;
      else if (fileOnly && typeof root.navigator.canShare === 'function' && root.navigator.canShare(fileOnly)) payload = fileOnly;
      else payload = { title: 'VOCAB CLASH', text: `來和我對戰一場英文單字！房號：${code}`, url: link };
      let job;
      try { job = root.navigator.share(payload); } catch (error) {
        if (error?.name === 'AbortError') setStatus('vcRoomQrStatus', '已取消分享');
        else fallbackShareQr(asset, code);
        return;
      }
      sharing = true;
      syncInviteUI();
      Promise.resolve(job).then(() => {
        if (currentRoomState().room !== code) return;
        setStatus('vcRoomQrStatus', '已分享 QR Code');
        track('room_qr_share', { channel: 'native' });
      }).catch(error => {
        if (currentRoomState().room !== code) return;
        if (error?.name === 'AbortError') setStatus('vcRoomQrStatus', '已取消分享');
        else fallbackShareQr(asset, code);
      }).finally(() => {
        sharing = false;
        syncInviteUI();
      });
      return;
    }
    fallbackShareQr(asset, code);
  }

  function syncInviteUI() {
    const s = currentRoomState();
    const active = s.view === 'waiting' && !s.isAi && validCode(s.room);
    if (!active && demoState && s.view !== 'waiting') demoState = null;
    invite.hidden = !active;
    if (lastRoomCode !== s.room) {
      lastRoomCode = s.room;
      setStatus('vcRoomInviteStatus', '');
      setStatus('vcRoomShareStatus', '');
      setStatus('vcRoomQrStatus', '');
      $('vcRoomInviteManual').hidden = true;
    }
    const hasLink = !!buildInviteLink(s.room, s.relayUrl);
    $('vcShareRoomBtn').disabled = !hasLink || sharing;
    $('vcShowRoomQrBtn').disabled = !hasLink;
    if (!active) {
      if (qrDialog.open) qrDialog.close();
      if (shareDialog.open) shareDialog.close();
      return;
    }
    if (qrDialog.open) paintQrDialog();
    if (shareDialog.open) paintShareDialog();
  }

  // Friend Quick-Join Modal
  let inviteRoomCode = '';
  let inviteLandTracked = false;
  function clearRoomQueryParam() {
    try {
      const u = new URL(root.location.href);
      if (!u.searchParams.has('room')) return;
      u.searchParams.delete('room');
      root.history.replaceState(null, '', u.pathname + (u.searchParams.toString() ? '?' + u.searchParams.toString() : '') + u.hash);
    } catch (_) {}
  }
  function openJoinInvite(code) {
    const normalized = String(code || '').normalize('NFKC').trim();
    clearRoomQueryParam();
    if (!validCode(normalized)) {
      notify('無效的房號連結，請確認 4 位數字房號', 'warn');
      return false;
    }
    if (doc.body.dataset.view !== 'lobby') return false;
    if (doc.querySelector('dialog[open]')) return false;
    inviteRoomCode = normalized;
    $('vcJoinInviteCode').textContent = normalized;
    $('vcInviteNickname').value = $('playerNameInput')?.value || '';
    if ($('joinRoomCodeInput')) $('joinRoomCodeInput').value = normalized;
    const relayWarn = $('vcJoinRelayWarn');
    if (relayWarn) {
      let host = '';
      try {
        const rp = new URLSearchParams(root.location.search).get('relay');
        if (rp) {
          const ru = new URL(rp);
          if (['ws:', 'wss:'].includes(ru.protocol)) host = ru.host;
        }
      } catch (_) {}
      if (host) {
        const s1 = doc.createElement('span');
        s1.className = 'vc-clause';
        s1.textContent = '⚠️ 此邀請連結指定外部中繼伺服器：';
        const s2 = doc.createElement('span');
        s2.className = 'vc-clause';
        s2.textContent = host + '，';
        const s3 = doc.createElement('span');
        s3.className = 'vc-clause';
        s3.textContent = '請確認房主可信後再加入。';
        relayWarn.replaceChildren(s1, s2, s3);
        relayWarn.hidden = false;
      } else {
        relayWarn.replaceChildren();
        relayWarn.hidden = true;
      }
    }
    joinDialog.showModal();
    $('vcInviteJoinBtn').focus({ preventScroll: true });
    if (!inviteLandTracked) { inviteLandTracked = true; track('invite_land'); }
    return true;
  }

  $('vcInviteJoinBtn').addEventListener('click', () => {
    const nick = $('vcInviteNickname').value.trim();
    if (nick && $('playerNameInput')) $('playerNameInput').value = nick;
    if ($('joinRoomCodeInput')) $('joinRoomCodeInput').value = inviteRoomCode;
    joinDialog.close();
    track('room_invite_join');
    if (typeof root.handleJoinRoom === 'function') root.handleJoinRoom();
  });
  $('vcInviteDismissBtn').addEventListener('click', () => joinDialog.close());
  $('vcInviteNickname').addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); $('vcInviteJoinBtn').click(); }
  });

  // Wire waiting-room & dialog buttons
  $('vcShareRoomBtn').addEventListener('click', triggerRoomShare);
  $('vcShowRoomQrBtn').addEventListener('click', openQrDialog);
  $('vcRoomInviteManual').addEventListener('click', e => e.target.select());

  $('vcRoomShareLine').addEventListener('click', () => track('room_share_click', { channel: 'line' }));
  $('vcRoomShareCopyMsg').addEventListener('click', () => {
    const s = currentRoomState();
    const link = buildInviteLink(s.room, s.relayUrl);
    if (link) copyWithFallback(inviteMessage(s.room, link), 'vcRoomShareStatus', '已複製邀請訊息！', 'room_copy_message');
  });
  $('vcRoomQrShareImg').addEventListener('click', shareQrImage);
  $('vcRoomQrDownload').addEventListener('click', downloadQrImage);

  // React to room/view changes
  root.addEventListener('vocab-waiting-updated', syncInviteUI);
  new MutationObserver(syncInviteUI).observe(doc.body, { attributes: true, attributeFilter: ['data-view'] });
  if ($('displayRoomCode')) {
    new MutationObserver(syncInviteUI).observe($('displayRoomCode'), { childList: true, characterData: true, subtree: true });
  }

  function whenSplashDone(callback) {
    if (!doc.documentElement.hasAttribute('data-vc-splash')) {
      setTimeout(callback, 60);
      return;
    }
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      obs.disconnect();
      clearTimeout(timer);
      setTimeout(callback, 80);
    };
    const obs = new MutationObserver(() => {
      if (!doc.documentElement.hasAttribute('data-vc-splash')) finish();
    });
    obs.observe(doc.documentElement, { attributes: true, attributeFilter: ['data-vc-splash'] });
    const timer = setTimeout(finish, 1800);
  }

  // Handle ?room=XXXX quick-join invitation & local-only ?vc-demo-waiting=1 preview
  const params = new URLSearchParams(root.location.search);
  if (isLocalHost() && params.get('vc-demo-waiting') === '1') {
    whenSplashDone(() => {
      demoState = {
        room: '2468',
        role: 'p1',
        phase: 'waiting',
        view: 'waiting',
        guestConnected: false,
        relayUrl: '',
        isAi: false
      };
      const lobby = $('viewLobby');
      const waiting = $('viewWaiting');
      if (lobby) lobby.classList.add('hidden');
      if (waiting) waiting.classList.remove('hidden');
      doc.body.dataset.view = 'waiting';
      if ($('displayRoomCode')) $('displayRoomCode').textContent = '2468';
      if ($('waitHostRole')) $('waitHostRole').textContent = '你（房主）';
      if ($('waitHostName')) $('waitHostName').textContent = $('playerNameInput')?.value || 'Player';
      if ($('waitHostStatus')) $('waitHostStatus').textContent = '✓ 已連線';
      if ($('waitGuestRole')) $('waitGuestRole').textContent = '好友';
      if ($('waitGuestName')) $('waitGuestName').textContent = '等待好友加入…';
      if ($('waitGuestStatus')) $('waitGuestStatus').textContent = '等待中';
      if ($('waitingQuestionRange')) $('waitingQuestionRange').textContent = '題庫範圍：基礎＋中階（測試預覽版面）';
      if ($('waitingTransport')) $('waitingTransport').textContent = '測試預覽模式：點下方按鈕測試分享與 QR Code';
      if ($('startGameBtn')) {
        $('startGameBtn').disabled = true;
        $('startGameBtn').textContent = '等待好友加入…';
      }
      syncInviteUI();
    });
  } else if (params.has('room')) {
    whenSplashDone(() => {
      if (handledInvite) return;
      handledInvite = true;
      openJoinInvite(params.get('room'));
    });
  }

  root.VocabRoomInvite = Object.freeze({
    buildInviteLink,
    openQrDialog,
    openShareDialog,
    openJoinInvite,
    sync: syncInviteUI
  });

  syncInviteUI();
})(typeof globalThis !== 'undefined' ? globalThis : this);
