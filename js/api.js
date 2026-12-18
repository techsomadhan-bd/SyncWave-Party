/* SyncWave-Party | js/api.js | Cloudflare Worker client + Guest Profile + PeerJS fallback */
(function (global) {
  'use strict';

  const BASE_URL = 'https://syncwave-party-api.tatechsomadhan-ai-hub.workers.dev';
  const TIMEOUT_MS = 8000;
  const HEARTBEAT_MS = 30000;
  const OFFLINE_RETRY_MS = 30000;
  const PROFILE_KEY = 'syncwave_guest_profile_v1';
  const SESSION_KEY = 'syncwave_active_party_v1';
  const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

  const ROUTES = {
    health: () => '/api/health',
    publicParties: () => '/api/parties/public',
    create: () => '/api/parties',
    lookup: (code) => '/api/parties/lookup?code=' + encodeURIComponent(code),
    preview: (id) => '/api/parties/' + encodeURIComponent(id) + '/preview',
    join: (id) => '/api/parties/' + encodeURIComponent(id) + '/join',
    settings: (id) => '/api/parties/' + encodeURIComponent(id) + '/settings',
    heartbeat: (id) => '/api/parties/' + encodeURIComponent(id) + '/heartbeat',
    leave: (id) => '/api/parties/' + encodeURIComponent(id) + '/leave'
  };

  const ADJECTIVES = ['Neon', 'Cosmic', 'Turbo', 'Sonic', 'Lunar', 'Electric', 'Groovy', 'Velvet', 'Pixel', 'Solar', 'Funky', 'Hyper', 'Crystal', 'Midnight', 'Atomic', 'Blazing', 'Chill', 'Retro'];
  const NOUNS = ['Panda', 'Falcon', 'Wave', 'Tiger', 'Comet', 'Phoenix', 'Beat', 'Otter', 'Rocket', 'Wolf', 'Echo', 'Dragon', 'Vibe', 'Fox', 'Pulse', 'Koala', 'Raven', 'Nova'];
  const COLORS = ['#FF3B6B', '#FF8A3D', '#FFC93C', '#3DDC97', '#2EC4F1', '#5B8CFF', '#9B6BFF', '#E056FD', '#00D2A8', '#FF6B6B'];

  const listeners = {};
  let online = null;          // null = unknown
  let lastFailAt = 0;
  let heartbeatTimer = null;
  let activeParty = null;     // { id, code, mode: 'backend'|'peer', isHost }
  let profile = null;

  /* ---------- tiny utils ---------- */
  const rand = (arr) => arr[Math.floor(Math.random() * arr.length)];

  function uuid() {
    try {
      if (global.crypto && typeof global.crypto.randomUUID === 'function') return global.crypto.randomUUID();
    } catch (e) { /* ignore */ }
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0;
      return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
    });
  }

  function lsGet(key) {
    try { return JSON.parse(global.localStorage.getItem(key)); } catch (e) { return null; }
  }
  function lsSet(key, val) {
    try { global.localStorage.setItem(key, JSON.stringify(val)); } catch (e) { /* storage unavailable */ }
  }
  function lsDel(key) {
    try { global.localStorage.removeItem(key); } catch (e) { /* ignore */ }
  }

  function emit(evt, payload) {
    (listeners[evt] || []).slice().forEach((fn) => {
      try { fn(payload); } catch (e) { console.error('[SyncAPI] listener error', e); }
    });
  }
  function on(evt, fn) {
    (listeners[evt] = listeners[evt] || []).push(fn);
    return () => off(evt, fn);
  }
  function off(evt, fn) {
    listeners[evt] = (listeners[evt] || []).filter((f) => f !== fn);
  }

  function generateCode(len) {
    let out = '';
    const n = len || 6;
    for (let i = 0; i < n; i++) out += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
    return out;
  }
  const normalizeCode = (c) => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const peerIdFromCode = (code) => 'syncwave-' + normalizeCode(code).toLowerCase();

  /* ---------- guest profile ---------- */
  function generateNickname() {
    return rand(ADJECTIVES) + rand(NOUNS) + Math.floor(Math.random() * 90 + 10);
  }

  function sanitizeName(name) {
    return String(name == null ? '' : name).replace(/[\u0000-\u001F\u007F<>]/g, '').trim().slice(0, 24);
  }

  function loadProfile() {
    const p = lsGet(PROFILE_KEY);
    if (p && p.id && p.name && p.color) {
      profile = p;
    } else {
      profile = {
        id: uuid(),
        name: generateNickname(),
        color: rand(COLORS),
        createdAt: Date.now()
      };
      lsSet(PROFILE_KEY, profile);
    }
    return profile;
  }

  function getProfile() {
    return profile || loadProfile();
  }

  function updateProfile(patch) {
    const p = getProfile();
    if (patch && patch.name !== undefined) {
      const n = sanitizeName(patch.name);
      if (n) p.name = n;
    }
    if (patch && typeof patch.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(patch.color)) p.color = patch.color;
    lsSet(PROFILE_KEY, p);
    emit('profile', p);
    return p;
  }

  const setName = (name) => updateProfile({ name });
  const setAvatarColor = (color) => updateProfile({ color });
  const randomizeIdentity = () => updateProfile({ name: generateNickname(), color: rand(COLORS) });

  function publicProfile() {
    const p = getProfile();
    return { id: p.id, name: p.name, color: p.color };
  }

  /* ---------- HTTP core ---------- */
  function setOnline(state) {
    if (online !== state) {
      online = state;
      emit('mode', { online: state, mode: state ? 'backend' : 'peer' });
    }
    if (!state) lastFailAt = Date.now();
  }

  async function request(method, path, body, opts) {
    opts = opts || {};
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), opts.timeout || TIMEOUT_MS) : null;
    try {
      const headers = { Accept: 'application/json', 'X-Guest-Id': getProfile().id };
      if (body !== undefined) headers['Content-Type'] = 'application/json';
      const res = await fetch(BASE_URL + path, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: ctrl ? ctrl.signal : undefined,
        keepalive: !!opts.keepalive,
        mode: 'cors',
        credentials: 'omit'
      });
      let data = null;
      const text = await res.text();
      if (text) { try { data = JSON.parse(text); } catch (e) { data = { raw: text }; } }
      if (res.status >= 500) {
        setOnline(false);
        return { ok: false, offline: true, status: res.status, error: (data && data.error) || 'Server error', data };
      }
      setOnline(true);
      return {
        ok: res.ok,
        offline: false,
        status: res.status,
        data,
        error: res.ok ? null : (data && (data.error || data.message)) || 'Request failed (' + res.status + ')'
      };
    } catch (err) {
      setOnline(false);
      return { ok: false, offline: true, status: 0, error: err && err.name === 'AbortError' ? 'Request timed out' : 'Network unreachable', data: null };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  function shouldTryBackend() {
    if (online !== false) return true;
    return Date.now() - lastFailAt > OFFLINE_RETRY_MS;
  }

  async function checkHealth() {
    const r = await request('GET', ROUTES.health(), undefined, { timeout: 5000 });
    return r.ok;
  }

  const isOnline = () => online === true;
  const getMode = () => (online === false ? 'peer' : 'backend');

  /* ---------- normalizers ---------- */
  function normalizeSettings(s) {
    s = s || {};
    return {
      visibility: s.visibility === 'public' ? 'public' : 'private',
      codeEnabled: s.codeEnabled !== false,
      linkEnabled: s.linkEnabled !== false,
      qrEnabled: s.qrEnabled !== false,
      locked: !!s.locked,
      requireApproval: !!s.requireApproval
    };
  }

  function normalizeParty(p) {
    p = p || {};
    const code = normalizeCode(p.code);
    return Object.assign({}, p, {
      id: p.id || p.partyId || code,
      code,
      name: p.name || 'Watch Party',
      hostName: p.hostName || (p.host && p.host.name) || '',
      peerId: p.peerId || peerIdFromCode(code),
      memberCount: Number(p.memberCount || p.members || 0),
      settings: normalizeSettings(p.settings)
    });
  }

  function fallbackResult(extra) {
    return Object.assign({ ok: false, offline: true, fallback: true, mode: 'peer' }, extra || {});
  }

  /* ---------- sharing helpers ---------- */
  function buildJoinLink(code) {
    try {
      const u = new URL(global.location.href);
      u.search = '';
      u.hash = '';
      u.searchParams.set('join', normalizeCode(code));
      return u.toString();
    } catch (e) {
      return '?join=' + normalizeCode(code);
    }
  }

  function getJoinCodeFromURL() {
    try {
      const c = new URLSearchParams(global.location.search).get('join');
      return c ? normalizeCode(c) : null;
    } catch (e) { return null; }
  }

  /* ---------- active party / heartbeat ---------- */
  function setActive(p) {
    activeParty = p;
    if (p) lsSet(SESSION_KEY, p); else lsDel(SESSION_KEY);
  }

  const getActiveParty = () => activeParty || lsGet(SESSION_KEY);

  function stopHeartbeat() {
    if (heartbeatTimer) { clearInterval(heartbeatTimer); heartbeatTimer = null; }
  }

  function startHeartbeat() {
    stopHeartbeat();
    if (!activeParty || activeParty.mode !== 'backend') return;
    heartbeatTimer = setInterval(() => { sendPresenceHeartbeat(); }, HEARTBEAT_MS);
  }

  async function sendPresenceHeartbeat(extra) {
    const p = activeParty;
    if (!p || p.mode !== 'backend') return { ok: false, skipped: true };
    if (!shouldTryBackend()) return fallbackResult({ skipped: true });
    const r = await request('POST', ROUTES.heartbeat(p.id), Object.assign({ user: publicProfile(), ts: Date.now() }, extra || {}));
    if (r.ok) emit('heartbeat', r.data);
    return r;
  }

  /* ---------- API methods ---------- */
  async function fetchPublicParties() {
    if (!shouldTryBackend()) return fallbackResult({ parties: [] });
    const r = await request('GET', ROUTES.publicParties());
    if (!r.ok) return Object.assign(r, { parties: [], fallback: r.offline });
    const list = Array.isArray(r.data) ? r.data : (r.data && (r.data.parties || r.data.items)) || [];
    return { ok: true, offline: false, mode: 'backend', parties: list.map(normalizeParty) };
  }

  async function createBackendParty(opts) {
    opts = opts || {};
    const settings = normalizeSettings(opts.settings);
    const name = sanitizeName(opts.name) || (getProfile().name + "'s Party");
    const payload = {
      name,
      host: publicProfile(),
      peerId: opts.peerId || null,
      settings,
      meta: opts.meta || {}
    };

    if (shouldTryBackend()) {
      const r = await request('POST', ROUTES.create(), payload);
      if (r.ok && r.data) {
        const raw = r.data.party || r.data;
        const party = normalizeParty(Object.assign({ name, settings }, raw));
        setActive({ id: party.id, code: party.code, mode: 'backend', isHost: true });
        startHeartbeat();
        return { ok: true, mode: 'backend', offline: false, party };
      }
      if (!r.offline) return r; // real API error (validation etc.)
    }

    // Fallback: pure PeerJS mode
    const code = generateCode(6);
    const party = normalizeParty({ id: code, code, name, hostName: getProfile().name, settings, peerId: opts.peerId || peerIdFromCode(code), memberCount: 1 });
    setActive({ id: party.id, code, mode: 'peer', isHost: true });
    return { ok: true, mode: 'peer', offline: true, fallback: true, party };
  }

  async function lookupPartyCode(code) {
    code = normalizeCode(code);
    if (code.length < 4) return { ok: false, error: 'Invalid party code', status: 400 };
    if (shouldTryBackend()) {
      const r = await request('GET', ROUTES.lookup(code));
      if (r.ok && r.data) {
        return { ok: true, mode: 'backend', party: normalizeParty(r.data.party || r.data) };
      }
      if (!r.offline) return r;
    }
    // Fallback: code maps directly to a PeerJS id
    return fallbackResult({ ok: true, party: normalizeParty({ id: code, code, peerId: peerIdFromCode(code) }) });
  }

  async function previewParty(id) {
    if (!id) return { ok: false, error: 'Missing party id' };
    if (!shouldTryBackend()) return fallbackResult();
    const r = await request('GET', ROUTES.preview(id));
    if (r.ok && r.data) return { ok: true, mode: 'backend', party: normalizeParty(r.data.party || r.data) };
    return r;
  }

  async function joinBackendParty(idOrCode, opts) {
    opts = opts || {};
    const raw = String(idOrCode || '');
    if (!raw) return { ok: false, error: 'Missing party id or code' };

    if (shouldTryBackend()) {
      const r = await request('POST', ROUTES.join(raw), { user: publicProfile(), code: normalizeCode(opts.code || raw), via: opts.via || 'code' });
      if (r.ok && r.data) {
        const party = normalizeParty(r.data.party || r.data);
        const status = r.data.status || (party.settings.requireApproval ? 'pending' : 'joined');
        if (status === 'joined' || status === 'approved') {
          setActive({ id: party.id, code: party.code, mode: 'backend', isHost: false });
          startHeartbeat();
        }
        return { ok: true, mode: 'backend', status, party };
      }
      if (!r.offline) {
        if (r.status === 423 || r.status === 403) r.locked = true;
        return r;
      }
    }

    const code = normalizeCode(opts.code || raw);
    const party = normalizeParty({ id: code, code, peerId: peerIdFromCode(code) });
    setActive({ id: party.id, code, mode: 'peer', isHost: false });
    return { ok: true, mode: 'peer', offline: true, fallback: true, status: 'joined', party };
  }

  async function updateBackendSettings(partyId, patch) {
    const id = partyId || (getActiveParty() || {}).id;
    if (!id) return { ok: false, error: 'No active party' };
    const clean = {};
    if (patch) {
      if (patch.visibility !== undefined) clean.visibility = patch.visibility === 'public' ? 'public' : 'private';
      ['codeEnabled', 'linkEnabled', 'qrEnabled', 'locked', 'requireApproval'].forEach((k) => {
        if (patch[k] !== undefined) clean[k] = !!patch[k];
      });
    }
    const act = getActiveParty();
    if (act && act.mode === 'peer') return fallbackResult({ ok: true, settings: normalizeSettings(clean) });
    if (!shouldTryBackend()) return fallbackResult({ ok: true, settings: normalizeSettings(clean) });
    const r = await request('PATCH', ROUTES.settings(id), { user: publicProfile(), settings: clean });
    if (r.ok) return { ok: true, mode: 'backend', settings: normalizeSettings((r.data && (r.data.settings || r.data)) || clean) };
    if (r.offline) return fallbackResult({ ok: true, settings: normalizeSettings(clean) });
    return r;
  }

  async function leaveBackendParty(partyId, opts) {
    const act = getActiveParty();
    const id = partyId || (act && act.id);
    stopHeartbeat();
    setActive(null);
    if (!id || (act && act.mode === 'peer')) return { ok: true, mode: 'peer' };
    if (!shouldTryBackend()) return fallbackResult({ ok: true });
    const r = await request('POST', ROUTES.leave(id), { user: publicProfile(), ended: !!(opts && opts.endParty) }, { keepalive: true, timeout: 4000 });
    return r.ok ? r : fallbackResult({ ok: true });
  }

  /* ---------- lifecycle ---------- */
  function bestEffortLeave() {
    const act = getActiveParty();
    if (!act || act.mode !== 'backend') return;
    try {
      const url = BASE_URL + ROUTES.leave(act.id);
      const blob = new Blob([JSON.stringify({ user: publicProfile() })], { type: 'application/json' });
      if (!(navigator.sendBeacon && navigator.sendBeacon(url, blob))) {
        fetch(url, { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json', 'X-Guest-Id': getProfile().id }, body: JSON.stringify({ user: publicProfile() }) }).catch(() => {});
      }
    } catch (e) { /* ignore */ }
  }

  function init() {
    loadProfile();
    const saved = lsGet(SESSION_KEY);
    if (saved && saved.mode === 'backend') { activeParty = saved; startHeartbeat(); }
    else if (saved) { activeParty = saved; }
    checkHealth();
    global.addEventListener('online', () => { lastFailAt = 0; checkHealth(); });
    global.addEventListener('offline', () => setOnline(false));
    global.addEventListener('pagehide', bestEffortLeave);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && activeParty && activeParty.mode === 'backend') sendPresenceHeartbeat();
    });
  }

  /* ---------- public namespace ---------- */
  global.SyncAPI = Object.freeze({
    BASE_URL,
    HEARTBEAT_MS,
    // profile
    getProfile, updateProfile, setName, setAvatarColor, randomizeIdentity, generateNickname,
    // worker API
    fetchPublicParties, createBackendParty, lookupPartyCode, previewParty,
    joinBackendParty, updateBackendSettings, sendPresenceHeartbeat, leaveBackendParty,
    // state & helpers
    checkHealth, isOnline, getMode, getActiveParty,
    startHeartbeat, stopHeartbeat,
    buildJoinLink, getJoinCodeFromURL, peerIdFromCode, normalizeCode, generateCode,
    on, off
  });

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})(window);
