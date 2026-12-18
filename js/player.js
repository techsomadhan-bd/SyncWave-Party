/*!
 * SyncWave-Party — js/player.js
 * YouTube IFrame playback, drift-corrected group sync, collaborative queue,
 * keyless Piped search (multi-instance failover), MediaSession lock-screen controls.
 *
 * Usage:
 *   await SyncPlayer.init({
 *     container: 'sw-player',
 *     userId: 'u_123', userName: 'Rakib',
 *     isHost: true,
 *     members: 3,
 *     transport: { send: function (msg) {}, onMessage: function (fn) {} }
 *   });
 *   SyncPlayer.add('https://youtu.be/dQw4w9WgXcQ');
 *   SyncPlayer.openSearch();
 *
 * Optional DOM hooks (auto-bound if present):
 *   #sw-player  #sw-queue  #sw-offset (range)  #sw-offset-val  #sw-search-open
 *   #sw-url-input  #sw-url-add  #sw-skip
 */
(function (global) {
  'use strict';
  if (global.SyncPlayer) return;

  var NS = 'syncplayer';
  var LS = { offset: 'syncwave.offsetMs', inst: 'syncwave.pipedInstances' };
  var CFG = {
    heartbeatMs: 3000,
    loopMs: 250,
    hardSeekSec: 2.0,
    softEnterSec: 0.15,
    softExitSec: 0.06,
    userSeekSec: 1.5,
    maxQueue: 200,
    searchTimeoutMs: 6000,
    deadCooldownMs: 120000,
    instanceListUrl: 'https://piped-instances.kavin.rocks/',
    pipedSeed: [
      'https://pipedapi.kavin.rocks',
      'https://pipedapi.adminforge.de',
      'https://api.piped.private.coffee',
      'https://pipedapi.leptons.xyz',
      'https://pipedapi.nosebs.ru',
      'https://pipedapi-libre.kavin.rocks',
      'https://piped-api.privacy.com.de',
      'https://pipedapi.drgns.space',
      'https://api.piped.yt'
    ]
  };

  /* ---------- state ---------- */
  var S = {
    userId: 'u' + Math.random().toString(36).slice(2, 9),
    userName: '',
    isHost: true,
    members: 1,
    ready: false,
    player: null,
    queue: [],
    index: -1,
    offsetMs: 0,
    loadedItemId: null,
    lock: 0,
    hb: null,
    force: false,
    adjusting: 0,
    intentPlaying: false,
    prevState: -2,
    wantPlay: false,
    lastTime: 0,
    lastTick: 0,
    clockOffset: 0,
    best: null,
    transport: null,
    pending: [],
    timers: [],
    uiBound: false,
    lastSnapReq: 0,
    keepAudio: null,
    keepAlive: true
  };
  try { S.offsetMs = parseInt(localStorage.getItem(LS.offset), 10) || 0; } catch (e) {}

  /* ---------- utils ---------- */
  var listeners = {};
  function on(ev, fn) { (listeners[ev] = listeners[ev] || []).push(fn); return api; }
  function off(ev, fn) { listeners[ev] = (listeners[ev] || []).filter(function (f) { return f !== fn; }); return api; }
  function emit(ev, a, b) { (listeners[ev] || []).slice().forEach(function (f) { try { f(a, b); } catch (e) {} }); }

  function $(s, r) { return (r || document).querySelector(s); }
  function h(tag, props, kids) {
    var e = document.createElement(tag);
    if (props) {
      for (var k in props) {
        var v = props[k];
        if (k === 'class') { e.className = v; }
        else if (k === 'text') { e.textContent = v; }
        else if (k.indexOf('on') === 0) { e.addEventListener(k.slice(2), v); }
        else { e.setAttribute(k, v); }
      }
    }
    (kids || []).forEach(function (c) {
      if (c) e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
    });
    return e;
  }
  function uid() { return S.userId.slice(0, 4) + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
  function uniq(a) { return a.filter(function (x, i) { return a.indexOf(x) === i; }); }
  function now() { return Date.now() + S.clockOffset; }
  function thumbOf(id) { return 'https://i.ytimg.com/vi/' + id + '/mqdefault.jpg'; }
  function fmtDur(s) {
    s = Math.floor(+s || 0);
    if (s <= 0) return '';
    var hh = Math.floor(s / 3600), mm = Math.floor((s % 3600) / 60), ss = s % 60;
    return (hh ? hh + ':' + (mm < 10 ? '0' : '') : '') + mm + ':' + (ss < 10 ? '0' : '') + ss;
  }
  function fetchT(url, ms) {
    var c = new AbortController();
    var t = setTimeout(function () { c.abort(); }, ms);
    return fetch(url, { signal: c.signal, mode: 'cors', credentials: 'omit' }).finally(function () { clearTimeout(t); });
  }
  function toast(msg) {
    emit('toast', msg);
    try {
      var t = $('#sw-toast');
      if (!t) { t = h('div', { id: 'sw-toast', class: 'sw-toast' }); document.body.appendChild(t); }
      t.textContent = msg;
      t.classList.add('on');
      clearTimeout(toast._t);
      toast._t = setTimeout(function () { t.classList.remove('on'); }, 2600);
    } catch (e) {}
  }

  /* ---------- URL parsing ---------- */
  function parseTime(t) {
    if (!t) return 0;
    if (/^\d+$/.test(t)) return +t;
    var m = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/i.exec(t);
    return m ? (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0) : 0;
  }
  function parseUrl(input) {
    if (!input) return null;
    input = String(input).trim();
    if (/^[\w-]{11}$/.test(input)) return { id: input, start: 0, music: false };
    var u;
    try { u = new URL(/^https?:\/\//i.test(input) ? input : 'https://' + input); } catch (e) { return null; }
    var host = u.hostname.toLowerCase().replace(/^(?:www\.|m\.|music\.)+/, '');
    var id = null;
    var p = u.pathname.split('/').filter(Boolean);
    if (host === 'youtu.be') {
      id = p[0];
    } else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
      if (p[0] === 'watch') id = u.searchParams.get('v');
      else if (['shorts', 'embed', 'live', 'v'].indexOf(p[0]) > -1) id = p[1];
    } else {
      return null;
    }
    if (!id || !/^[\w-]{11}$/.test(id)) return null;
    return {
      id: id,
      start: parseTime(u.searchParams.get('t') || u.searchParams.get('start')),
      music: u.hostname.toLowerCase() === 'music.youtube.com'
    };
  }
  function fetchMeta(id) {
    var url = 'https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent('https://www.youtube.com/watch?v=' + id);
    return fetchT(url, 5000)
      .then(function (r) { return r.ok ? r.json() : Promise.reject(new Error('oembed')); })
      .then(function (j) { return { title: j.title, author: j.author_name }; })
      .catch(function () { return { title: 'YouTube video ' + id, author: '' }; });
  }

  /* ---------- keyless search (Piped) ---------- */
  var instances = CFG.pipedSeed.slice();
  var dead = {};
  var lastGood = null;
  var instRefreshed = false;
  var scache = {};
  try {
    var c0 = JSON.parse(localStorage.getItem(LS.inst) || 'null');
    if (c0 && Array.isArray(c0.list) && Date.now() - c0.ts < 864e5) {
      instances = uniq(c0.list.concat(CFG.pipedSeed));
    }
  } catch (e) {}

  function refreshInstances() {
    if (instRefreshed) return;
    instRefreshed = true;
    fetchT(CFG.instanceListUrl, 5000)
      .then(function (r) { return r.json(); })
      .then(function (j) {
        var l = j.filter(function (x) { return x && /^https:\/\//.test(x.api_url || ''); })
          .sort(function (a, b) { return (b.uptime_24h || 0) - (a.uptime_24h || 0); })
          .slice(0, 12)
          .map(function (x) { return x.api_url.replace(/\/+$/, ''); });
        if (l.length) {
          instances = uniq(l.concat(CFG.pipedSeed));
          try { localStorage.setItem(LS.inst, JSON.stringify({ ts: Date.now(), list: l })); } catch (e) {}
        }
      })
      .catch(function () {});
  }
  function normalize(items) {
    var out = [];
    (items || []).forEach(function (it) {
      var m = /[?&]v=([\w-]{11})/.exec(it.url || '');
      if (!m || (it.type && it.type !== 'stream')) return;
      out.push({
        videoId: m[1],
        title: String(it.title || '').slice(0, 200),
        author: String(it.uploaderName || '').slice(0, 100),
        duration: it.duration > 0 ? it.duration : 0,
        thumb: thumbOf(m[1])
      });
    });
    return out;
  }
  function search(q, o) {
    q = String(q || '').trim();
    if (!q) return Promise.resolve([]);
    var filter = o && o.music ? 'music_songs' : 'videos';
    var key = filter + '|' + q.toLowerCase();
    var hit = scache[key];
    if (hit && Date.now() - hit.t < 3e5) return Promise.resolve(hit.v);
    refreshInstances();
    var pool = instances.filter(function (b) { return !(dead[b] > Date.now()); });
    if (!pool.length) { dead = {}; pool = instances.slice(); }
    if (lastGood && pool.indexOf(lastGood) > -1) {
      pool = [lastGood].concat(pool.filter(function (b) { return b !== lastGood; }));
    }

    function tryBatch(i) {
      if (i >= pool.length || i >= 9) {
        return Promise.reject(new Error('Search servers are busy. Try again, or paste a YouTube link.'));
      }
      var batch = pool.slice(i, i + 3);
      return Promise.any(batch.map(function (b) {
        return fetchT(b + '/search?q=' + encodeURIComponent(q) + '&filter=' + filter, CFG.searchTimeoutMs)
          .then(function (r) { if (!r.ok) throw new Error('http ' + r.status); return r.json(); })
          .then(function (j) {
            if (!j || !Array.isArray(j.items)) throw new Error('bad');
            return { b: b, items: j.items };
          })
          .catch(function (e) { dead[b] = Date.now() + CFG.deadCooldownMs; throw e; });
      })).then(function (res) {
        lastGood = res.b;
        var out = normalize(res.items);
        scache[key] = { t: Date.now(), v: out };
        return out;
      }, function () { return tryBatch(i + 3); });
    }
    return tryBatch(0);
  }

  /* ---------- transport ---------- */
  function setTransport(t) {
    if (typeof t === 'function') t = { send: t };
    S.transport = t;
    if (t && typeof t.onMessage === 'function') t.onMessage(receive);
    return api;
  }
  function defaultTransport(room) {
    if (!('BroadcastChannel' in global)) return;
    var bc = new BroadcastChannel('syncwave-' + (room || 'local'));
    setTransport({
      send: function (m) { bc.postMessage(m); },
      onMessage: function (fn) { bc.onmessage = function (e) { fn(e.data); }; }
    });
  }
  function send(m) {
    m.ns = NS;
    m.from = S.userId;
    m.sentAt = now();
    try { if (S.transport) S.transport.send(m); } catch (e) {}
  }
  var handlers = {};
  function receive(m) {
    if (!m || m.ns !== NS || m.from === S.userId) return;
    if (m.to && m.to !== S.userId) return;
    var fn = handlers[m.type];
    if (fn) { try { fn(m); } catch (e) {} }
  }

  /* ---------- YouTube player ---------- */
  function loadAPI() {
    return new Promise(function (res) {
      if (global.YT && global.YT.Player) return res();
      var prev = global.onYouTubeIframeAPIReady;
      global.onYouTubeIframeAPIReady = function () {
        try { if (prev) prev(); } catch (e) {}
        res();
      };
      if (!document.querySelector('script[src*="youtube.com/iframe_api"]')) {
        var s = document.createElement('script');
        s.src = 'https://www.youtube.com/iframe_api';
        s.async = true;
        document.head.appendChild(s);
      }
    });
  }
  function P() { return S.ready && S.player; }
  function ptime() { try { return S.player.getCurrentTime() || 0; } catch (e) { return 0; } }
  function rate() { try { return S.player.getPlaybackRate() || 1; } catch (e) { return 1; } }
  function pstate() { try { return S.player.getPlayerState(); } catch (e) { return -1; } }
  function canonNow() { return Math.max(0, ptime() - S.offsetMs / 1000); }
  function remote(fn) { S.lock = Date.now() + 1200; try { fn(); } catch (e) {} }
  function whenReady(fn) { if (P()) fn(); else S.pending.push(fn); }
  function flush() {
    var p = S.pending;
    S.pending = [];
    p.forEach(function (f) { try { f(); } catch (e) {} });
  }
  function setRate(r) {
    try { if (Math.abs(S.player.getPlaybackRate() - r) > 0.001) S.player.setPlaybackRate(r); } catch (e) {}
  }
  function pickRate(base, slower) {
    var rs = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
    try {
      var a = S.player.getAvailablePlaybackRates();
      if (a && a.length) rs = a;
    } catch (e) {}
    var c = rs.filter(function (r) { return slower ? r < base : r > base; });
    return c.length ? (slower ? Math.max.apply(null, c) : Math.min.apply(null, c)) : base;
  }
  function noteLocal(playing, t) {
    S.hb = { itemId: S.loadedItemId, time: t, playing: playing, rate: rate(), sentAt: now() };
    S.intentPlaying = playing;
  }
  function cur() { return S.queue[S.index] || null; }

  function init(o) {
    o = o || {};
    if (o.userId) S.userId = String(o.userId);
    if (o.userName) S.userName = String(o.userName);
    if (typeof o.isHost === 'boolean') S.isHost = o.isHost;
    if (o.members) S.members = Math.max(1, o.members | 0);
    if (o.keepAlive === false) S.keepAlive = false;
    if (S.isHost) S.clockOffset = 0;
    if (o.transport) setTransport(o.transport);
    else if (!S.transport) defaultTransport(o.room);
    bindUI();
    return loadAPI().then(function () {
      var el = typeof o.container === 'string' ? document.getElementById(o.container) : o.container;
      el = el || document.getElementById('sw-player');
      if (!el) throw new Error('SyncPlayer: player container not found');
      var vars = { playsinline: 1, rel: 0, modestbranding: 1, controls: 1, fs: 1, enablejsapi: 1 };
      if (/^https?:$/.test(location.protocol)) vars.origin = location.origin;
      return new Promise(function (res) {
        S.player = new global.YT.Player(el, {
          width: '100%',
          height: '100%',
          playerVars: vars,
          events: {
            onReady: function () {
              S.ready = true;
              flush();
              startLoops();
              setupMediaSession();
              emit('ready');
              if (!S.isHost) { send({ type: 'hello' }); runClockSync(); }
              res(api);
            },
            onStateChange: onState,
            onError: onError
          }
        });
      });
    });
  }

  function onState(e) {
    var st = e.data;
    var prev = S.prevState;
    S.prevState = st;
    emit('state', st);
    if (st === 1) S.intentPlaying = true;
    else if (st === 2 || st === 0) S.intentPlaying = false;
    keepAliveSync(st);
    updateMediaState();
    if (st === 0) { handleEnded(); return; }
    if (Date.now() < S.lock || !S.loadedItemId) return;
    if (st === 1 && prev !== 3 && prev !== 1) {
      var t = canonNow();
      noteLocal(true, t);
      send({ type: 'play', itemId: S.loadedItemId, time: t, rate: rate() });
    } else if (st === 2) {
      var t2 = canonNow();
      noteLocal(false, t2);
      send({ type: 'pause', itemId: S.loadedItemId, time: t2, rate: rate() });
    }
  }
  function onError(e) {
    var id = S.loadedItemId;
    var it = cur();
    emit('error', e.data);
    toast('Cannot play "' + (it ? it.title : 'video') + '" (code ' + e.data + '). Skipping...');
    setTimeout(function () {
      if (S.isHost) send({ type: 'q:next', fromId: id });
      advance(id);
    }, 1200);
  }
  function handleEnded() {
    var id = S.loadedItemId;
    if (S.isHost) {
      send({ type: 'q:next', fromId: id });
      advance(id);
    } else {
      setTimeout(function () { advance(id); }, 2500);
    }
  }

  /* ---------- loading / queue ---------- */
  function loadCurrent(o) {
    o = o || {};
    var it = cur();
    if (!it) { stopPlayback(); return; }
    S.loadedItemId = it.id;
    S.hb = null;
    S.force = false;
    S.adjusting = 0;
    S.wantPlay = o.autoplay !== false;
    S.intentPlaying = S.wantPlay;
    S.lock = Date.now() + 2500;
    S.lastTime = o.time || 0;
    S.lastTick = performance.now();
    whenReady(function () {
      S.lock = Date.now() + 2500;
      var a = { videoId: it.videoId, startSeconds: Math.max(0, o.time || 0) };
      try {
        if (S.wantPlay) S.player.loadVideoById(a);
        else S.player.cueVideoById(a);
      } catch (e) {}
      setTimeout(function () {
        if (S.loadedItemId !== it.id || !S.wantPlay) return;
        var st = pstate();
        if (st === -1 || st === 5) {
          emit('autoplay-blocked');
          toast('Tap play to join the music');
        }
      }, 3500);
    });
    updateMedia(it);
    renderQueue();
    emit('track', it);
    if (S.isHost) setTimeout(heartbeat, 1800);
  }
  function stopPlayback() {
    S.loadedItemId = null;
    S.hb = null;
    S.intentPlaying = false;
    S.wantPlay = false;
    if (P()) remote(function () { S.player.stopVideo(); });
    updateMedia(null);
    renderQueue();
  }
  function sanitize(x) {
    if (!x || !/^[\w-]{11}$/.test(x.videoId || '')) return null;
    return {
      id: String(x.id || uid()).slice(0, 40),
      videoId: x.videoId,
      title: String(x.title || 'Untitled').slice(0, 200),
      author: String(x.author || '').slice(0, 100),
      duration: +x.duration > 0 ? +x.duration : 0,
      by: String(x.by || '').slice(0, 40),
      byName: String(x.byName || '').slice(0, 40),
      votes: Array.isArray(x.votes) ? x.votes.map(String).slice(0, 200) : []
    };
  }
  function addLocal(item) {
    item = sanitize(item);
    if (!item || S.queue.length >= CFG.maxQueue || S.queue.some(function (q) { return q.id === item.id; })) return false;
    var idle = S.index < 0 || S.index >= S.queue.length;
    S.queue.push(item);
    if (idle) {
      S.index = S.queue.length - 1;
      loadCurrent({ time: 0, autoplay: true });
    } else {
      renderQueue();
    }
    return true;
  }
  function add(input, o) {
    o = o || {};
    var p;
    if (typeof input === 'string') {
      var u = parseUrl(input);
      if (!u) return Promise.reject(new Error('That is not a valid YouTube link'));
      p = fetchMeta(u.id).then(function (m) { return { videoId: u.id, title: m.title, author: m.author }; });
    } else {
      p = Promise.resolve(input || {});
    }
    return p.then(function (v) {
      var item = sanitize({
        id: uid(), videoId: v.videoId, title: v.title, author: v.author,
        duration: v.duration, by: S.userId, byName: S.userName, votes: []
      });
      if (!item) throw new Error('Invalid video');
      if (!addLocal(item)) throw new Error('Queue is full');
      send({ type: 'q:add', item: item });
      if (o.playNow) jump(item.id);
      return item;
    });
  }
  function removeLocal(id) {
    var i = S.queue.findIndex(function (q) { return q.id === id; });
    if (i < 0) return false;
    var wasCur = i === S.index;
    S.queue.splice(i, 1);
    if (i < S.index) S.index--;
    if (wasCur) {
      if (S.index < S.queue.length) {
        loadCurrent({ time: 0, autoplay: true });
      } else {
        S.index = S.queue.length;
        stopPlayback();
      }
    } else {
      renderQueue();
    }
    return true;
  }
  function remove(id) {
    var it = S.queue.find(function (q) { return q.id === id; });
    if (!it || !(S.isHost || it.by === S.userId)) return false;
    removeLocal(id);
    send({ type: 'q:remove', itemId: id });
    return true;
  }
  function jumpLocal(id) {
    var i = S.queue.findIndex(function (q) { return q.id === id; });
    if (i < 0) return false;
    S.index = i;
    loadCurrent({ time: 0, autoplay: true });
    return true;
  }
  function jump(id) {
    if (jumpLocal(id)) { send({ type: 'q:play', itemId: id }); return true; }
    return false;
  }
  function advance(fromId) {
    var it = cur();
    if (!it || (fromId && it.id !== fromId)) return false;
    if (S.index + 1 < S.queue.length) {
      S.index++;
      loadCurrent({ time: 0, autoplay: true });
    } else {
      S.index = S.queue.length;
      stopPlayback();
      emit('queue-end');
    }
    return true;
  }
  function skip() {
    var it = cur();
    if (!it || !S.isHost) return false;
    send({ type: 'q:next', fromId: it.id });
    advance(it.id);
    return true;
  }
  function needed() { return Math.floor(S.members / 2) + 1; }
  function voteSkip() {
    var it = cur();
    if (!it) return;
    var isOn = it.votes.indexOf(S.userId) < 0;
    applyVote(it.id, S.userId, isOn);
    send({ type: 'q:vote', itemId: it.id, userId: S.userId, on: isOn });
  }
  function applyVote(id, uidv, isOn) {
    var it = S.queue.find(function (q) { return q.id === id; });
    if (!it) return;
    var i = it.votes.indexOf(uidv);
    if (isOn && i < 0) it.votes.push(uidv);
    if (!isOn && i > -1) it.votes.splice(i, 1);
    renderQueue();
    emit('votes', it.votes.length, needed());
    var c = cur();
    if (c && c.id === id && it.votes.length >= needed()) {
      if (S.isHost || S.members <= 1) {
        send({ type: 'q:next', fromId: id });
        advance(id);
        toast('Skipped by vote');
      } else {
        setTimeout(function () { advance(id); }, 1800);
      }
    }
  }
  function setMembers(n) { S.members = Math.max(1, n | 0); renderQueue(); }
  function setHost(v) {
    S.isHost = !!v;
    if (S.isHost) {
      S.clockOffset = 0;
    } else {
      send({ type: 'hello' });
      runClockSync();
    }
  }

  /* ---------- user controls ---------- */
  function play() { if (P()) S.player.playVideo(); }
  function pause() { if (P()) S.player.pauseVideo(); }
  function resume() { if (P()) S.player.playVideo(); }
  function seek(t) {
    if (!P() || !S.loadedItemId) return;
    t = Math.max(0, +t || 0);
    S.player.seekTo(t, true);
    S.lastTime = t;
    var c = Math.max(0, t - S.offsetMs / 1000);
    noteLocal(S.intentPlaying, c);
    send({ type: 'seek', itemId: S.loadedItemId, time: c, playing: S.intentPlaying, rate: rate() });
  }

  /* ---------- sync engine ---------- */
  function heartbeat() {
    if (!S.isHost || !P() || !S.loadedItemId) return;
    var st = pstate();
    if (st === 0 || st === 5) return;
    send({
      type: 'state',
      itemId: S.loadedItemId,
      time: canonNow(),
      playing: st === 1 || (st === 3 && S.intentPlaying),
      rate: rate()
    });
  }
  function onSync(m) {
    S.hb = {
      itemId: m.itemId,
      time: +m.time || 0,
      playing: m.type === 'pause' ? false : (m.type === 'play' ? true : !!m.playing),
      rate: +m.rate || 1,
      sentAt: m.sentAt
    };
    if (m.type !== 'state') {
      S.force = true;
      S.intentPlaying = S.hb.playing;
    }
    correct();
  }
  function requestSnapshot() {
    if (Date.now() - S.lastSnapReq < 4000) return;
    S.lastSnapReq = Date.now();
    send({ type: 'hello' });
  }
  function reconcileItem(hb) {
    var idx = S.queue.findIndex(function (q) { return q.id === hb.itemId; });
    if (idx < 0) { requestSnapshot(); return; }
    var t = hb.time + (hb.playing ? (now() - hb.sentAt) / 1000 : 0) + S.offsetMs / 1000;
    S.index = idx;
    loadCurrent({ time: Math.max(0, t), autoplay: hb.playing });
  }
  function correct() {
    var hb = S.hb;
    if (!hb || !P() || Date.now() < S.lock) return;
    if (S.isHost && !S.force) return;
    if (hb.itemId !== S.loadedItemId) {
      if (S.isHost) { S.force = false; return; }
      reconcileItem(hb);
      return;
    }
    var st = pstate();
    if (st === 3) return;
    var off = S.offsetMs / 1000;
    var base = hb.rate || 1;
    var canon = hb.time + (hb.playing ? ((now() - hb.sentAt) / 1000) * base : 0);
    var target = Math.max(0, canon + off);

    if (!hb.playing) {
      S.adjusting = 0;
      setRate(base);
      if (st === 1) remote(function () { S.player.pauseVideo(); });
      if (S.force || Math.abs(ptime() - target) > 0.25) {
        remote(function () { S.player.seekTo(target, true); });
      }
      S.force = false;
      return;
    }
    if (st !== 1) {
      if (st === 2 || st === 5 || st === -1 || st === 0) {
        remote(function () {
          if (S.force || Math.abs(ptime() - target) > 0.12) S.player.seekTo(target, true);
          S.player.playVideo();
        });
        S.force = false;
      }
      return;
    }
    var drift = ptime() - target;
    if (S.force || Math.abs(drift) > CFG.hardSeekSec) {
      remote(function () { S.player.seekTo(target, true); });
      S.force = false;
      S.adjusting = 0;
      setRate(base);
      return;
    }
    if (base !== 1) { setRate(base); return; }
    var a = Math.abs(drift);
    if (S.adjusting) {
      if (a < CFG.softExitSec) { S.adjusting = 0; setRate(1); }
      else { setRate(pickRate(1, drift > 0)); }
    } else if (a > CFG.softEnterSec) {
      S.adjusting = 1;
      setRate(pickRate(1, drift > 0));
    }
  }
  function detectUserSeek() {
    var t = performance.now();
    var dt = (t - S.lastTick) / 1000;
    S.lastTick = t;
    var curT = ptime();
    var st = pstate();
    var expected = S.lastTime + (st === 1 ? dt * rate() : 0);
    if (Date.now() >= S.lock && S.loadedItemId && (st === 1 || st === 2 || st === 3) &&
        Math.abs(curT - expected) > CFG.userSeekSec && dt < 3) {
      var c = Math.max(0, curT - S.offsetMs / 1000);
      noteLocal(S.intentPlaying, c);
      send({ type: 'seek', itemId: S.loadedItemId, time: c, playing: S.intentPlaying, rate: rate() });
    }
    S.lastTime = curT;
  }
  var tickN = 0;
  function startLoops() {
    S.timers.push(setInterval(function () {
      if (!P()) return;
      detectUserSeek();
      correct();
      tickN++;
      if (tickN % 4 === 0) updateMediaState();
    }, CFG.loopMs));
    S.timers.push(setInterval(heartbeat, CFG.heartbeatMs));
    S.timers.push(setInterval(function () { if (!S.isHost) runClockSync(); }, 60000));
  }
  function runClockSync() {
    S.best = null;
    for (var i = 0; i < 5; i++) {
      setTimeout(function () { send({ type: 'ping', t0: Date.now() }); }, i * 300);
    }
  }
  function setClockOffset(ms) { S.clockOffset = +ms || 0; }

  function setOffset(ms) {
    ms = Math.max(-500, Math.min(2000, Math.round(+ms || 0)));
    var delta = (ms - S.offsetMs) / 1000;
    S.offsetMs = ms;
    try { localStorage.setItem(LS.offset, String(ms)); } catch (e) {}
    S.adjusting = 0;
    setRate((S.hb && S.hb.rate) || 1);
    if (S.isHost && P() && S.loadedItemId) {
      remote(function () { S.player.seekTo(Math.max(0, ptime() + delta), true); });
      S.lastTime = ptime();
    } else if (!S.isHost) {
      correct();
    }
    syncOffsetUI();
    emit('offset', ms);
    return ms;
  }
  function getOffset() { return S.offsetMs; }

  /* ---------- message handlers ---------- */
  handlers.hello = function (m) {
    if (!S.isHost) return;
    var st = P() ? pstate() : -1;
    send({
      type: 'snapshot',
      to: m.from,
      queue: S.queue,
      index: S.index,
      state: {
        itemId: S.loadedItemId,
        time: P() && S.loadedItemId ? canonNow() : 0,
        playing: st === 1 || (st === 3 && S.intentPlaying),
        rate: P() ? rate() : 1
      }
    });
  };
  handlers.snapshot = function (m) {
    if (S.isHost) return;
    S.queue = (m.queue || []).map(sanitize).filter(Boolean).slice(0, CFG.maxQueue);
    S.index = Math.max(-1, Math.min(S.queue.length, m.index | 0));
    if (S.index >= 0 && S.index < S.queue.length) {
      var s = m.state || {};
      var t = (s.time || 0) + (s.playing ? (now() - m.sentAt) / 1000 : 0) + S.offsetMs / 1000;
      loadCurrent({ time: Math.max(0, t), autoplay: !!s.playing });
    } else {
      stopPlayback();
    }
    renderQueue();
  };
  handlers.play = onSync;
  handlers.pause = onSync;
  handlers.seek = onSync;
  handlers.state = onSync;
  handlers['q:add'] = function (m) { addLocal(m.item); };
  handlers['q:remove'] = function (m) { removeLocal(m.itemId); };
  handlers['q:vote'] = function (m) { applyVote(m.itemId, String(m.userId), !!m.on); };
  handlers['q:next'] = function (m) { advance(m.fromId); };
  handlers['q:play'] = function (m) { jumpLocal(m.itemId); };
  handlers.ping = function (m) {
    if (S.isHost) send({ type: 'pong', to: m.from, t0: m.t0, t1: Date.now() });
  };
  handlers.pong = function (m) {
    var t2 = Date.now();
    var rtt = t2 - m.t0;
    if (rtt < 0 || rtt > 3000) return;
    if (!S.best || rtt < S.best.rtt) S.best = { rtt: rtt, off: m.t1 + rtt / 2 - t2 };
    S.clockOffset = S.best.off;
  };

  /* ---------- MediaSession (lock screen) ---------- */
  function silentWav() {
    var sr = 8000, n = sr;
    var b = new ArrayBuffer(44 + n * 2);
    var v = new DataView(b);
    function w(o, s) { for (var i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); }
    w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
    v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, sr, true); v.setUint32(28, sr * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
    w(36, 'data'); v.setUint32(40, n * 2, true);
    return URL.createObjectURL(new Blob([b], { type: 'audio/wav' }));
  }
  function keepAliveSync(st) {
    if (!S.keepAlive) return;
    try {
      if (!S.keepAudio) {
        S.keepAudio = new Audio(silentWav());
        S.keepAudio.loop = true;
        S.keepAudio.setAttribute('playsinline', '');
      }
      if (st === 1) {
        var p = S.keepAudio.play();
        if (p && p.catch) p.catch(function () {});
      } else if (st === 2 || st === 0 || st === 5) {
        S.keepAudio.pause();
      }
    } catch (e) {}
  }
  function setupMediaSession() {
    if (!('mediaSession' in navigator)) return;
    var ms = navigator.mediaSession;
    function set(a, f) { try { ms.setActionHandler(a, f); } catch (e) {} }
    set('play', function () { play(); });
    set('pause', function () { pause(); });
    set('nexttrack', function () { if (S.isHost) skip(); else voteSkip(); });
    set('previoustrack', function () { seek(0); });
    set('seekto', function (d) { if (d && d.seekTime != null) seek(d.seekTime); });
    set('seekbackward', function (d) { seek(ptime() - ((d && d.seekOffset) || 10)); });
    set('seekforward', function (d) { seek(ptime() + ((d && d.seekOffset) || 10)); });
  }
  function updateMedia(it) {
    if (!('mediaSession' in navigator) || !global.MediaMetadata) return;
    try {
      navigator.mediaSession.metadata = it ? new global.MediaMetadata({
        title: it.title,
        artist: it.author || 'SyncWave Party',
        album: 'SyncWave Party',
        artwork: [
          { src: 'https://i.ytimg.com/vi/' + it.videoId + '/mqdefault.jpg', sizes: '320x180', type: 'image/jpeg' },
          { src: 'https://i.ytimg.com/vi/' + it.videoId + '/hqdefault.jpg', sizes: '480x360', type: 'image/jpeg' }
        ]
      }) : null;
    } catch (e) {}
  }
  function updateMediaState() {
    if (!('mediaSession' in navigator) || !P()) return;
    try {
      var ms = navigator.mediaSession;
      var st = pstate();
      ms.playbackState = (st === 1 || st === 3) ? 'playing' : (S.loadedItemId ? 'paused' : 'none');
      var d = S.player.getDuration();
      if (ms.setPositionState && d && isFinite(d) && d > 0) {
        ms.setPositionState({
          duration: d,
          playbackRate: rate() || 1,
          position: Math.min(d, Math.max(0, ptime()))
        });
      }
    } catch (e) {}
  }

  /* ---------- UI ---------- */
  function injectCSS() {
    if ($('#sw-player-css')) return;
    var css =
      '.sw-modal{position:fixed;inset:0;z-index:99999;display:flex;align-items:flex-end;justify-content:center;background:rgba(0,0,0,.62);backdrop-filter:blur(4px)}' +
      '.sw-modal[hidden]{display:none}' +
      '.sw-sheet{width:100%;max-width:560px;max-height:88vh;display:flex;flex-direction:column;background:#14141c;color:#eee;border-radius:18px 18px 0 0;font:14px system-ui,sans-serif;box-shadow:0 -8px 40px rgba(0,0,0,.5)}' +
      '@media(min-width:600px){.sw-modal{align-items:center}.sw-sheet{border-radius:18px}}' +
      '.sw-head{display:flex;gap:8px;padding:12px;align-items:center}' +
      '.sw-head input{flex:1;min-width:0;padding:11px 14px;border-radius:12px;border:1px solid #2c2c3a;background:#1d1d29;color:#fff;font-size:15px;outline:0}' +
      '.sw-head input:focus{border-color:#7c5cff}' +
      '.sw-tabs{display:flex;gap:6px;padding:0 12px 8px}' +
      '.sw-tab{padding:6px 12px;border-radius:999px;border:1px solid #2c2c3a;background:transparent;color:#bbb;cursor:pointer}' +
      '.sw-tab.on{background:#7c5cff;border-color:#7c5cff;color:#fff}' +
      '.sw-status{padding:6px 14px;color:#9a9ab0;font-size:13px;min-height:18px}' +
      '.sw-results{overflow:auto;padding:0 8px 12px;-webkit-overflow-scrolling:touch}' +
      '.sw-row{display:flex;gap:10px;align-items:center;padding:8px;border-radius:12px}' +
      '.sw-row:hover{background:#1d1d29}.sw-row.cur{background:#251f45;outline:1px solid #7c5cff}.sw-row.done{opacity:.5}' +
      '.sw-row img{width:96px;height:54px;object-fit:cover;border-radius:8px;background:#222;flex:none}' +
      '.sw-meta{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px;cursor:default}' +
      '.sw-meta b{font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
      '.sw-meta span{font-size:12px;color:#9a9ab0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
      '.sw-btn{flex:none;min-width:38px;height:38px;border-radius:10px;border:0;background:#2a2a3b;color:#fff;font-size:15px;cursor:pointer;padding:0 10px}' +
      '.sw-btn:active{transform:scale(.94)}.sw-btn.sw-play{background:#7c5cff}' +
      '.sw-empty{padding:18px;text-align:center;color:#9a9ab0}' +
      '.sw-toast{position:fixed;left:50%;bottom:90px;transform:translate(-50%,20px);color:#fff;padding:10px 16px;border-radius:999px;font:14px system-ui;opacity:0;pointer-events:none;transition:.25s;z-index:100000;max-width:90vw;background:rgba(30,30,44,.95)}' +
      '.sw-toast.on{opacity:1;transform:translate(-50%,0)}';
    var s = document.createElement('style');
    s.id = 'sw-player-css';
    s.textContent = css;
    document.head.appendChild(s);
  }
  function syncOffsetUI() {
    var s = $('#sw-offset');
    var v = $('#sw-offset-val');
    if (s && +s.value !== S.offsetMs) s.value = S.offsetMs;
    if (v) v.textContent = (S.offsetMs > 0 ? '+' : '') + S.offsetMs + ' ms';
  }
  function renderQueue() {
    emit('queue', getQueue(), S.index);
    var box = $('#sw-queue');
    if (!box) return;
    box.textContent = '';
    if (!S.queue.length) {
      box.appendChild(h('div', { class: 'sw-empty', text: 'Queue is empty - add a song!' }));
      return;
    }
    S.queue.forEach(function (it, i) {
      var isCur = i === S.index;
      var sub = [it.author, fmtDur(it.duration), it.byName ? 'added by ' + it.byName : ''].filter(Boolean).join(' | ');
      box.appendChild(h('div', { class: 'sw-row' + (isCur ? ' cur' : '') + (i < S.index ? ' done' : '') }, [
        h('img', { src: thumbOf(it.videoId), alt: '', loading: 'lazy' }),
        h('div', { class: 'sw-meta', onclick: function () { if (S.isHost) jump(it.id); } }, [
          h('b', { text: it.title }),
          h('span', { text: sub })
        ]),
        isCur ? h('button', {
          class: 'sw-btn',
          title: 'Vote to skip',
          text: 'Skip ' + it.votes.length + '/' + needed(),
          onclick: voteSkip
        }) : null,
        h('button', {
          class: 'sw-btn',
          title: 'Remove',
          text: 'X',
          onclick: function () {
            if (!remove(it.id)) toast('Only the host or the person who added it can remove this');
          }
        })
      ]));
    });
  }

  var modal = null;
  var sSeq = 0;
  var sTimer = null;
  var sMusic = false;
  function ensureModal() {
    if (modal) return modal;
    injectCSS();
    var input = h('input', { type: 'search', placeholder: 'Search YouTube or paste a link...', autocomplete: 'off', enterkeyhint: 'search' });
    var status = h('div', { class: 'sw-status' });
    var results = h('div', { class: 'sw-results' });
    var tabV = h('button', { class: 'sw-tab on', text: 'Videos' });
    var tabM = h('button', { class: 'sw-tab', text: 'Music' });

    function setTab(m) {
      sMusic = m;
      tabV.classList.toggle('on', !m);
      tabM.classList.toggle('on', m);
      run();
    }
    tabV.addEventListener('click', function () { setTab(false); });
    tabM.addEventListener('click', function () { setTab(true); });

    function row(v) {
      function act(playNow, btn) {
        btn.disabled = true;
        add(v, { playNow: playNow })
          .then(function () { toast(playNow ? 'Playing now' : 'Added to queue'); })
          .catch(function (e) { toast(e.message || 'Could not add'); })
          .then(function () { btn.disabled = false; });
      }
      var b1 = h('button', { class: 'sw-btn', title: 'Add to queue', text: '+' });
      var b2 = h('button', { class: 'sw-btn sw-play', title: 'Play now', text: '>' });
      b1.addEventListener('click', function () { act(false, b1); });
      b2.addEventListener('click', function () { act(true, b2); });
      return h('div', { class: 'sw-row' }, [
        h('img', { src: v.thumb || thumbOf(v.videoId), alt: '', loading: 'lazy' }),
        h('div', { class: 'sw-meta' }, [
          h('b', { text: v.title }),
          h('span', { text: [v.author, fmtDur(v.duration)].filter(Boolean).join(' | ') })
        ]),
        b1,
        b2
      ]);
    }
    function show(list) {
      results.textContent = '';
      if (!list.length) { status.textContent = 'No results found.'; return; }
      status.textContent = '';
      list.forEach(function (v) { results.appendChild(row(v)); });
    }
    function run() {
      var q = input.value.trim();
      var seq = ++sSeq;
      if (!q) { results.textContent = ''; status.textContent = ''; return; }
      status.textContent = 'Searching...';
      var link = parseUrl(q);
      var p = link
        ? fetchMeta(link.id).then(function (m) {
            return [{ videoId: link.id, title: m.title, author: m.author, duration: 0, thumb: thumbOf(link.id) }];
          })
        : search(q, { music: sMusic });
      p.then(function (l) { if (seq === sSeq) show(l); })
        .catch(function (e) {
          if (seq === sSeq) {
            results.textContent = '';
            status.textContent = (e && e.message) || 'Search failed.';
          }
        });
    }
    input.addEventListener('input', function () {
      clearTimeout(sTimer);
      sTimer = setTimeout(run, 450);
    });
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { clearTimeout(sTimer); run(); input.blur(); }
      if (e.key === 'Escape') closeSearch();
    });

    var sheet = h('div', { class: 'sw-sheet', role: 'dialog', 'aria-label': 'Search YouTube' }, [
      h('div', { class: 'sw-head' }, [
        input,
        h('button', { class: 'sw-btn', text: 'X', title: 'Close', onclick: closeSearch })
      ]),
      h('div', { class: 'sw-tabs' }, [tabV, tabM]),
      status,
      results
    ]);
    modal = h('div', { class: 'sw-modal', id: 'sw-search-modal', hidden: '' }, [sheet]);
    modal.addEventListener('click', function (e) { if (e.target === modal) closeSearch(); });
    modal._input = input;
    document.body.appendChild(modal);
    return modal;
  }
  function openSearch() {
    var m = ensureModal();
    m.hidden = false;
    setTimeout(function () { m._input.focus(); }, 60);
  }
  function closeSearch() { if (modal) modal.hidden = true; }
  function bindUI() {
    if (S.uiBound || !document.body) return;
    S.uiBound = true;
    injectCSS();
    var s = $('#sw-offset');
    if (s) {
      s.min = -500;
      s.max = 2000;
      s.step = 10;
      s.addEventListener('input', function () { setOffset(s.value); });
    }
    syncOffsetUI();
    var open = $('#sw-search-open');
    if (open) open.addEventListener('click', openSearch);
    var ui = $('#sw-url-input');
    var ua = $('#sw-url-add');
    if (ua && ui) {
      var go = function () {
        var v = ui.value.trim();
        if (!v) return;
        add(v)
          .then(function () { ui.value = ''; toast('Added to queue'); })
          .catch(function (e) { toast(e.message); });
      };
      ua.addEventListener('click', go);
      ui.addEventListener('keydown', function (e) { if (e.key === 'Enter') go(); });
    }
    var sk = $('#sw-skip');
    if (sk) sk.addEventListener('click', function () { voteSkip(); });
    renderQueue();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bindUI);
  else setTimeout(bindUI, 0);

  /* ---------- public API ---------- */
  function getQueue() {
    return S.queue.map(function (q) {
      return Object.assign({}, q, { votes: q.votes.slice(), thumb: thumbOf(q.videoId) });
    });
  }
  function destroy() {
    S.timers.forEach(clearInterval);
    S.timers = [];
    try { if (S.player) S.player.destroy(); } catch (e) {}
    try { if (S.keepAudio) S.keepAudio.pause(); } catch (e) {}
    S.ready = false;
    S.player = null;
    S.loadedItemId = null;
  }

  var api = {
    version: '1.0.1',
    init: init,
    destroy: destroy,
    parseUrl: parseUrl,
    search: search,
    add: add,
    remove: remove,
    jump: jump,
    skip: skip,
    voteSkip: voteSkip,
    play: play,
    pause: pause,
    seek: seek,
    resume: resume,
    setOffset: setOffset,
    getOffset: getOffset,
    setMembers: setMembers,
    setHost: setHost,
    setTransport: setTransport,
    receive: receive,
    setClockOffset: setClockOffset,
    getQueue: getQueue,
    getCurrent: function () {
      var c = cur();
      return c ? Object.assign({}, c, { thumb: thumbOf(c.videoId) }) : null;
    },
    getTime: function () { return P() ? canonNow() : 0; },
    isHost: function () { return S.isHost; },
    openSearch: openSearch,
    closeSearch: closeSearch,
    bindUI: bindUI,
    toast: toast,
    on: on,
    off: off
  };
  global.SyncPlayer = api;
})(window);
