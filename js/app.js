/*!
 * SyncWave-Party by TechSomadhan
 * js/app.js — UI orchestrator
 * Wires: window.SyncAPI + window.SyncPlayer + window.SyncRTC
 * Load order (index.html, all `defer`): api.js, player.js, webrtc.js, app.js
 */
(function () {
  'use strict';

  /* ------------------------------------------------------------------ */
  /* Utilities                                                           */
  /* ------------------------------------------------------------------ */
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };

  function first(selectors) {
    for (var i = 0; i < selectors.length; i++) {
      var el = $(selectors[i]);
      if (el) return el;
    }
    return null;
  }

  function bind(selectors, evt, fn) {
    var list = Array.isArray(selectors) ? selectors : [selectors];
    list.forEach(function (sel) {
      $$(sel).forEach(function (el) { el.addEventListener(evt, fn); });
    });
  }

  // Call the first method that exists on a namespace (tolerates API naming drift).
  function invoke(ns, names, args) {
    if (!ns) return undefined;
    var list = Array.isArray(names) ? names : [names];
    for (var i = 0; i < list.length; i++) {
      if (typeof ns[list[i]] === 'function') {
        try { return ns[list[i]].apply(ns, args || []); }
        catch (e) { console.error('[SyncWave] ' + list[i] + ' failed', e); return undefined; }
      }
    }
    return undefined;
  }

  function listen(ns, evt, fn) {
    if (!ns) return;
    if (typeof ns.on === 'function') ns.on(evt, fn);
    else if (typeof ns.addEventListener === 'function') ns.addEventListener(evt, function (e) { fn(e.detail !== undefined ? e.detail : e); });
  }

  function store(key, val) {
    try {
      if (val === undefined) return localStorage.getItem('sw:' + key);
      localStorage.setItem('sw:' + key, val);
    } catch (e) { return null; }
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function randomId(n) {
    var chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', out = '';
    var buf = new Uint8Array(n);
    (window.crypto || window.msCrypto).getRandomValues(buf);
    for (var i = 0; i < n; i++) out += chars[buf[i] % chars.length];
    return out;
  }

  /* ------------------------------------------------------------------ */
  /* i18n — Bangla / English                                             */
  /* ------------------------------------------------------------------ */
  var I18N = (function () {
    var dict = {
      en: {
        app_name: 'SyncWave Party',
        tab_home: 'Home', tab_player: 'Player', tab_chat: 'Chat', tab_people: 'People', tab_settings: 'Settings',
        create_room: 'Create Party', join_room: 'Join Party', leave_room: 'Leave Party',
        room_code: 'Room code', enter_code: 'Enter room code', your_name: 'Your name',
        share: 'Share', copy_link: 'Copy link', copied: 'Link copied', show_qr: 'Show QR',
        scan_qr: 'Scan to join the party', close: 'Close', ok: 'OK', cancel: 'Cancel', confirm: 'Confirm',
        play: 'Play', pause: 'Pause', load_media: 'Load media', media_url: 'Paste media URL',
        send: 'Send', type_message: 'Type a message…', mic_on: 'Mic on', mic_off: 'Mic off',
        cam_on: 'Camera on', cam_off: 'Camera off', send_file: 'Send file', react: 'React',
        joined: 'Joined the party', left: 'Left the party', peer_joined: 'Someone joined', peer_left: 'Someone left',
        leave_confirm: 'Leave this party?', need_code: 'Please enter a room code',
        need_url: 'Please paste a media URL', language: 'Language', wake_lock: 'Keep screen awake',
        offline_ready: 'Ready to work offline', update_ready: 'Update available — reload?', reload: 'Reload',
        error_generic: 'Something went wrong', not_in_room: 'Join a party first', host_only: 'Only the host can do this'
      },
      bn: {
        app_name: 'সিঙ্কওয়েভ পার্টি',
        tab_home: 'হোম', tab_player: 'প্লেয়ার', tab_chat: 'চ্যাট', tab_people: 'সদস্য', tab_settings: 'সেটিংস',
        create_room: 'পার্টি তৈরি করুন', join_room: 'পার্টিতে যোগ দিন', leave_room: 'পার্টি ছাড়ুন',
        room_code: 'রুম কোড', enter_code: 'রুম কোড লিখুন', your_name: 'আপনার নাম',
        share: 'শেয়ার', copy_link: 'লিংক কপি', copied: 'লিংক কপি হয়েছে', show_qr: 'QR দেখান',
        scan_qr: 'পার্টিতে যোগ দিতে স্ক্যান করুন', close: 'বন্ধ', ok: 'ঠিক আছে', cancel: 'বাতিল', confirm: 'নিশ্চিত',
        play: 'চালান', pause: 'থামান', load_media: 'মিডিয়া লোড', media_url: 'মিডিয়া URL পেস্ট করুন',
        send: 'পাঠান', type_message: 'মেসেজ লিখুন…', mic_on: 'মাইক চালু', mic_off: 'মাইক বন্ধ',
        cam_on: 'ক্যামেরা চালু', cam_off: 'ক্যামেরা বন্ধ', send_file: 'ফাইল পাঠান', react: 'রিঅ্যাক্ট',
        joined: 'পার্টিতে যোগ দিয়েছেন', left: 'পার্টি ছেড়েছেন', peer_joined: 'কেউ যোগ দিয়েছে', peer_left: 'কেউ চলে গেছে',
        leave_confirm: 'এই পার্টি ছেড়ে যাবেন?', need_code: 'অনুগ্রহ করে রুম কোড লিখুন',
        need_url: 'অনুগ্রহ করে মিডিয়া URL দিন', language: 'ভাষা', wake_lock: 'স্ক্রিন সচল রাখুন',
        offline_ready: 'অফলাইনে চলার জন্য প্রস্তুত', update_ready: 'নতুন আপডেট আছে — রিলোড করবেন?', reload: 'রিলোড',
        error_generic: 'কিছু একটা ভুল হয়েছে', not_in_room: 'আগে একটি পার্টিতে যোগ দিন', host_only: 'শুধু হোস্ট এটি করতে পারবেন'
      }
    };
    var lang = store('lang') || ((navigator.language || 'en').indexOf('bn') === 0 ? 'bn' : 'en');
    if (!dict[lang]) lang = 'en';

    function t(key) { return (dict[lang] && dict[lang][key]) || dict.en[key] || key; }

    function apply(root) {
      root = root || document;
      $$('[data-i18n]', root).forEach(function (el) { el.textContent = t(el.getAttribute('data-i18n')); });
      $$('[data-i18n-placeholder]', root).forEach(function (el) { el.placeholder = t(el.getAttribute('data-i18n-placeholder')); });
      $$('[data-i18n-title]', root).forEach(function (el) { el.title = t(el.getAttribute('data-i18n-title')); });
      $$('[data-i18n-aria]', root).forEach(function (el) { el.setAttribute('aria-label', t(el.getAttribute('data-i18n-aria'))); });
      document.documentElement.lang = lang;
      document.documentElement.setAttribute('data-lang', lang);
      $$('[data-lang-label]').forEach(function (el) { el.textContent = lang === 'bn' ? 'EN' : 'বাং'; });
    }

    function set(l) {
      if (!dict[l]) return;
      lang = l; store('lang', l); apply();
      document.dispatchEvent(new CustomEvent('sw:lang', { detail: l }));
    }

    return { t: t, apply: apply, set: set, toggle: function () { set(lang === 'bn' ? 'en' : 'bn'); }, get: function () { return lang; } };
  })();
  var t = I18N.t;

  /* ------------------------------------------------------------------ */
  /* UI: toasts + custom modals                                          */
  /* ------------------------------------------------------------------ */
  var UI = (function () {
    var styleInjected = false;

    function injectBaseStyle() {
      if (styleInjected) return; styleInjected = true;
      var s = document.createElement('style');
      s.textContent =
        '.sw-toasts{position:fixed;left:0;right:0;bottom:calc(76px + env(safe-area-inset-bottom));display:flex;flex-direction:column;align-items:center;gap:8px;z-index:9999;pointer-events:none}' +
        '.sw-toast{background:rgba(20,20,28,.94);color:#fff;padding:10px 16px;border-radius:12px;font-size:14px;max-width:86vw;box-shadow:0 6px 20px rgba(0,0,0,.35);opacity:0;transform:translateY(8px);transition:opacity .2s,transform .2s;pointer-events:auto}' +
        '.sw-toast.show{opacity:1;transform:none}' +
        '.sw-modal-backdrop{position:fixed;inset:0;background:rgba(0,0,0,.6);display:flex;align-items:center;justify-content:center;z-index:10000;padding:16px;opacity:0;transition:opacity .15s}' +
        '.sw-modal-backdrop.show{opacity:1}' +
        '.sw-modal{background:var(--surface,#1b1b26);color:var(--text,#f2f2f7);border-radius:18px;padding:20px;width:100%;max-width:360px;box-shadow:0 20px 60px rgba(0,0,0,.5);transform:scale(.96);transition:transform .15s}' +
        '.sw-modal-backdrop.show .sw-modal{transform:none}' +
        '.sw-modal h3{margin:0 0 8px;font-size:18px}.sw-modal p{margin:0 0 14px;opacity:.85;line-height:1.45}' +
        '.sw-modal input{width:100%;box-sizing:border-box;padding:12px;border-radius:10px;border:1px solid rgba(255,255,255,.18);background:rgba(255,255,255,.06);color:inherit;font-size:16px;margin-bottom:14px}' +
        '.sw-modal-actions{display:flex;gap:10px;justify-content:flex-end}' +
        '.sw-modal-actions button{padding:10px 16px;border-radius:10px;border:0;font-size:15px;cursor:pointer;background:rgba(255,255,255,.1);color:inherit}' +
        '.sw-modal-actions button.primary{background:var(--accent,#7c5cff);color:#fff}' +
        '.sw-qr{display:flex;flex-direction:column;align-items:center;gap:10px;margin-bottom:14px}' +
        '.sw-qr .sw-qr-box{background:#fff;padding:12px;border-radius:12px;line-height:0}' +
        '.sw-qr .sw-qr-code{font-weight:700;letter-spacing:3px;font-size:20px}';
      document.head.appendChild(s);
    }

    function toast(msg, ms) {
      injectBaseStyle();
      var host = $('.sw-toasts');
      if (!host) { host = document.createElement('div'); host.className = 'sw-toasts'; host.setAttribute('role', 'status'); host.setAttribute('aria-live', 'polite'); document.body.appendChild(host); }
      var el = document.createElement('div');
      el.className = 'sw-toast'; el.textContent = msg; host.appendChild(el);
      requestAnimationFrame(function () { el.classList.add('show'); });
      setTimeout(function () { el.classList.remove('show'); setTimeout(function () { el.remove(); }, 250); }, ms || 2600);
      return el;
    }

    // Generic modal. opts: {title, body(html|Node), input:{placeholder,value}, actions:[{label,value,primary}]}
    function modal(opts) {
      injectBaseStyle();
      return new Promise(function (resolve) {
        var back = document.createElement('div');
        back.className = 'sw-modal-backdrop';
        var box = document.createElement('div');
        box.className = 'sw-modal'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true');
        if (opts.title) { var h = document.createElement('h3'); h.textContent = opts.title; box.appendChild(h); }
        if (opts.message) { var p = document.createElement('p'); p.textContent = opts.message; box.appendChild(p); }
        if (opts.node) box.appendChild(opts.node);
        var input = null;
        if (opts.input) {
          input = document.createElement('input');
          input.type = 'text'; input.placeholder = opts.input.placeholder || ''; input.value = opts.input.value || '';
          input.autocapitalize = opts.input.upper ? 'characters' : 'off'; input.autocomplete = 'off';
          box.appendChild(input);
        }
        var bar = document.createElement('div'); bar.className = 'sw-modal-actions';
        (opts.actions || [{ label: t('ok'), value: true, primary: true }]).forEach(function (a) {
          var b = document.createElement('button');
          b.type = 'button'; b.textContent = a.label; if (a.primary) b.className = 'primary';
          b.addEventListener('click', function () { close(a.value === 'input' ? (input ? input.value.trim() : '') : a.value); });
          bar.appendChild(b);
        });
        box.appendChild(bar); back.appendChild(box); document.body.appendChild(back);
        requestAnimationFrame(function () { back.classList.add('show'); if (input) input.focus(); });

        function close(val) {
          document.removeEventListener('keydown', onKey);
          back.classList.remove('show');
          setTimeout(function () { back.remove(); }, 160);
          resolve(val);
        }
        function onKey(e) {
          if (e.key === 'Escape') close(null);
          if (e.key === 'Enter' && input) close(input.value.trim());
        }
        back.addEventListener('click', function (e) { if (e.target === back) close(null); });
        document.addEventListener('keydown', onKey);
      });
    }

    return {
      toast: toast,
      modal: modal,
      alert: function (title, message) { return modal({ title: title, message: message }); },
      confirm: function (title, message) {
        return modal({ title: title, message: message, actions: [
          { label: t('cancel'), value: false }, { label: t('confirm'), value: true, primary: true }] });
      },
      prompt: function (title, placeholder, value, upper) {
        return modal({ title: title, input: { placeholder: placeholder, value: value, upper: upper }, actions: [
          { label: t('cancel'), value: null }, { label: t('ok'), value: 'input', primary: true }] });
      }
    };
  })();

  /* ------------------------------------------------------------------ */
  /* Bottom navigation tabs                                              */
  /* ------------------------------------------------------------------ */
  var Nav = (function () {
    var current = null;
    function show(name, silent) {
      var panels = $$('[data-panel]');
      if (!panels.length) return;
      var exists = panels.some(function (p) { return p.getAttribute('data-panel') === name; });
      if (!exists) return;
      current = name;
      panels.forEach(function (p) {
        var on = p.getAttribute('data-panel') === name;
        p.hidden = !on; p.classList.toggle('active', on);
        p.setAttribute('aria-hidden', on ? 'false' : 'true');
      });
      $$('[data-tab]').forEach(function (b) {
        var on = b.getAttribute('data-tab') === name;
        b.classList.toggle('active', on); b.setAttribute('aria-selected', on ? 'true' : 'false');
        if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
      });
      store('tab', name);
      if (!silent && history.replaceState) history.replaceState(null, '', '#' + name);
      document.dispatchEvent(new CustomEvent('sw:tab', { detail: name }));
    }
    function init() {
      $$('[data-tab]').forEach(function (b) {
        b.addEventListener('click', function () { show(b.getAttribute('data-tab')); });
      });
      var fromHash = (location.hash || '').replace('#', '');
      var firstTab = $('[data-tab]');
      show(fromHash || store('tab') || (firstTab && firstTab.getAttribute('data-tab')) || 'home', true);
      window.addEventListener('hashchange', function () { show((location.hash || '').replace('#', ''), true); });
    }
    return { init: init, show: show, current: function () { return current; } };
  })();

  /* ------------------------------------------------------------------ */
  /* Screen Wake Lock                                                    */
  /* ------------------------------------------------------------------ */
  var Wake = (function () {
    var sentinel = null, wanted = false;
    var supported = 'wakeLock' in navigator;

    function acquire() {
      wanted = true;
      if (!supported || sentinel) return Promise.resolve(false);
      return navigator.wakeLock.request('screen').then(function (s) {
        sentinel = s;
        s.addEventListener('release', function () { sentinel = null; });
        syncToggle(true);
        return true;
      }).catch(function (e) { console.warn('[SyncWave] wakeLock', e && e.name); syncToggle(false); return false; });
    }
    function release() {
      wanted = false;
      if (sentinel) { sentinel.release().catch(function () {}); sentinel = null; }
      syncToggle(false);
    }
    function syncToggle(on) {
      $$('[data-action="wakelock"]').forEach(function (el) {
        if ('checked' in el) el.checked = on; else el.classList.toggle('active', on);
      });
    }
    function init() {
      document.addEventListener('visibilitychange', function () {
        if (document.visibilityState === 'visible' && wanted && !sentinel) acquire();
      });
      $$('[data-action="wakelock"]').forEach(function (el) {
        if (!supported) { el.disabled = true; return; }
        el.addEventListener('change', function () { el.checked ? acquire() : release(); });
        if (!('checked' in el)) el.addEventListener('click', function () { sentinel ? release() : acquire(); });
      });
      if (store('wake') === '1') acquire();
    }
    return {
      init: init, acquire: function () { store('wake', '1'); return acquire(); },
      release: function () { store('wake', '0'); release(); }, supported: supported
    };
  })();

  /* ------------------------------------------------------------------ */
  /* QR code generator                                                   */
  /* ------------------------------------------------------------------ */
  var QR = (function () {
    function render(container, text) {
      container.innerHTML = '';
      try {
        if (typeof window.qrcode === 'function') {                // kazuhikoarase/qrcode-generator
          var q = window.qrcode(0, 'M'); q.addData(text); q.make();
          container.innerHTML = q.createSvgTag({ cellSize: 5, margin: 0, scalable: true });
          var svg = $('svg', container); if (svg) { svg.setAttribute('width', 200); svg.setAttribute('height', 200); }
          return;
        }
        if (typeof window.QRCode === 'function') {                // davidshimjs/qrcodejs
          new window.QRCode(container, { text: text, width: 200, height: 200, correctLevel: window.QRCode.CorrectLevel ? window.QRCode.CorrectLevel.M : 0 });
          return;
        }
      } catch (e) { console.warn('[SyncWave] QR lib failed', e); }
      // Online fallback
      var img = new Image(); img.width = 200; img.height = 200; img.alt = 'QR';
      img.src = 'https://api.qrserver.com/v1/create-qr-code/?size=400x400&margin=0&data=' + encodeURIComponent(text);
      container.appendChild(img);
    }

    function show(link, code) {
      var wrap = document.createElement('div'); wrap.className = 'sw-qr';
      var box = document.createElement('div'); box.className = 'sw-qr-box'; wrap.appendChild(box);
      if (code) { var c = document.createElement('div'); c.className = 'sw-qr-code'; c.textContent = code; wrap.appendChild(c); }
      render(box, link);
      return UI.modal({ title: t('show_qr'), message: t('scan_qr'), node: wrap, actions: [{ label: t('close'), value: true, primary: true }] });
    }
    return { render: render, show: show };
  })();

  /* ------------------------------------------------------------------ */
  /* App state & wiring                                                  */
  /* ------------------------------------------------------------------ */
  var App = (function () {
    var state = { room: null, name: store('name') || '', host: false, mic: false, cam: false, inRoom: false };

    function API() { return window.SyncAPI; }
    function Player() { return window.SyncPlayer; }
    function RTC() { return window.SyncRTC; }

    function shareLink() {
      var base = location.origin && location.origin !== 'null' ? location.origin + location.pathname : location.href.split('?')[0].split('#')[0];
      return base + '?room=' + encodeURIComponent(state.room || '');
    }

    function requireRoom() {
      if (!state.inRoom) { UI.toast(t('not_in_room')); return false; }
      return true;
    }

    function setRoomUI(on) {
      state.inRoom = on;
      document.body.classList.toggle('in-room', on);
      $$('[data-room-code]').forEach(function (el) { el.textContent = on ? state.room : '—'; });
      $$('[data-show-in-room]').forEach(function (el) { el.hidden = !on; });
      $$('[data-show-out-room]').forEach(function (el) { el.hidden = on; });
      if (on) Wake.acquire(); else Wake.release();
    }

    function ensureName() {
      if (state.name) return Promise.resolve(state.name);
      var field = first(['#userName', '#displayName', '[data-field="name"]']);
      if (field && field.value.trim()) { state.name = field.value.trim(); store('name', state.name); return Promise.resolve(state.name); }
      return UI.prompt(t('your_name'), t('your_name'), '').then(function (n) {
        state.name = n || ('Guest-' + randomId(3)); store('name', state.name); return state.name;
      });
    }

    function readCode() {
      var f = first(['#roomCode', '#roomInput', '[data-field="room"]']);
      return f ? f.value.trim().toUpperCase() : '';
    }

    /* ---- room lifecycle ---- */
    function enter(code, asHost) {
      state.room = code; state.host = !!asHost;
      return Promise.resolve(invoke(RTC(), ['join', 'joinRoom', 'connect', 'start'], [code, { name: state.name, host: state.host }]))
        .then(function () {
          invoke(API(), ['joinRoom', 'registerRoom', 'touchRoom'], [code, { name: state.name, host: state.host }]);
          setRoomUI(true);
          Nav.show('player');
          UI.toast(t('joined'));
        })
        .catch(function (e) { console.error(e); state.room = null; UI.toast(t('error_generic')); });
    }

    function createRoom() {
      ensureName().then(function () {
        var made = invoke(API(), ['createRoom', 'newRoom'], [{ name: state.name }]);
        return Promise.resolve(made);
      }).then(function (res) {
        var code = (res && (res.id || res.code || res.room)) || (typeof res === 'string' ? res : '') || randomId(6);
        return enter(String(code).toUpperCase(), true);
      });
    }

    function joinRoom(code) {
      code = (code || readCode()).toUpperCase();
      if (!code) return UI.alert(t('join_room'), t('need_code'));
      return ensureName().then(function () { return enter(code, false); });
    }

    function leaveRoom() {
      if (!state.inRoom) return;
      UI.confirm(t('leave_room'), t('leave_confirm')).then(function (ok) {
        if (!ok) return;
        invoke(RTC(), ['leave', 'leaveRoom', 'disconnect', 'stop']);
        invoke(API(), ['leaveRoom']);
        invoke(Player(), ['pause']);
        state.room = null; state.mic = false; state.cam = false;
        setRoomUI(false); Nav.show('home'); UI.toast(t('left'));
        if (history.replaceState) history.replaceState(null, '', location.pathname + '#home');
      });
    }

    /* ---- sharing ---- */
    function copyLink() {
      if (!requireRoom()) return;
      var link = shareLink();
      var done = function () { UI.toast(t('copied')); };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(link).then(done, function () { fallbackCopy(link); done(); });
      else { fallbackCopy(link); done(); }
    }
    function fallbackCopy(text) {
      var ta = document.createElement('textarea'); ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); } catch (e) {} ta.remove();
    }
    function share() {
      if (!requireRoom()) return;
      if (navigator.share) navigator.share({ title: t('app_name'), text: t('room_code') + ': ' + state.room, url: shareLink() }).catch(function () {});
      else copyLink();
    }
    function showQR() { if (requireRoom()) QR.show(shareLink(), state.room); }

    /* ---- player ---- */
    function loadMedia() {
      if (!requireRoom()) return;
      var f = first(['#mediaUrl', '#urlInput', '[data-field="media-url"]']);
      var url = f ? f.value.trim() : '';
      if (!url) return UI.alert(t('load_media'), t('need_url'));
      invoke(Player(), ['load', 'loadUrl', 'setSource'], [url]);
      invoke(RTC(), ['broadcast', 'send'], [{ type: 'media', url: url }]);
    }
    function togglePlay() {
      if (!requireRoom()) return;
      var p = Player();
      var playing = p && (typeof p.isPlaying === 'function' ? p.isPlaying() : p.playing);
      invoke(p, playing ? ['pause'] : ['play']);
    }
    function localFile(e) {
      var file = e.target.files && e.target.files[0];
      if (!file) return;
      invoke(Player(), ['loadFile', 'load'], [file]);
    }

    /* ---- chat / reactions / files ---- */
    function sendChat(e) {
      if (e) e.preventDefault();
      if (!requireRoom()) return;
      var f = first(['#chatInput', '[data-field="chat"]']);
      var msg = f ? f.value.trim() : '';
      if (!msg) return;
      invoke(RTC(), ['sendChat', 'sendMessage', 'chat'], [msg]);
      f.value = ''; f.focus();
    }
    function react(emoji) {
      if (!requireRoom()) return;
      invoke(RTC(), ['sendReaction', 'react'], [emoji]);
    }
    function sendFile(e) {
      if (!requireRoom()) { e.target.value = ''; return; }
      var file = e.target.files && e.target.files[0];
      if (file) invoke(RTC(), ['sendFile', 'shareFile'], [file]);
      e.target.value = '';
    }

    /* ---- calls ---- */
    function toggleMic(btn) {
      if (!requireRoom()) return;
      state.mic = !state.mic;
      invoke(RTC(), ['toggleMic', 'setMic', 'setMicEnabled'], [state.mic]);
      btn.classList.toggle('active', state.mic); btn.setAttribute('aria-pressed', String(state.mic));
      UI.toast(state.mic ? t('mic_on') : t('mic_off'), 1400);
    }
    function toggleCam(btn) {
      if (!requireRoom()) return;
      state.cam = !state.cam;
      invoke(RTC(), ['toggleCam', 'toggleCamera', 'setCam', 'setCamEnabled'], [state.cam]);
      btn.classList.toggle('active', state.cam); btn.setAttribute('aria-pressed', String(state.cam));
      UI.toast(state.cam ? t('cam_on') : t('cam_off'), 1400);
    }

    /* ---- cross-module events ---- */
    function wireModules() {
      // Player → peers: broadcast local transport actions
      ['play', 'pause', 'seek'].forEach(function (evt) {
        listen(Player(), evt, function (data) {
          if (!state.inRoom || (data && data.remote)) return;
          invoke(RTC(), ['broadcast', 'send'], [{ type: evt, data: data }]);
        });
      });
      // Peers → Player: apply remote sync commands
      listen(RTC(), 'sync', function (msg) {
        if (!msg) return;
        var map = { play: 'play', pause: 'pause', seek: 'seek', media: 'load' };
        var fn = map[msg.type];
        if (!fn) return;
        var arg = msg.type === 'media' ? msg.url : (msg.data && msg.data.time !== undefined ? msg.data.time : msg.data);
        invoke(Player(), [fn], arg === undefined ? [] : [arg, { remote: true }]);
      });
      listen(RTC(), 'peer-join', function () { UI.toast(t('peer_joined'), 1600); renderPeers(); });
      listen(RTC(), 'peer-leave', function () { UI.toast(t('peer_left'), 1600); renderPeers(); });
      listen(RTC(), 'peers', renderPeers);
      listen(RTC(), 'error', function (e) { console.error('[SyncRTC]', e); UI.toast(t('error_generic')); });
    }

    function renderPeers() {
      var host = first(['#peerList', '[data-peer-list]']);
      if (!host) return;
      var peers = invoke(RTC(), ['getPeers', 'peers', 'listPeers']) || [];
      if (!Array.isArray(peers)) peers = Object.keys(peers).map(function (k) { return peers[k]; });
      host.innerHTML = peers.map(function (p) {
        var n = escapeHtml(p.name || p.id || '?');
        return '<li class="peer"><span class="avatar">' + n.charAt(0).toUpperCase() + '</span><span class="peer-name">' + n +
          (p.role ? ' <small>' + escapeHtml(p.role) + '</small>' : '') + '</span></li>';
      }).join('');
    }

    /* ---- delegated action buttons ---- */
    function bindActions() {
      document.addEventListener('click', function (e) {
        var el = e.target.closest ? e.target.closest('[data-action]') : null;
        if (!el) return;
        var a = el.getAttribute('data-action');
        switch (a) {
          case 'create-room': createRoom(); break;
          case 'join-room': joinRoom(); break;
          case 'leave-room': leaveRoom(); break;
          case 'copy-link': copyLink(); break;
          case 'share': share(); break;
          case 'show-qr': showQR(); break;
          case 'load-media': loadMedia(); break;
          case 'toggle-play': togglePlay(); break;
          case 'toggle-mic': toggleMic(el); break;
          case 'toggle-cam': toggleCam(el); break;
          case 'react': react(el.getAttribute('data-emoji') || el.textContent.trim()); break;
          case 'lang-toggle': I18N.toggle(); break;
          case 'pick-file': { var fi = first(['#fileInput', '[data-field="file"]']); if (fi) fi.click(); break; }
          case 'pick-local': { var li = first(['#localFile', '[data-field="local-file"]']); if (li) li.click(); break; }
        }
      });
      var chatForm = first(['#chatForm', '[data-form="chat"]']);
      if (chatForm) chatForm.addEventListener('submit', sendChat);
      else bind(['[data-action="send-chat"]'], 'click', sendChat);
      var fileIn = first(['#fileInput', '[data-field="file"]']); if (fileIn) fileIn.addEventListener('change', sendFile);
      var localIn = first(['#localFile', '[data-field="local-file"]']); if (localIn) localIn.addEventListener('change', localFile);
      var nameIn = first(['#userName', '#displayName', '[data-field="name"]']);
      if (nameIn) { if (state.name) nameIn.value = state.name; nameIn.addEventListener('change', function () { state.name = nameIn.value.trim(); store('name', state.name); }); }
      var codeIn = first(['#roomCode', '#roomInput', '[data-field="room"]']);
      if (codeIn) codeIn.addEventListener('keydown', function (e) { if (e.key === 'Enter') joinRoom(); });
    }

    function init() {
      invoke(API(), ['init']);
      invoke(Player(), ['init', 'mount']);
      invoke(RTC(), ['init', 'setup']);
      bindActions();
      wireModules();
      setRoomUI(false);
      // Deep link: ?room=CODE
      var q = new URLSearchParams(location.search).get('room');
      if (q) {
        var c = $('#roomCode, #roomInput, [data-field="room"]'); if (c) c.value = q.toUpperCase();
        joinRoom(q);
      }
    }

    return { init: init, state: state, createRoom: createRoom, joinRoom: joinRoom, leaveRoom: leaveRoom };
  })();

  /* ------------------------------------------------------------------ */
  /* Service worker                                                      */
  /* ------------------------------------------------------------------ */
  function registerSW() {
    if (!('serviceWorker' in navigator)) return;
    if (!/^https?:$/.test(location.protocol)) return; // file:// / WebView asset loaders skip
    navigator.serviceWorker.register('sw.js').then(function (reg) {
      if (reg.waiting && navigator.serviceWorker.controller) promptUpdate(reg);
      reg.addEventListener('updatefound', function () {
        var nw = reg.installing; if (!nw) return;
        nw.addEventListener('statechange', function () {
          if (nw.state === 'installed') {
            if (navigator.serviceWorker.controller) promptUpdate(reg);
            else UI.toast(t('offline_ready'));
          }
        });
      });
    }).catch(function (e) { console.warn('[SyncWave] SW register failed', e); });

    var reloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', function () {
      if (reloading) return; reloading = true; location.reload();
    });
  }
  function promptUpdate(reg) {
    UI.modal({ title: t('app_name'), message: t('update_ready'), actions: [
      { label: t('cancel'), value: false }, { label: t('reload'), value: true, primary: true }] })
      .then(function (ok) { if (ok && reg.waiting) reg.waiting.postMessage({ type: 'SKIP_WAITING' }); });
  }

  /* ------------------------------------------------------------------ */
  /* Boot                                                                */
  /* ------------------------------------------------------------------ */
  function boot() {
    I18N.apply();
    Nav.init();
    Wake.init();
    App.init();
    registerSW();
  }

  window.SyncApp = { I18N: I18N, UI: UI, Nav: Nav, Wake: Wake, QR: QR, state: App.state, version: '1.0.0' };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
