/*!
 * SyncWave-Party :: js/webrtc.js
 * PeerJS mesh, live calls, party chat, reactions, P2P file transfer,
 * Owner/Admin permissions and host migration.  Exposes window.SyncRTC
 */
(function (global) {
  'use strict';
  if (global.SyncRTC && global.SyncRTC.__loaded) return;

  const VERSION = '1.0.0';
  const ROLES = ['owner', 'admin', 'member'];
  const DEFAULT_SETTINGS = {
    requireApproval: true,
    memberCanPlay: false,
    memberCanSeek: false,
    memberCanQueue: true,
    memberCanShare: false,
    memberCanChat: true,
    memberCanReact: true
  };
  const SKEYS = Object.keys(DEFAULT_SETTINGS);
  const CFG = {
    debug: false,
    peerJsUrl: 'https://unpkg.com/peerjs@1.5.4/dist/peerjs.min.js',
    iceServers: [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
      { urls: 'stun:stun2.l.google.com:19302' },
      { urls: 'stun:stun.cloudflare.com:3478' }
    ],
    peerOptions: {},            // { host, port, path, secure, key, config } overrides
    maxMembers: 8,
    maxVideoPeers: 4,           // peers beyond this receive audio only
    chunkSize: 15 * 1024,
    autoAcceptBytes: 8 * 1024 * 1024,
    maxFileBytes: 0,            // 0 = automatic (device memory based)
    heartbeatMs: 5000,
    deadAfterMs: 16000,
    joinTimeoutMs: 15000,
    approvalTimeoutMs: 90000,
    chatHistory: 200,
    reactions: ['❤️', '🔥', '😂', '👏', '🎉']
  };

  /* ------------------------------------------------------------------ utils */
  const log = function () { if (CFG.debug) console.log.apply(console, ['[SyncRTC]'].concat([].slice.call(arguments))); };
  const now = () => Date.now();
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const isObj = o => o !== null && typeof o === 'object';
  const clip = (s, n) => String(s == null ? '' : s).slice(0, n);
  const cleanName = s => clip(s, 32).replace(/[\u0000-\u001f<>]/g, '').trim() || 'Guest';
  const cleanId = s => String(s || '').toLowerCase().replace(/[^a-z0-9_-]/g, '').replace(/^[-_]+|[-_]+$/g, '').slice(0, 40);
  const safeName = s => (clip(s, 120).replace(/[\\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/^\.+/, '').trim() || 'file').slice(0, 100);
  const safeMime = s => (/^[a-z]+\/[a-z0-9.+-]+$/i.test(String(s || '')) ? String(s).slice(0, 80) : 'application/octet-stream');
  function rid(n) {
    const a = new Uint8Array(n || 8);
    if (global.crypto && global.crypto.getRandomValues) global.crypto.getRandomValues(a);
    else for (let i = 0; i < a.length; i++) a[i] = Math.floor(Math.random() * 256);
    return Array.from(a, b => ('0' + b.toString(16)).slice(-2)).join('');
  }
  function stableUid() {
    try {
      let u = global.localStorage.getItem('syncrtc_uid');
      if (!u) { u = 'u' + rid(8); global.localStorage.setItem('syncrtc_uid', u); }
      return u;
    } catch (_) { return 'u' + rid(8); }
  }
  function err(code, msg) { const e = new Error(msg || code); e.code = code; return e; }
  function safeJSON(v) {
    try { const s = JSON.stringify(v === undefined ? null : v); return s.length > 16000 ? null : JSON.parse(s); }
    catch (_) { return null; }
  }
  function escapeHTML(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  /* ---------------------------------------------------------------- emitter */
  const L = {};
  function on(ev, fn) { (L[ev] = L[ev] || []).push(fn); return () => off(ev, fn); }
  function off(ev, fn) { if (!L[ev]) return; L[ev] = fn ? L[ev].filter(f => f !== fn) : []; }
  function once(ev, fn) { const un = on(ev, d => { un(); fn(d); }); return un; }
  function emit(ev, data) {
    (L[ev] || []).slice().forEach(f => { try { f(data); } catch (e) { console.error('[SyncRTC] listener', ev, e); } });
    (L['*'] || []).slice().forEach(f => { try { f(ev, data); } catch (e) { console.error('[SyncRTC] listener *', e); } });
    if (ev === 'error' && !(L.error || []).length) console.warn('[SyncRTC] error', data);
  }
  const listenerCount = ev => (L[ev] || []).length;
  function fail(e) { emit('error', { code: e.code || 'error', message: e.message }); return e; }

  /* ------------------------------------------------------------------ state */
  const ID = { uid: stableUid(), name: 'Guest' };
  let JP = null; // pending join/create promise {res, rej}
  const F = { out: new Map(), inc: new Map(), got: [] };

  function freshState() {
    return {
      status: 'idle', peer: null, lobby: null, myId: null, roomId: null, role: 'member',
      joined: false, joining: false, leaving: false, kicked: false, rebuilding: false, rejoining: false,
      joinTarget: null, joinTimer: null, joinTry: 0, sigTimer: null, hb: null,
      hostId: null, epoch: 0, rev: 0, ownerUid: null,
      settings: Object.assign({}, DEFAULT_SETTINGS), roles: {}, banned: new Set(),
      members: new Map(), conns: new Map(), pending: new Map(), rc: new Map(), dialing: new Map(),
      mstate: new Map(), rtt: new Map(), migrating: null,
      chat: [], seen: new Set(), seenQ: [], rates: new Map(), stateProvider: null, lastSync: 0,
      media: { stream: null, out: new Map(), inc: new Map(), remote: new Map(), mic: true, camMuted: false, audioOnly: true, facing: 'user' }
    };
  }
  let S = freshState();

  const roomPeerId = r => 'sw-' + r;
  const isHost = () => S.joined && S.hostId === S.myId;
  const roleOf = id => { const m = S.members.get(id); return m ? m.role : null; };
  const rankCmp = (a, b) => {
    const rk = { owner: 0, admin: 1, member: 2 };
    return (rk[a.role] - rk[b.role]) || (a.joinedAt - b.joinedAt) || (a.id < b.id ? -1 : 1);
  };
  function setStatus(s) { if (S.status !== s) { S.status = s; emit('status', { status: s }); } }
  function rate(key, limit, win) {
    const t = now(); let a = (S.rates.get(key) || []).filter(x => t - x < win);
    if (a.length >= limit) { S.rates.set(key, a); return false; }
    a.push(t); S.rates.set(key, a); return true;
  }
  function remember(id) {
    S.seen.add(id); S.seenQ.push(id);
    if (S.seenQ.length > 600) S.seen.delete(S.seenQ.shift());
  }

  /* ------------------------------------------------------------ permissions */
  function permit(role, action) {
    if (!role) return false;
    if (role === 'owner') return true;
    const st = S.settings, adm = role === 'admin';
    switch (action) {
      case 'play': return adm || st.memberCanPlay;
      case 'seek': return adm || st.memberCanSeek;
      case 'queue': return adm || st.memberCanQueue;
      case 'fileShare': return adm || st.memberCanShare;
      case 'chat': return adm || st.memberCanChat !== false;
      case 'react': return adm || st.memberCanReact !== false;
      case 'approve': case 'kick': return adm;
      default: return false; // 'manage' (roles, settings, transfer) is owner only
    }
  }
  const can = (action, id) => permit(roleOf(id || S.myId), action);
  const canKick = (actor, target) => actor === 'owner' ? target !== 'owner' : (actor === 'admin' && target === 'member');

  /* -------------------------------------------------------------- messaging */
  function sendRaw(conn, msg) {
    try { if (conn && conn.open) { conn.send(msg); return true; } } catch (e) { log('send fail', e); }
    return false;
  }
  function sendTo(id, msg) { return sendRaw(S.conns.get(id), msg); }
  function broadcast(msg, except) {
    S.conns.forEach((c, id) => { if (id !== except && S.members.has(id)) sendRaw(c, msg); });
  }
  function broadcastAdmins(msg) {
    S.members.forEach((m, id) => { if (m.role === 'admin' && id !== S.myId) sendTo(id, msg); });
  }

  /* ---------------------------------------------------------------- PeerJS */
  function loadPeerJS() {
    return new Promise((res, rej) => {
      if (global.Peer) return res(global.Peer);
      const s = document.createElement('script');
      s.src = CFG.peerJsUrl; s.async = true;
      s.onload = () => global.Peer ? res(global.Peer) : rej(err('peerjs-missing', 'PeerJS did not load'));
      s.onerror = () => rej(err('peerjs-load', 'Could not load PeerJS (offline?)'));
      document.head.appendChild(s);
    });
  }
  function peerOpts() {
    return Object.assign({
      debug: CFG.debug ? 2 : 0,
      config: { iceServers: CFG.iceServers, iceCandidatePoolSize: 2, sdpSemantics: 'unified-plan' }
    }, CFG.peerOptions || {});
  }
  function openPeer(id) {
    return new Promise((resolve, reject) => {
      let done = false, p;
      try { p = id ? new global.Peer(id, peerOpts()) : new global.Peer(peerOpts()); }
      catch (e) { return reject(err('peer-init', e.message)); }
      const to = setTimeout(() => {
        if (done) return; done = true;
        try { p.destroy(); } catch (_) { }
        reject(err('signal-timeout', 'Signaling server unreachable'));
      }, 15000);
      p.on('open', () => { if (done) return; done = true; clearTimeout(to); resolve(p); });
      p.on('error', e => {
        if (!done) {
          done = true; clearTimeout(to);
          try { p.destroy(); } catch (_) { }
          reject(err(e && e.type === 'unavailable-id' ? 'room-exists' : ((e && e.type) || 'peer-error'), e && e.message));
        } else onPeerError(e, p);
      });
    });
  }
  function wirePeer(p) {
    p.on('connection', c => { c._init = c.peer; c._lobby = false; wireConn(c); });
    p.on('call', onCall);
    p.on('open', () => { if (p === S.peer && !S.leaving) { setStatus(S.joined ? 'online' : S.status); clearTimeout(S.sigTimer); } });
    p.on('disconnected', () => { if (p === S.peer && !S.leaving) { setStatus('reconnecting'); scheduleSigReconnect(0); } });
    p.on('close', () => { if (p === S.peer && !S.leaving) rebuildPeer(0); });
  }
  function onPeerError(e, p) {
    if (p !== S.peer) return;
    const t = e && e.type; log('peer error', t, e && e.message);
    if (t === 'peer-unavailable') {
      if (S.joining) {
        if (S.joinTry < 3) { S.joinTry++; setTimeout(attemptJoin, 3000); } else failJoin('room-not-found');
      }
      return;
    }
    if (['network', 'server-error', 'socket-error', 'socket-closed'].indexOf(t) >= 0) { if (p.disconnected) scheduleSigReconnect(0); return; }
    if (t === 'webrtc' || t === 'disconnected') return;
    emit('error', { code: t || 'peer-error', message: e && e.message });
  }
  function scheduleSigReconnect(n) {
    clearTimeout(S.sigTimer);
    S.sigTimer = setTimeout(() => {
      const p = S.peer; if (!p || S.leaving) return;
      if (p.destroyed) { rebuildPeer(0); return; }
      if (!p.disconnected) { setStatus(S.joined ? 'online' : S.status); return; }
      try { p.reconnect(); } catch (e) { log('reconnect err', e); }
      S.sigTimer = setTimeout(() => { if (S.peer && S.peer.disconnected && !S.leaving) scheduleSigReconnect(n + 1); }, 4000);
    }, Math.min(1000 * Math.pow(2, n), 15000));
  }
  async function rebuildPeer(n) {
    if (S.leaving || !S.myId) return;
    if (S.rebuilding && n === 0) return;
    S.rebuilding = true; setStatus('reconnecting');
    try {
      const old = S.peer; try { old && old.destroy(); } catch (_) { }
      const p = await openPeer(S.myId);
      if (S.leaving) { try { p.destroy(); } catch (_) { } return; }
      S.peer = p; wirePeer(p); S.rebuilding = false;
      S.media.out.clear(); S.media.inc.clear();
      setStatus(S.joined ? 'online' : S.status);
      S.members.forEach((m, id) => { if (id !== S.myId) ensureLink(id); });
      if (isHost() && S.myId !== roomPeerId(S.roomId)) claimLobby(0);
    } catch (e) {
      if (S.leaving) return;
      setTimeout(() => rebuildPeer(n + 1), Math.min(1500 * Math.pow(2, n), 20000));
    }
  }
  function claimLobby(attempt) {
    if (!global.Peer || S.lobby || !S.roomId || S.myId === roomPeerId(S.roomId) || !isHost()) return;
    const p = new global.Peer(roomPeerId(S.roomId), peerOpts());
    p.on('open', () => { if (isHost() && !S.lobby) S.lobby = p; else try { p.destroy(); } catch (_) { } });
    p.on('connection', c => { c._init = c.peer; c._lobby = true; wireConn(c); });
    p.on('error', e => {
      try { p.destroy(); } catch (_) { }
      if (e && e.type === 'unavailable-id' && attempt < 12 && isHost() && !S.leaving) setTimeout(() => claimLobby(attempt + 1), 4000 + attempt * 1000);
    });
  }
  function releaseLobby() { try { S.lobby && S.lobby.destroy(); } catch (_) { } S.lobby = null; }

  /* ------------------------------------------------------------ connections */
  const OPEN_TYPES = new Set(['hello', 'ping', 'pong', 'join-request', 'join-approved', 'join-denied', 'join-redirect', 'join-wait', 'bye']);
  const H = {};

  function connectTo(id) {
    if (!S.peer || S.peer.destroyed || !id || id === S.myId) return null;
    const ex = S.conns.get(id); if (ex && ex.open) return ex;
    if (S.dialing.has(id)) return null;
    S.dialing.set(id, setTimeout(() => S.dialing.delete(id), 6000));
    let conn;
    try { conn = S.peer.connect(id, { reliable: true, serialization: 'binary' }); } catch (e) { S.dialing.delete(id); return null; }
    if (!conn) return null;
    conn._init = S.myId; conn._lobby = false; wireConn(conn);
    return conn;
  }
  function wireConn(conn) {
    conn.on('open', () => onConnOpen(conn));
    conn.on('data', d => onData(conn, d));
    conn.on('close', () => onConnClose(conn));
    conn.on('error', e => log('conn error', conn.peer, e));
    if (conn.open) onConnOpen(conn);
  }
  function helloMsg() { return { t: 'hello', uid: ID.uid, m: mediaState(), v: 1 }; }
  function onConnOpen(conn) {
    if (conn._opened) return; conn._opened = true;
    const id = conn.peer;
    clearTimeout(S.dialing.get(id)); S.dialing.delete(id);
    conn._seen = now();
    if (conn._lobby) return;
    const ex = S.conns.get(id);
    if (ex && ex !== conn && ex.open) {
      const min = S.myId < id ? S.myId : id;
      const keep = ex._init === min ? ex : conn;
      if (keep === ex) { conn._dup = true; try { conn.close(); } catch (_) { } return; }
      ex._dup = true; try { ex.close(); } catch (_) { }
    }
    S.conns.set(id, conn);
    sendRaw(conn, helloMsg());
    clearReconnect(id);
    if (S.joining && id === S.joinTarget) sendJoinRequest(conn);
    if (S.members.has(id) && S.media.stream && !S.media.out.has(id)) callPeer(id);
  }
  function onConnClose(conn) {
    const id = conn.peer;
    const pd = S.pending.get(id);
    if (pd && pd.conn === conn) dropPending(id);
    if (conn._lobby || conn._dup) return;
    if (S.conns.get(id) !== conn) return;
    S.conns.delete(id);
    if (S.leaving || conn._bye) return;
    handleLoss(id);
  }
  function onData(conn, d) {
    if (!isObj(d) || typeof d.t !== 'string') return;
    const id = conn.peer; conn._seen = now();
    if (conn._lobby && d.t !== 'join-request' && d.t !== 'ping') return;
    if (!OPEN_TYPES.has(d.t) && !S.members.has(id)) return;
    const h = H[d.t];
    if (h) { try { h(conn, d, id); } catch (e) { console.error('[SyncRTC] handler', d.t, e); } }
  }
  function clearReconnect(id) { const t = S.rc.get(id); if (t) clearTimeout(t); S.rc.delete(id); }
  function handleLoss(id) {
    if (!S.members.has(id)) return;
    emit('peer-lost', { id });
    if (id === S.hostId && !isHost()) reconnectPeer(id, 4, () => onHostLost(id));
    else if (isHost()) reconnectPeer(id, 3, () => removeMember(id, 'timeout'));
    else reconnectPeer(id, 3, () => { });
  }
  function reconnectPeer(id, max, onFail) {
    clearReconnect(id);
    let n = 0;
    const attempt = () => {
      if (S.leaving || !S.members.has(id)) { S.rc.delete(id); return; }
      const c = S.conns.get(id); if (c && c.open) { S.rc.delete(id); return; }
      if (n >= max) { S.rc.delete(id); onFail(); return; }
      n++; connectTo(id);
      S.rc.set(id, setTimeout(attempt, Math.min(1500 * Math.pow(2, n - 1), 8000)));
    };
    S.rc.set(id, setTimeout(attempt, 600 + Math.random() * 600));
  }
  function ensureLink(id) {
    if (id === S.myId || !S.peer) return;
    if (S.media.stream && !S.media.out.has(id)) callPeer(id);
    const c = S.conns.get(id);
    if (c && c.open) return;
    if (S.myId > id) connectTo(id);
    else setTimeout(() => {
      const x = S.conns.get(id);
      if (S.joined && S.members.has(id) && !(x && x.open)) connectTo(id);
    }, 2500 + Math.random() * 1500);
  }
  function startHeartbeat() {
    clearInterval(S.hb);
    S.hb = setInterval(() => {
      const t = now();
      S.conns.forEach((c, id) => {
        if (!c.open) return;
        if (t - (c._seen || t) > CFG.deadAfterMs) { log('dead conn', id); try { c.close(); } catch (_) { } onConnClose(c); return; }
        sendRaw(c, { t: 'ping', ts: t });
      });
    }, CFG.heartbeatMs);
  }
  H.ping = (c, d) => sendRaw(c, { t: 'pong', ts: d.ts });
  H.pong = (c, d, id) => {
    const r = now() - Number(d.ts); if (!(r >= 0 && r < 60000)) return;
    const p = S.rtt.get(id); S.rtt.set(id, p ? Math.round(p * 0.7 + r * 0.3) : r);
  };
  H.hello = (c, d, id) => {
    const m = cleanMedia(d.m);
    if (m) { S.mstate.set(id, m); emit('peer-media', Object.assign({ id: id }, m)); }
  };
  H.bye = (c, d, id) => {
    c._bye = true;
    if (isHost() && S.members.has(id)) removeMember(id, 'left');
    else if (S.members.has(id)) { cleanupPeerMedia(id); }
  };
  const getLatency = id => S.rtt.get(id) || null;

  /* ---------------------------------------------------------------- roster */
  function snapshot() {
    return {
      hostId: S.hostId, epoch: S.epoch, rev: S.rev, ownerUid: S.ownerUid,
      settings: S.settings, roles: S.roles, banned: Array.from(S.banned),
      members: Array.from(S.members.values()).map(m => ({ id: m.id, uid: m.uid, name: m.name, role: m.role, joinedAt: m.joinedAt }))
    };
  }
  function sanitizeSettings(src, base) {
    const o = Object.assign({}, DEFAULT_SETTINGS, base || {});
    if (isObj(src)) SKEYS.forEach(k => { if (typeof src[k] === 'boolean') o[k] = src[k]; });
    return o;
  }
  function sanitizeRoster(r) {
    if (!isObj(r) || !Array.isArray(r.members) || typeof r.hostId !== 'string') return null;
    const members = [], seen = new Set();
    r.members.slice(0, CFG.maxMembers + 2).forEach(m => {
      if (!isObj(m) || typeof m.id !== 'string' || seen.has(m.id)) return;
      seen.add(m.id);
      members.push({ id: clip(m.id, 80), uid: clip(m.uid, 40), name: cleanName(m.name), role: ROLES.indexOf(m.role) >= 0 ? m.role : 'member', joinedAt: Number(m.joinedAt) || 0 });
    });
    const roles = {};
    if (isObj(r.roles)) Object.keys(r.roles).slice(0, 64).forEach(k => { if (ROLES.indexOf(r.roles[k]) >= 0) roles[clip(k, 40)] = r.roles[k]; });
    return {
      hostId: clip(r.hostId, 80), epoch: Number(r.epoch) || 0, rev: Number(r.rev) || 0, ownerUid: clip(r.ownerUid, 40),
      settings: sanitizeSettings(r.settings, {}), roles: roles,
      banned: Array.isArray(r.banned) ? r.banned.slice(0, 64).map(x => clip(x, 40)) : [], members: members
    };
  }
  function applyRoster(r, quiet) {
    const old = S.members, nm = new Map();
    r.members.forEach(m => nm.set(m.id, m));
    const meNow = nm.get(S.myId);
    if (!meNow && S.joined) { rejoin(); return false; }
    S.members = nm; S.hostId = r.hostId; S.epoch = r.epoch; S.rev = r.rev; S.ownerUid = r.ownerUid;
    S.settings = r.settings; S.roles = r.roles; S.banned = new Set(r.banned);
    const prevRole = S.role; S.role = meNow.role;
    if (!quiet) {
      nm.forEach((m, id) => {
        const o = old.get(id);
        if (!o) { if (id !== S.myId) emit('member-join', m); }
        else if (o.role !== m.role) emit('role-change', { id: id, role: m.role, prev: o.role });
      });
      old.forEach((m, id) => { if (!nm.has(id)) emit('member-leave', { id: id, member: m, reason: 'roster' }); });
    }
    old.forEach((m, id) => { if (!nm.has(id)) cleanupPeer(id); });
    if (prevRole !== S.role && quiet) emit('role-change', { id: S.myId, role: S.role, prev: prevRole });
    emit('roster', getRoster());
    nm.forEach((m, id) => { if (id !== S.myId) ensureLink(id); });
    if (isHost()) hostDuties();
    return true;
  }
  function rejoin() {
    if (S.rejoining) return; S.rejoining = true;
    setTimeout(() => { S.rejoining = false; }, 4000);
    sendTo(S.hostId, { t: 'join-request', uid: ID.uid, name: ID.name, v: 1 });
  }
  function hostDuties() {
    S.migrating = null;
    if (S.myId !== roomPeerId(S.roomId)) claimLobby(0);
  }
  function broadcastRoster() { S.rev++; broadcast({ t: 'roster', r: snapshot() }); emit('roster', getRoster()); }
  function getRoster() {
    return Array.from(S.members.values()).map(m => Object.assign({}, m, {
      self: m.id === S.myId, host: m.id === S.hostId,
      connected: m.id === S.myId || !!(S.conns.get(m.id) && S.conns.get(m.id).open),
      rtt: S.rtt.get(m.id) || null, media: S.mstate.get(m.id) || null
    }));
  }
  function getState() {
    return {
      version: VERSION, status: S.status, roomId: S.roomId, myId: S.myId, uid: ID.uid, name: ID.name,
      role: S.role, hostId: S.hostId, isHost: isHost(), joined: S.joined,
      settings: Object.assign({}, S.settings), members: getRoster(),
      media: { calling: !!S.media.stream, mic: S.media.mic, camMuted: S.media.camMuted, audioOnly: S.media.audioOnly, facing: S.media.facing }
    };
  }
  function removeMember(id, reason) {
    const m = S.members.get(id); if (!m || id === S.myId) return;
    S.members.delete(id); cleanupPeer(id);
    broadcastRoster();
    emit('member-leave', { id: id, member: m, reason: reason });
  }
  function cleanupPeerMedia(id) {
    closeOut(id, true);
    const inc = S.media.inc.get(id);
    S.media.inc.delete(id);
    if (inc) { try { inc.close(); } catch (_) { } }
    if (S.media.remote.delete(id)) emit('stream-removed', { id: id });
  }
  function cleanupPeer(id) {
    cleanupPeerMedia(id);
    S.mstate.delete(id); S.rtt.delete(id); clearReconnect(id);
    ['chat:', 'react:'].forEach(p => S.rates.delete(p + id));
    F.inc.forEach((R, k) => { if (R.from === id) abortIncoming(k, 'peer-left', false); });
    F.out.forEach(T => { const t = T.targets.get(id); if (t && (t.state === 'accepted' || t.state === 'offered')) t.state = 'failed'; });
  }

  /* ----------------------------------------------------- join / create room */
  function newGuestId() { return roomPeerId(S.roomId) + '-g' + rid(4); }
  async function prep(roomId, opts) {
    if (S.peer || S.joining) await leave();
    await loadPeerJS();
    const r = cleanId(roomId);
    if (r.length < 3) throw fail(err('bad-room', 'Room code must be 3+ letters/digits'));
    S.roomId = r;
    if (opts && opts.name) ID.name = cleanName(opts.name);
    setStatus('connecting');
  }
  async function createRoom(roomId, opts) {
    opts = opts || {};
    try { await prep(roomId, opts); } catch (e) { setStatus('idle'); throw e; }
    let p;
    try { p = await openPeer(roomPeerId(S.roomId)); }
    catch (e) { setStatus('idle'); S.roomId = null; throw fail(e); }
    S.peer = p; S.myId = p.id; wirePeer(p);
    S.hostId = S.myId; S.epoch = 1; S.rev = 0; S.ownerUid = ID.uid; S.role = 'owner';
    S.settings = sanitizeSettings(opts.settings, {});
    S.roles[ID.uid] = 'owner';
    S.members.set(S.myId, { id: S.myId, uid: ID.uid, name: ID.name, role: 'owner', joinedAt: now() });
    S.joined = true; startHeartbeat(); setStatus('online');
    emit('joined', { roomId: S.roomId, role: 'owner', hostId: S.myId, created: true });
    emit('roster', getRoster());
    return getState();
  }
  function joinRoom(roomId, opts) {
    return new Promise(async (res, rej) => {
      try { await prep(roomId, opts || {}); } catch (e) { setStatus('idle'); return rej(e); }
      JP = { res: res, rej: rej };
      S.joining = true; S.joinTry = 0; S.role = 'member';
      try {
        const p = await openPeer(newGuestId());
        S.peer = p; S.myId = p.id; wirePeer(p);
        S.joinTarget = roomPeerId(S.roomId);
        attemptJoin();
      } catch (e) { fail(e); const j = JP; JP = null; teardown(); j && j.rej(e); }
    });
  }
  function attemptJoin() {
    if (!S.joining || !S.peer) return;
    clearTimeout(S.joinTimer);
    S.joinTimer = setTimeout(() => {
      if (!S.joining) return;
      if (S.joinTry < 3) { S.joinTry++; attemptJoin(); } else failJoin('host-unreachable');
    }, CFG.joinTimeoutMs);
    const ex = S.conns.get(S.joinTarget);
    if (ex && ex.open) sendJoinRequest(ex); else connectTo(S.joinTarget);
  }
  function sendJoinRequest(conn) { sendRaw(conn, { t: 'join-request', uid: ID.uid, name: ID.name, v: 1 }); }
  function failJoin(reason) {
    if (!S.joining) return;
    const j = JP; JP = null;
    emit('join-failed', { reason: reason });
    teardown();
    if (j) { const e = err(reason, 'Join failed: ' + reason); j.rej(e); }
  }
  H['join-wait'] = (c) => {
    if (!S.joining || c.peer !== S.joinTarget) return;
    clearTimeout(S.joinTimer);
    S.joinTimer = setTimeout(() => failJoin('approval-timeout'), CFG.approvalTimeoutMs + 8000);
    emit('join-waiting', {});
  };
  H['join-denied'] = (c, d) => { if (S.joining && c.peer === S.joinTarget) failJoin(clip(d.reason, 40) || 'denied'); };
  H['join-redirect'] = (c, d) => {
    if (!S.joining || c.peer !== S.joinTarget) return;
    const h = clip(d.h, 80);
    if (!h || h === S.joinTarget || S.joinTry > 5) return;
    S.joinTarget = h; S.joinTry++; attemptJoin();
  };
  H['join-approved'] = (c, d, id) => {
    const awaiting = S.joining && id === S.joinTarget;
    const re = S.joined && id === S.hostId;
    if (!awaiting && !re) return;
    const r = sanitizeRoster(d.r);
    if (!r || !r.members.some(m => m.id === S.myId)) return;
    clearTimeout(S.joinTimer);
    const first = !S.joined;
    S.joining = false;
    if (first) { S.members = new Map(); S.joined = true; }
    applyRoster(r, first);
    if (first) {
      if (Array.isArray(d.h)) {
        const hist = d.h.slice(-50).map(sanitizeWireChat).filter(Boolean);
        hist.forEach(m => { m.history = true; S.chat.push(m); remember(m.id); });
        emit('chat-history', hist);
      }
      startHeartbeat(); setStatus('online');
    }
    if (c.peer !== r.hostId) { c._bye = true; c._dup = true; S.conns.delete(c.peer); try { c.close(); } catch (_) { } }
    if (!S.conns.get(r.hostId)) connectTo(r.hostId);
    if (first) {
      emit('joined', { roomId: S.roomId, role: S.role, hostId: S.hostId, created: false });
      const j = JP; JP = null; if (j) j.res(getState());
    }
  };
  H['join-request'] = (conn, d, id) => {
    const uid = clip(d.uid, 40), name = cleanName(d.name);
    if (!uid) return;
    if (!isHost()) { sendRaw(conn, S.joined && S.hostId ? { t: 'join-redirect', h: S.hostId } : { t: 'join-denied', reason: 'not-ready' }); return; }
    if (S.banned.has(uid)) { sendRaw(conn, { t: 'join-denied', reason: 'banned' }); return; }
    if (S.members.has(id)) { sendRaw(conn, { t: 'join-approved', r: snapshot(), h: chatWire(), self: id }); return; }
    if (S.pending.has(id)) return;
    if (S.members.size >= CFG.maxMembers) { sendRaw(conn, { t: 'join-denied', reason: 'full' }); return; }
    const known = S.roles[uid];
    S.pending.set(id, { id: id, uid: uid, name: name, conn: conn, ts: now(), timer: setTimeout(() => decideJoin(id, false, 'timeout'), CFG.approvalTimeoutMs) });
    if (!S.settings.requireApproval || known) { hostApprove(id); return; }
    sendRaw(conn, { t: 'join-wait' });
    emit('join-request', { id: id, uid: uid, name: name, approve: () => decideJoin(id, true), deny: r => decideJoin(id, false, r) });
    broadcastAdmins({ t: 'join-pending', id: id, uid: uid, name: name });
  };
  function dropPending(id) {
    const p = S.pending.get(id); if (!p) return;
    clearTimeout(p.timer); S.pending.delete(id);
    broadcastAdmins({ t: 'join-resolved', id: id }); emit('join-resolved', { id: id });
  }
  function hostApprove(id) {
    const p = S.pending.get(id); if (!p) return;
    clearTimeout(p.timer); S.pending.delete(id);
    Array.from(S.members.values()).forEach(m => { if (m.uid === p.uid && m.id !== id) removeMember(m.id, 'replaced'); });
    if (S.members.size >= CFG.maxMembers) { sendRaw(p.conn, { t: 'join-denied', reason: 'full' }); return; }
    let role = S.roles[p.uid];
    if (ROLES.indexOf(role) < 0 || (role === 'owner' && p.uid !== S.ownerUid)) role = 'member';
    if (role === 'owner') role = 'admin';
    S.roles[p.uid] = role;
    const m = { id: id, uid: p.uid, name: p.name, role: role, joinedAt: now() };
    S.members.set(id, m); S.rev++;
    sendRaw(p.conn, { t: 'join-approved', r: snapshot(), h: chatWire(), self: id });
    broadcast({ t: 'roster', r: snapshot() }, id);
    pushState(id);
    broadcastAdmins({ t: 'join-resolved', id: id });
    emit('join-resolved', { id: id }); emit('member-join', m); emit('roster', getRoster());
    if (p.conn._lobby) setTimeout(() => { p.conn._bye = true; try { p.conn.close(); } catch (_) { } }, 4000);
  }
  function hostDeny(id, reason) {
    const p = S.pending.get(id); if (!p) return;
    clearTimeout(p.timer); S.pending.delete(id);
    sendRaw(p.conn, { t: 'join-denied', reason: clip(reason, 40) || 'denied' });
    setTimeout(() => { p.conn._bye = true; try { p.conn.close(); } catch (_) { } }, 500);
    broadcastAdmins({ t: 'join-resolved', id: id }); emit('join-resolved', { id: id });
  }
  function decideJoin(id, ok, reason) {
    if (isHost()) {
      if (!S.pending.has(id)) return false;
      if (ok) hostApprove(id); else hostDeny(id, reason || 'denied');
      return true;
    }
    if (S.role === 'admin' && S.hostId) return sendTo(S.hostId, { t: 'join-decision', id: id, ok: !!ok, r: clip(reason, 40) });
    emit('denied', { action: 'approve' });
    return false;
  }
  H['join-decision'] = (c, d, id) => {
    if (!isHost() || !permit(roleOf(id), 'approve')) return;
    decideJoin(clip(d.id, 80), !!d.ok, d.r);
  };
  H['join-pending'] = (c, d, id) =>
 {
    if (id !== S.hostId || S.role !== 'admin') return;
    const pid = clip(d.id, 80);
    emit('join-pending', { id: pid, uid: clip(d.uid, 40), name: cleanName(d.name), approve: () => decideJoin(pid, true), deny: () => decideJoin(pid, false) });
  };
  H['join-resolved'] = (c, d, id) => { if (id === S.hostId) emit('join-resolved', { id: clip(d.id, 80) }); };

  /* ------------------------------------------------- state sync (late join) */
  function setStateProvider(fn) { S.stateProvider = typeof fn === 'function' ? fn : null; }
  function pushState(id) {
    if (!S.stateProvider) return;
    let s = null;
    try { s = safeJSON(S.stateProvider()); } catch (_) { }
    if (s !== null) sendTo(id, { t: 'state-sync', s: s, at: now() });
  }
  H['state-sync'] = (c, d, id) => {
    if (id !== S.hostId || isHost()) return;
    emit('state-sync', { state: safeJSON(d.s), sentAt: Number(d.at) || now(), latencyMs: (S.rtt.get(id) || 0) / 2 });
  };
  H['sync-req'] = (c, d, id) => { if (isHost() && rate('sync:' + id, 1, 2000)) pushState(id); };
  function requestSync() { return S.joined && !isHost() ? sendTo(S.hostId, { t: 'sync-req' }) : false; }

  /* ------------------------------------------------- owner / admin actions */
  function setRole(id, role) {
    if (!isHost() || S.role !== 'owner') { emit('denied', { action: 'manage' }); return false; }
    if (role !== 'admin' && role !== 'member') return false;
    const m = S.members.get(id); if (!m || id === S.myId || m.role === 'owner') return false;
    const prev = m.role; m.role = role; S.roles[m.uid] = role;
    broadcastRoster(); emit('role-change', { id: id, role: role, prev: prev });
    return true;
  }
  function updateSettings(patch) {
    if (!isHost() || S.role !== 'owner') { emit('denied', { action: 'manage' }); return false; }
    S.settings = sanitizeSettings(patch, S.settings);
    broadcastRoster(); emit('settings', Object.assign({}, S.settings));
    return true;
  }
  function kick(id) {
    if (!S.joined) return false;
    const t = S.members.get(id); if (!t || id === S.myId) return false;
    if (!canKick(S.role, t.role)) { emit('denied', { action: 'kick' }); return false; }
    return isHost() ? hostKick(id) : sendTo(S.hostId, { t: 'kick-req', id: id });
  }
  function hostKick(id) {
    const t = S.members.get(id); if (!t) return false;
    S.banned.add(t.uid);
    const c = S.conns.get(id);
    if (c) { c._bye = true; sendRaw(c, { t: 'kicked', reason: 'kicked' }); setTimeout(() => { try { c.close(); } catch (_) { } }, 400); }
    removeMember(id, 'kicked');
    return true;
  }
  H['kick-req'] = (c, d, id) => {
    if (!isHost()) return;
    const a = S.members.get(id), t = S.members.get(clip(d.id, 80));
    if (!a || !t || t.id === S.myId || !canKick(a.role, t.role)) return;
    hostKick(t.id);
  };
  H.kicked = (c, d, id) => {
    if (id !== S.hostId) return;
    emit('kicked', { reason: clip(d.reason, 40) || 'kicked' });
    leave();
  };

  /* ---------------------------------------------------------- host migration */
  function transferHost(id) {
    if (!isHost()) return false;
    const t = S.members.get(id), me = S.members.get(S.myId);
    const c = S.conns.get(id);
    if (!t || !me || id === S.myId || !c || !c.open) return false;
    me.role = 'admin'; S.roles[ID.uid] = 'admin'; S.role = 'admin';
    t.role = 'owner'; S.roles[t.uid] = 'owner'; S.ownerUid = t.uid;
    S.hostId = id; S.epoch++; S.rev = 0;
    broadcast({ t: 'host-change', g: 1, r: snapshot() });
    releaseLobby();
    S.pending.forEach((p, pid) => hostDeny(pid, 'host-changed'));
    emit('host-change', { hostId: id, prev: S.myId, self: false, graceful: true });
    emit('roster', getRoster());
    return true;
  }
  H['host-change'] = (c, d, id) => {
    const r = sanitizeRoster(d.r);
    if (!r || r.hostId !== id || !r.members.some(m => m.id === S.myId)) return;
    const graceful = !!d.g;
    let ok;
    if (graceful) ok = id === S.hostId && r.epoch > S.epoch;
    else {
      const hc = S.conns.get(S.hostId);
      const lost = !!S.migrating || !hc || !hc.open;
      ok = (r.epoch > S.epoch && lost) || (r.epoch === S.epoch && isHost() && id < S.myId);
    }
    if (!ok) return;
    if (S.migrating) { clearTimeout(S.migrating.t); S.migrating = null; }
    if (isHost()) releaseLobby();
    const prev = S.hostId;
    if (applyRoster(r, false)) emit('host-change', { hostId: r.hostId, prev: prev, self: r.hostId === S.myId, graceful: graceful });
  };
  H['host-lost'] = (c, d, id) => {
    if (isHost() || d.h !== S.hostId) return;
    const hc = S.conns.get(S.hostId);
    if (!hc || !hc.open) onHostLost(S.hostId);
  };
  function onHostLost(oldHost) {
    if (S.leaving || !S.joined || S.hostId !== oldHost || S.migrating) return;
    S.migrating = { excluded: new Set([oldHost]), t: null };
    emit('host-lost', { id: oldHost });
    electStep();
  }
  function electStep() {
    const mg = S.migrating; if (!mg) return;
    const cands = Array.from(S.members.values()).filter(m => {
      if (mg.excluded.has(m.id)) return false;
      if (m.id === S.myId) return true;
      const c = S.conns.get(m.id); return !!(c && c.open);
    }).sort(rankCmp);
    const w = cands[0];
    if (!w || w.id === S.myId) { becomeHost(); return; }
    clearTimeout(mg.t);
    mg.t = setTimeout(() => { if (S.migrating === mg) { mg.excluded.add(w.id); electStep(); } }, 9000);
    sendTo(w.id, { t: 'host-lost', h: Array.from(mg.excluded)[0] });
  }
  function becomeHost() {
    const mg = S.migrating; if (mg) clearTimeout(mg.t);
    const prev = S.hostId;
    S.migrating = null;
    const pm = S.members.get(prev);
    if (pm) { S.members.delete(prev); if (S.roles[pm.uid] === 'owner') S.roles[pm.uid] = 'admin'; }
    cleanupPeer(prev);
    const me = S.members.get(S.myId); if (!me) return;
    me.role = 'owner'; S.role = 'owner'; S.roles[ID.uid] = 'owner'; S.ownerUid = ID.uid;
    S.hostId = S.myId; S.epoch += 1; S.rev = 0;
    broadcast({ t: 'host-change', r: snapshot() });
    claimLobby(0);
    S.members.forEach((m, id) => {
      if (id === S.myId) return;
      const c = S.conns.get(id);
      if (!c || !c.open) reconnectPeer(id, 3, () => removeMember(id, 'timeout'));
    });
    emit('host-change', { hostId: S.myId, prev: prev, self: true, graceful: false });
    emit('roster', getRoster());
  }

  /* ------------------------------------------------------------ leave/teardown */
  async function leave() {
    if (S.leaving) return;
    if (!S.peer && !S.joining && !S.joined) return;
    S.leaving = true;
    const j = JP; JP = null;
    try {
      if (S.joined) {
        if (isHost() && S.members.size > 1) {
          const cand = Array.from(S.members.values()).filter(m => {
            const c = S.conns.get(m.id); return m.id !== S.myId && c && c.open;
          }).sort(rankCmp)[0];
          if (cand) transferHost(cand.id);
        }
        broadcast({ t: 'bye' });
      } else S.conns.forEach(c => sendRaw(c, { t: 'bye' }));
    } catch (_) { }
    await sleep(200);
    teardown();
    emit('left', { reason: 'leave' });
    if (j) j.rej(err('cancelled', 'Cancelled'));
  }
  function teardown(silent) {
    clearInterval(S.hb); clearTimeout(S.sigTimer); clearTimeout(S.joinTimer);
    S.rc.forEach(t => clearTimeout(t));
    S.dialing.forEach(t => clearTimeout(t));
    S.pending.forEach(p => clearTimeout(p.timer));
    if (S.migrating) clearTimeout(S.migrating.t);
    F.inc.forEach(R => clearInterval(R.timer)); F.inc.clear();
    F.out.forEach(T => { T.cancelled = true; }); F.out.clear();
    stopMedia(true);
    S.media.inc.forEach(c => { try { c.close(); } catch (_) { } });
    S.conns.forEach(c => { c._bye = true; c._dup = true; try { c.close(); } catch (_) { } });
    try { S.lobby && S.lobby.destroy(); } catch (_) { }
    try { S.peer && S.peer.destroy(); } catch (_) { }
    const sp = S.stateProvider;
    S = freshState(); S.stateProvider = sp;
    if (!silent) emit('status', { status: 'idle' });
  }

  /* ------------------------------------------------------------------- chat */
  function chatWire() {
    return S.chat.slice(-50).map(m => ({ id: m.id, from: m.from, name: m.name, text: m.text, ts: m.ts, replyTo: m.replyTo, role: m.role }));
  }
  function sanitizeWireChat(m) {
    if (!isObj(m) || !m.id || typeof m.text !== 'string') return null;
    let rt = null;
    if (isObj(m.replyTo)) rt = { id: clip(m.replyTo.id, 40), name: cleanName(m.replyTo.name), text: clip(m.replyTo.text, 120) };
    return { id: clip(m.id, 40), from: clip(m.from, 80), name: cleanName(m.name), text: clip(m.text, 2000), ts: Number(m.ts) || now(), replyTo: rt, role: ROLES.indexOf(m.role) >= 0 ? m.role : 'member', self: false };
  }
  function pushChat(msg) { S.chat.push(msg); remember(msg.id); if (S.chat.length > CFG.chatHistory) S.chat.shift(); }
  function sendChat(text, replyToId) {
    if (!S.joined) return null;
    if (!can('chat')) { emit('denied', { action: 'chat' }); return null; }
    text = clip(text, 2000); if (!text.trim()) return null;
    if (!rate('chat:' + S.myId, 5, 3000)) return null;
    const msg = { id: 'm' + rid(6), from: S.myId, uid: ID.uid, name: ID.name, text: text, ts: now(), role: S.role, replyTo: null, self: true };
    const wire = { t: 'chat', id: msg.id, x: text };
    const r = replyToId ? S.chat.find(x => x.id === replyToId) : null;
    if (r) {
      msg.replyTo = { id: r.id, name: r.name, text: clip(r.text, 120) };
      wire.r = { id: r.id, n: r.name, x: clip(r.text, 120) };
    }
    pushChat(msg); broadcast(wire); emit('chat', msg);
    return msg;
  }
  H.chat = (c, d, id) => {
    const m = S.members.get(id); if (!m || !permit(m.role, 'chat')) return;
    if (!rate('chat:' + id, 5, 3000)) return;
    const text = clip(d.x, 2000); if (!text.trim()) return;
    const mid = clip(d.id, 40) || ('m' + rid(6));
    if (S.seen.has(mid)) return;
    const msg = { id: mid, from: id, uid: m.uid, name: m.name, text: text, ts: now(), role: m.role, replyTo: null, self: false };
    if (isObj(d.r)) {
      const o = S.chat.find(x => x.id === d.r.id);
      msg.replyTo = o ? { id: o.id, name: o.name, text: clip(o.text, 120) } : { id: clip(d.r.id, 40), name: cleanName(d.r.n), text: clip(d.r.x, 120) };
    }
    pushChat(msg); emit('chat', msg);
  };

  /* -------------------------------------------------------------- reactions */
  let rxBox = null;
  function ensureStyle() {
    if (document.getElementById('syncrtc-style')) return;
    const st = document.createElement('style'); st.id = 'syncrtc-style';
    st.textContent =
      '#syncrtc-reactions{position:fixed;left:0;right:0;bottom:0;height:70vh;pointer-events:none;overflow:hidden;z-index:2147483000}' +
      '.syncrtc-react{position:absolute;bottom:64px;display:flex;flex-direction:column;align-items:center;will-change:transform,opacity;animation:syncrtc-float var(--dur,3s) ease-out forwards}' +
      '.syncrtc-react b{font-size:34px;line-height:1;font-weight:400}' +
      '.syncrtc-react i{font-style:normal;font-size:10px;margin-top:2px;padding:1px 6px;border-radius:8px;background:rgba(0,0,0,.45);color:#fff;max-width:80px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
      '@keyframes syncrtc-float{0%{transform:translate3d(0,0,0) scale(.6);opacity:0}12%{opacity:1;transform:translate3d(0,-30px,0) scale(1.1)}100%{transform:translate3d(var(--dx,0px),-60vh,0) scale(1);opacity:0}}' +
      '@media (prefers-reduced-motion:reduce){.syncrtc-react{animation-duration:1.2s}}';
    document.head.appendChild(st);
  }
  function reactionBox() {
    if (rxBox && rxBox.isConnected) return rxBox;
    ensureStyle();
    rxBox = document.getElementById('syncrtc-reactions');
    if (!rxBox) { rxBox = document.createElement('div'); rxBox.id = 'syncrtc-reactions'; document.body.appendChild(rxBox); }
    return rxBox;
  }
  function setReactionContainer(el) { if (el) { ensureStyle(); rxBox = el; } }
  function showReaction(emoji, name, self) {
    if (CFG.reactions.indexOf(emoji) < 0 || !document.body) return;
    const box = reactionBox();
    while (box.children.length >= 30) box.removeChild(box.firstChild);
    const n = document.createElement('div'); n.className = 'syncrtc-react';
    n.style.left = (8 + Math.random() * 84) + '%';
    n.style.setProperty('--dx', Math.round(Math.random() * 80 - 40) + 'px');
    n.style.setProperty('--dur', (2.4 + Math.random() * 1.2).toFixed(2) + 's');
    const b = document.createElement('b'); b.textContent = emoji; n.appendChild(b);
    if (!self && name) { const i = document.createElement('i'); i.textContent = name; n.appendChild(i); }
    const rm = () => { if (n.parentNode) n.parentNode.removeChild(n); };
    n.addEventListener('animationend', rm); setTimeout(rm, 4500);
    box.appendChild(n);
  }
  function sendReaction(emoji) {
    if (!S.joined || CFG.reactions.indexOf(emoji) < 0) return false;
    if (!can('react')) { emit('denied', { action: 'react' }); return false; }
    if (!rate('react:' + S.myId, 6, 1000)) return false;
    broadcast({ t: 'react', e: emoji });
    showReaction(emoji, ID.name, true);
    emit('reaction', { from: S.myId, name: ID.name, emoji: emoji, self: true });
    return true;
  }
  H.react = (c, d, id) => {
    const m = S.members.get(id); if (!m || !permit(m.role, 'react')) return;
    if (CFG.reactions.indexOf(d.e) < 0 || !rate('react:' + id, 8, 1000)) return;
    showReaction(d.e, m.name, false);
    emit('reaction', { from: id, name: m.name, emoji: d.e, self: false });
  };

  /* --------------------------------------------------------------- playback */
  const PB_PERM = {
    play: 'play', pause: 'play', load: 'play', next: 'play', prev: 'play', rate: 'play',
    seek: 'seek',
    'queue-add': 'queue', 'queue-remove': 'queue', 'queue-move': 'queue', 'queue-clear': 'queue', 'queue-set': 'queue'
  };
  function sendPlayback(action, payload) {
    const perm = PB_PERM[action];
    if (!perm || !S.joined) return false;
    if (!can(perm)) { emit('denied', { action: perm }); return false; }
    broadcast({ t: 'pb', a: action, p: safeJSON(payload), ts: now() });
    return true;
  }
  H.pb = (c, d, id) => {
    const m = S.members.get(id), perm = PB_PERM[d.a];
    if (!m || !perm || !permit(m.role, perm)) return;
    emit('playback', { from: id, name: m.name, role: m.role, action: d.a, payload: safeJSON(d.p), sentAt: Number(d.ts) || now(), latencyMs: (S.rtt.get(id) || 0) / 2 });
  };

  /* ------------------------------------------------------------------ media */
  function mediaState() { return { mic: S.media.mic, camMuted: S.media.camMuted, audioOnly: S.media.audioOnly, calling: !!S.media.stream }; }
  function cleanMedia(m) {
    return isObj(m) ? { mic: !!m.mic, camMuted: !!m.camMuted, audioOnly: !!m.audioOnly, calling: !!m.calling } : null;
  }
  function broadcastMediaState() { broadcast({ t: 'media-state', m: mediaState() }); emit('media-state', mediaState()); }
  H['media-state'] = (c, d, id) => {
    const m = cleanMedia(d.m);
    if (m) { S.mstate.set(id, m); emit('peer-media', Object.assign({ id: id }, m)); }
  };
  H['call-end'] = (c, d, id) => {
    const inc = S.media.inc.get(id);
    if (inc) { try { inc.close(); } catch (_) { } }
  };
  function stopStream(stream) {
    if (!stream) return;
    stream.getTracks().forEach(t => { t.onended = null; try { t.stop(); } catch (_) { } });
  }
  const videoConstraints = f => ({ facingMode: f || 'user', width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 24, max: 30 } });
  function mediaErr(e) {
    const n = e && e.name;
    if (n === 'NotAllowedError' || n === 'SecurityError') return 'media-denied';
    if (n === 'NotFoundError') return 'media-not-found';
    if (n === 'NotReadableError') return 'media-busy';
    return 'media-error';
  }
  const gUM = c => navigator.mediaDevices.getUserMedia(c);

  function onCall(call) {
    const id = call.peer;
    const accept = () => { try { call.answer(); } catch (_) { return; } wireIncoming(call); };
    if (S.members.has(id) || S.conns.has(id)) accept();
    else setTimeout(() => { if (S.members.has(id)) accept(); else { try { call.close(); } catch (_) { } } }, 1500);
  }
  function wireIncoming(call) {
    const id = call.peer;
    const old = S.media.inc.get(id);
    S.media.inc.set(id, call);
    if (old && old !== call) { try { old.close(); } catch (_) { } }
    call.on('stream', st => {
      if (S.media.inc.get(id) !== call) return;
      S.media.remote.set(id, st);
      emit('stream', { id: id, stream: st, hasVideo: st.getVideoTracks().length > 0, hasAudio: st.getAudioTracks().length > 0 });
    });
    const gone = () => {
      if (S.media.inc.get(id) !== call) return;
      S.media.inc.delete(id);
      if (S.media.remote.delete(id)) emit('stream-removed', { id: id });
    };
    call.on('close', gone); call.on('error', gone);
  }
  function streamFor(id) {
    const st = S.media.stream; if (!st) return null;
    const ids = Array.from(S.members.values()).filter(m => m.id !== S.myId)
      .sort((a, b) => (a.joinedAt - b.joinedAt) || (a.id < b.id ? -1 : 1)).map(m => m.id);
    if (ids.indexOf(id) >= CFG.maxVideoPeers && st.getVideoTracks().length) return new MediaStream(st.getAudioTracks());
    return st;
  }
  function callPeer(id) {
    if (!S.media.stream || !S.peer || S.peer.destroyed || !S.members.has(id) || id === S.myId) return;
    closeOut(id, true);
    const stream = streamFor(id); if (!stream) return;
    let call;
    try { call = S.peer.call(id, stream, { metadata: { k: 'syncrtc' } }); } catch (e) { return; }
    if (!call) return;
    S.media.out.set(id, call);
    const gone = () => { if (S.media.out.get(id) === call) S.media.out.delete(id); };
    call.on('close', gone); call.on('error', gone);
  }
  function closeOut(id, silent) {
    const c = S.media.out.get(id); if (!c) return;
    S.media.out.delete(id);
    try { c.close(); } catch (_) { }
    if (!silent) sendTo(id, { t: 'call-end' });
  }
  function publishToAll() { S.members.forEach((m, id) => { if (id !== S.myId) callPeer(id); }); }
  function swapSenderVideo(track) {
    S.media.out.forEach((call, id) => {
      let sender = null;
      try {
        const pc = call.peerConnection;
        const trs = pc && pc.getTransceivers ? pc.getTransceivers() : [];
        for (let i = 0; i < trs.length; i++) {
          const t = trs[i];
          if (t.receiver && t.receiver.track && t.receiver.track.kind === 'video' && t.sender) { sender = t.sender; break; }
        }
      } catch (_) { }
      if (sender) sender.replaceTrack(track).catch(e => log('replaceTrack', e));
      else if (track) callPeer(id);
    });
  }
  function watchTracks(stream) { stream.getTracks().forEach(t => { t.onended = () => onLocalTrackEnded(t); }); }
  function onLocalTrackEnded(t) {
    const m = S.media; if (!m.stream) return;
    if (t.kind === 'audio') { emit('media-lost', { kind: 'audio' }); stopMedia(); return; }
    try { m.stream.removeTrack(t); } catch (_) { }
    if (!m.stream.getVideoTracks().length) { m.audioOnly = true; swapSenderVideo(null); broadcastMediaState(); emit('local-stream', { stream: m.stream }); }
    emit('media-lost', { kind: 'video' });
  }
  function checkLocalTracks() {
    const st = S.media.stream; if (!st) return;
    st.getTracks().slice().forEach(t => { if (t.readyState === 'ended') onLocalTrackEnded(t); });
  }
  async function startMedia(opts) {
    opts = opts || {};
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw fail(err('media-unsupported', 'Camera/mic need HTTPS and a modern browser'));
    if (!S.joined) throw fail(err('not-joined', 'Join a room first'));
    stopMedia(true);
    const wantVideo = opts.video !== false && !opts.audioOnly;
    const facing = opts.facingMode || S.media.facing;
    const audio = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
    let stream;
    try { stream = await gUM({ audio: audio, video: wantVideo ? videoConstraints(facing) : false }); }
    catch (e) {
      if (wantVideo && e && ['NotFoundError', 'OverconstrainedError', 'NotReadableError', 'AbortError'].indexOf(e.name) >= 0) {
        try { stream = await gUM({ audio: audio, video: false }); emit('media-fallback', { reason: e.name }); }
        catch (e2) { throw fail(err(mediaErr(e2), e2 && e2.message)); }
      } else throw fail(err(mediaErr(e), e && e.message));
    }
    if (S.leaving || !S.joined) { stopStream(stream); return null; }
    const m = S.media;
    m.stream = stream; m.facing = facing; m.mic = true; m.camMuted = false; m.audioOnly = stream.getVideoTracks().length === 0;
    watchTracks(stream);
    publishToAll(); broadcastMediaState();
    emit('local-stream', { stream: stream });
    return stream;
  }
  function stopMedia(silent) {
    const m = S.media;
    Array.from(m.out.keys()).forEach(id => closeOut(id, !!silent));
    m.out.clear();
    if (m.stream) { stopStream(m.stream); m.stream = null; }
    m.audioOnly = true; m.mic = true; m.camMuted = false;
    if (!silent) { broadcastMediaState(); emit('local-stream', { stream: null }); }
  }
  function setMic(on) {
    const m = S.media; if (!m.stream) return false;
    m.stream.getAudioTracks().forEach(t => { t.enabled = !!on; });
    m.mic = !!on; broadcastMediaState(); return true;
  }
  function setCamMuted(muted) {
    const m = S.media; if (!m.stream || m.audioOnly) return false;
    m.stream.getVideoTracks().forEach(t => { t.enabled = !muted; });
    m.camMuted = !!muted; broadcastMediaState(); return true;
  }
  async function setAudioOnly(flag) {
    const m = S.media; if (!m.stream) return false;
    if (flag) {
      if (m.audioOnly) return true;
      m.stream.getVideoTracks().forEach(t => { t.onended = null; try { m.stream.removeTrack(t); } catch (_) { } try { t.stop(); } catch (_) { } });
      swapSenderVideo(null); m.audioOnly = true; m.camMuted = false;
    } else {
      if (!m.audioOnly) return true;
      let vs;
      try { vs = await gUM({ video: videoConstraints(m.facing) }); } catch (e) { throw fail(err(mediaErr(e), e && e.message)); }
      const track = vs.getVideoTracks()[0];
      if (!track || !S.media.stream) { stopStream(vs); return false; }
      track.onended = () => onLocalTrackEnded(track);
      S.media.stream.addTrack(track); S.media.audioOnly = false; S.media.camMuted = false;
      swapSenderVideo(track);
    }
    broadcastMediaState(); emit('local-stream', { stream: S.media.stream });
    return true;
  }
  async function flipCamera() {
    const m = S.media; if (!m.stream || m.audioOnly) return false;
    const next = m.facing === 'user' ? 'environment' : 'user';
    m.stream.getVideoTracks().forEach(t => { t.onended = null; try { m.stream.removeTrack(t); } catch (_) { } try { t.stop(); } catch (_) { } });
    let vs;
    try { vs = await gUM({ video: videoConstraints(next) }); m.facing = next; }
    catch (e) {
      try { vs = await gUM({ video: videoConstraints(m.facing) }); }
      catch (e2) {
        m.audioOnly = true; swapSenderVideo(null); broadcastMediaState(); emit('local-stream', { stream: m.stream });
        throw fail(err(mediaErr(e2), e2 && e2.message));
      }
    }
    const track = vs.getVideoTracks()[0];
    if (!track || !S.media.stream) { stopStream(vs); return false; }
    track.onended = () => onLocalTrackEnded(track);
    S.media.stream.addTrack(track); swapSenderVideo(track);
    emit('local-stream', { stream: S.media.stream });
    return true;
  }
  function attach(el, stream, opts) {
    if (!el) return;
    if (el.srcObject !== stream) el.srcObject = stream;
    el.playsInline = true; el.autoplay = true;
    if (opts && opts.muted !== undefined) el.muted = !!opts.muted;
    const p = el.play && el.play();
    if (p && p.catch) p.catch(e => emit('autoplay-blocked', { element: el, error: e && e.name }));
  }
  function detach(el) { if (!el) return; try { el.pause(); } catch (_) { } el.srcObject = null; }

  /* ------------------------------------------------------------ file sharing */
  function maxBytes() {
    if (CFG.maxFileBytes) return CFG.maxFileBytes;
    const mem = (global.navigator && navigator.deviceMemory) || 4;
    const mobile = /Android|iPhone|iPad|Mobile/i.test((global.navigator && navigator.userAgent) || '');
    let cap = mem <= 2 ? 25 : (mem <= 4 ? 60 : 150);
    if (mobile) cap = Math.min(cap, 100);
    return cap * 1024 * 1024;
  }
  function readSlice(file, a, b) {
    const s = file.slice(a, b);
    if (s.arrayBuffer) return s.arrayBuffer();
    return new Promise((res, rej) => {
      const fr = new FileReader();
      fr.onload = () => res(fr.result); fr.onerror = () => rej(fr.error);
      fr.readAsArrayBuffer(s);
    });
  }
  async function waitFor(cond, ms) {
    const t0 = now();
    while (!cond() && now() - t0 < ms) await sleep(100);
    return cond();
  }
  async function drain(conn) {
    const t0 = now();
    while (conn.open) {
      const dc = conn.dataChannel;
      const buffered = dc ? dc.bufferedAmount : 0;
      const q = typeof conn.bufferSize === 'number' ? conn.bufferSize : 0;
      if (buffered < 256 * 1024 && q < 4) return true;
      if (now() - t0 > 20000) return false;
      await sleep(15);
    }
    return false;
  }
  function toBuf(d) {
    if (d instanceof ArrayBuffer) return d;
    if (ArrayBuffer.isView(d)) return d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength);
    return null;
  }
  async function shareFile(file, opts) {
    opts = opts || {};
    if (!S.joined) throw fail(err('not-joined'));
    if (!can('fileShare')) { emit('denied', { action: 'fileShare' }); throw fail(err('permission-denied', 'You cannot share files here')); }
    if (!file || typeof file.size !== 'number' || !file.slice) throw fail(err('bad-file'));
    if (file.size <= 0) throw fail(err('empty-file'));
    if (file.size > maxBytes()) throw fail(err('file-too-large', 'Max ' + Math.round(maxBytes() / 1048576) + ' MB on this device'));
    let targets = Array.from(S.members.keys()).filter(id => { const c = S.conns.get(id); return id !== S.myId && c && c.open; });
    if (Array.isArray(opts.to)) targets = targets.filter(id => opts.to.indexOf(id) >= 0);
    if (!targets.length) throw fail(err('no-peers', 'Nobody connected to receive'));
    const id = 'f' + rid(6), chunk = CFG.chunkSize, total = Math.ceil(file.size / chunk);
    const T = { id: id, name: safeName(file.name), size: file.size, targets: new Map(), cancelled: false, lastEmit: 0 };
    F.out.set(id, T);
    targets.forEach(pid => T.targets.set(pid, { state: 'offered' }));
    const offer = { t: 'file-offer', id: id, n: T.name, s: T.size, m: clip(file.type || 'application/octet-stream', 80), c: total };
    targets.forEach(pid => sendTo(pid, offer));
    emit('file-progress', { id: id, dir: 'out', name: T.name, size: T.size, done: 0, state: 'offering' });
    await waitFor(() => T.cancelled || Array.from(T.targets.values()).every(x => x.state !== 'offered'), 35000);
    T.targets.forEach(x => { if (x.state === 'offered') x.state = 'timeout'; });
    const accepted = Array.from(T.targets.keys()).filter(k => T.targets.get(k).state === 'accepted');
    if (!accepted.length || T.cancelled) {
      F.out.delete(id);
      emit('file-error', { id: id, dir: 'out', name: T.name, reason: T.cancelled ? 'cancelled' : 'rejected' });
      return { id: id, delivered: 0 };
    }
    let off = 0, idx = 0;
    try {
      while (off < file.size && !T.cancelled && accepted.some(p => T.targets.get(p).state === 'accepted')) {
        const buf = await readSlice(file, off, Math.min(off + chunk, file.size));
        for (let k = 0; k < accepted.length; k++) {
          const pid = accepted[k], tt = T.targets.get(pid);
          if (tt.state !== 'accepted') continue;
          const c = S.conns.get(pid);
          if (!c || !c.open || !(await drain(c))) { tt.state = 'failed'; continue; }
          try { c.send({ t: 'file-chunk', id: id, i: idx, d: buf }); } catch (e) { tt.state = 'failed'; }
        }
        off += buf.byteLength; idx++;
        if (now() - T.lastEmit > 150) { T.lastEmit = now(); emit('file-progress', { id: id, dir: 'out', name: T.name, size: T.size, done: off, state: 'sending' }); }
      }
      if (T.cancelled) throw err('cancelled');
      let delivered = 0;
      accepted.forEach(pid => {
        if (T.targets.get(pid).state === 'accepted') { sendTo(pid, { t: 'file-end', id: id, s: file.size, c: idx }); delivered++; }
      });
      emit('file-progress', { id: id, dir: 'out', name: T.name, size: T.size, done: T.size, state: 'done' });
      emit('file-sent', { id: id, name: T.name, size: T.size, delivered: delivered });
      return { id: id, delivered: delivered };
    } catch (e) {
      emit('file-error', { id: id, dir: 'out', name: T.name, reason: e.code || e.message });
      throw e;
    } finally { F.out.delete(id); }
  }
  function cancelFile(id) {
    const T = F.out.get(id);
    if (T) {
      T.cancelled = true;
      T.targets.forEach((v, pid) => sendTo(pid, { t: 'file-cancel', id: id }));
      return true;
    }
    if (F.inc.has(id)) { abortIncoming(id, 'cancelled', true); return true; }
    return false;
  }
  function abortIncoming(id, reason, notify) {
    const R = F.inc.get(id); if (!R) return;
    clearInterval(R.timer); F.inc.delete(id);
    R.pend = []; R.parts = [];
    if (notify !== false) sendTo(R.from, { t: 'file-cancel', id: id });
    emit('file-error', { id: id, dir: 'in', name: R.name, reason: reason });
  }
  function releaseFile(id) {
    const i = F.got.findIndex(x => x.id === id);
    if (i >= 0) { try { URL.revokeObjectURL(F.got[i].url); } catch (_) { } F.got.splice(i, 1); return true; }
    return false;
  }
  H['file-offer'] = (c, d, id) => {
    const fid = clip(d.id, 40);
    const reject = r => sendTo(id, { t: 'file-reject', id: fid, r: r });
    if (!fid || F.inc.has(fid)) return;
    const m = S.members.get(id);
    if (!m || !permit(m.role, 'fileShare')) return reject('no-permission');
    const size = Number(d.s), total = Number(d.c);
    if (!(size > 0) || !(total > 0) || size > maxBytes()) return reject('too-large');
    if (total > Math.ceil(size / 1024) + 1) return reject('bad-offer');
    if (F.inc.size >= 2) return reject('busy');
    let inBytes = 0; F.inc.forEach(R => { inBytes += R.size; });
    if (inBytes + size > maxBytes() * 1.5) return reject('memory');
    const R = { id: fid, from: id, name: safeName(d.n), size: size, mime: safeMime(d.m), total: total, next: 0, bytes: 0, pend: [], pendBytes: 0, parts: [], last: now(), lastEmit: 0, timer: null, state: 'pending' };
    const accept = () => {
      if (R.state !== 'pending') return;
      R.state = 'recv'; F.inc.set(fid, R); R.last = now();
      R.timer = setInterval(() => { if (now() - R.last > 30000) abortIncoming(fid, 'stalled', true); }, 5000);
      sendTo(id, { t: 'file-accept', id: fid });
      emit('file-progress', { id: fid, dir: 'in', name: R.name, size: R.size, done: 0, state: 'receiving', from: id });
    };
    const decline = () => { if (R.state !== 'pending') return; R.state = 'rejected'; reject('declined'); };
    if (size > CFG.autoAcceptBytes && listenerCount('file-offer') > 0) {
      const to = setTimeout(decline, 30000);
      emit('file-offer', { id: fid, from: id, name: R.name, size: size, mime: R.mime, accept: () => { clearTimeout(to); accept(); }, reject: () => { clearTimeout(to); decline(); } });
    } else accept();
  };
  H['file-accept'] = (c, d, id) => {
    const T = F.out.get(clip(d.id, 40)); const t = T && T.targets.get(id);
    if (t && t.state === 'offered') t.state = 'accepted';
  };
  H['file-reject'] = (c, d, id) => {
    const T = F.out.get(clip(d.id, 40)); const t = T && T.targets.get(id);
    if (t && t.state === 'offered') { t.state = 'rejected'; emit('file-error', { id: T.id, dir: 'out', name: T.name, reason: 'rejected:' + clip(d.r, 30), peer: id }); }
  };
  H['file-chunk'] = (c, d, id) => {
    const R = F.inc.get(clip(d.id, 40)); if (!R || R.from !== id) return;
    const buf = toBuf(d.d);
    if (!buf || buf.byteLength === 0 || buf.byteLength > 65536 || d.i !== R.next) return abortIncoming(R.id, 'bad-chunk', true);
    R.bytes += buf.byteLength;
    if (R.bytes > R.size) return abortIncoming(R.id, 'overflow', true);
    R.pend.push(buf); R.pendBytes += buf.byteLength; R.next++; R.last = now();
    if (R.pendBytes >= 4 * 1024 * 1024) { R.parts.push(new Blob(R.pend)); R.pend = []; R.pendBytes = 0; }
    if (now() - R.lastEmit > 150) { R.lastEmit = now(); emit('file-progress', { id: R.id, dir: 'in', name: R.name, size: R.size, done: R.bytes, state: 'receiving', from: id }); }
  };
  H['file-end'] = (c, d, id) => {
    const R = F.inc.get(clip(d.id, 40)); if (!R || R.from !== id) return;
    if (R.bytes !== R.size || Number(d.s) !== R.size || R.next !== Number(d.c)) return abortIncoming(R.id, 'incomplete', true);
    clearInterval(R.timer); F.inc.delete(R.id);
    if (R.pend.length) R.parts.push(new Blob(R.pend));
    const blob = new Blob(R.parts, { type: R.mime });
    R.pend = []; R.parts = [];
    const url = URL.createObjectURL(blob);
    F.got.push({ id: R.id, url: url });
    while (F.got.length > 6) { const o = F.got.shift(); try { URL.revokeObjectURL(o.url); } catch (_) { } }
    const m = S.members.get(id);
    emit('file-progress', { id: R.id, dir: 'in', name: R.name, size: R.size, done: R.size, state: 'done', from: id });
    emit('file-received', { id: R.id, from: id, fromName: m ? m.name : '', name: R.name, size: R.size, mime: R.mime, blob: blob, url: url });
  };
  H['file-cancel'] = (c, d, id) => {
    const fid = clip(d.id, 40);
    const R = F.inc.get(fid);
    if (R && R.from === id) { abortIncoming(fid, 'cancelled-by-sender', false); return; }
    const T = F.out.get(fid); const t = T && T.targets.get(id);
    if (t) t.state = 'cancelled';
  };

  /* -------------------------------------------------------------- lifecycle */
  if (global.document) {
    document.addEventListener('visibilitychange', () => {
      if (!S.peer || document.visibilityState !== 'visible') return;
      const t = now();
      S.conns.forEach(c => { c._seen = t; sendRaw(c, { t: 'ping', ts: t }); });
      if (S.peer.disconnected && !S.leaving) scheduleSigReconnect(0);
      checkLocalTracks();
    });
  }
  global.addEventListener('pagehide', () => {
    if (!S.peer) return;
    try { broadcast({ t: 'bye' }); } catch (_) { }
    teardown(true);
    emit('left', { reason: 'pagehide' });
  });
  global.addEventListener('online', () => {
    if (!S.peer || S.leaving) return;
    setStatus('reconnecting');
    if (S.peer.disconnected) scheduleSigReconnect(0); else setStatus(S.joined ? 'online' : S.status);
  });
  global.addEventListener('offline', () => { if (S.peer && !S.leaving) setStatus('offline'); });

  /* -------------------------------------------------------------- public API */
  function configure(o) {
    if (!isObj(o)) return CFG;
    if (o.name) ID.name = cleanName(o.name);
    Object.keys(o).forEach(k => { if (k !== 'name' && k in CFG) CFG[k] = o[k]; });
    return CFG;
  }
  global.SyncRTC = {
    __loaded: true,
    version: VERSION,
    REACTIONS: CFG.reactions.slice(),
    configure: configure,
    setName: n => { ID.name = cleanName(n); return ID.name; },
    on: on, off: off, once: once,
    createRoom: createRoom,
    joinRoom: joinRoom,
    leave: leave,
    destroy: leave,
    getState: getState,
    getRoster: getRoster,
    getMyId: () => S.myId,
    getUid: () => ID.uid,
    getRole: () => S.role,
    isHost: isHost,
    can: can,
    getLatency: getLatency,
    decideJoin: decideJoin,
    approve: id => decideJoin(id, true),
    deny: (id, r) => decideJoin(id, false, r),
    setRole: setRole,
    updateSettings: updateSettings,
    kick: kick,
    transferHost: transferHost,
    sendChat: sendChat,
    getChat: () => S.chat.slice(),
    sendReaction: sendReaction,
    showReaction: showReaction,
    setReactionContainer: setReactionContainer,
    sendPlayback: sendPlayback,
    setStateProvider: setStateProvider,
    requestSync: requestSync,
    media: {
      start: startMedia,
      stop: () => stopMedia(false),
      setMic: setMic,
      setCamMuted: setCamMuted,
      setAudioOnly: setAudioOnly,
      flipCamera: flipCamera,
      getLocalStream: () => S.media.stream,
      getRemoteStreams: () => new Map(S.media.remote),
      state: mediaState,
      attach: attach,
      detach: detach
    },
    files: {
      share: shareFile,
      cancel: cancelFile,
      release: releaseFile,
      maxBytes: maxBytes
    },
    util: { escapeHTML: escapeHTML }
  };
})(typeof window !== 'undefined' ? window : this);
