// ==UserScript==
// @name         Bitsler Betbot Dice — Standalone
// @namespace    https://www.bitsler.com
// @version      3.3
// @description  Bot Dice para Bitsler — sem dados sensíveis, token detectado automaticamente pela sessão do browser
// @author       DiceRoll Pro
// @match        https://www.bitsler.com/*
// @match        https://bitsler.com/*
// @grant        none
// @run-at       document-start
// @noframes
// ==/UserScript==

(function () {
  'use strict';

  // ── DIAGNOSTIC BEACON ─────────────────────────────────────────────────────
  function setBeacon() {}
  setBeacon('yellow', 'Betbot v2.7 — script loaded at document-start');
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => setBeacon('yellow', 'Betbot v2.7 — DOM ready, awaiting init()'));
  }

  const BET_URL  = 'https://www.bitsler.com/api/bet-dice';
  const SEED_URL = 'https://www.bitsler.com/api/change-seeds';
  const MAX_ROLL = 99.99;
  const LS_CFG   = 'drp_betbot_cfg';
  const LS_ITVL  = 'drp_betbot_itvl';
  const LS_POS   = 'drp_betbot_pos';

  // ── Token capture ─────────────────────────────────────────────────────────
  let _capturedToken  = null;
  let _tokenSource    = null; // 'intercept' | 'auto' | 'manual'
  let _lastIntercept  = { url: '', body: '' };

  function _tryExtract(body, headers) {
    if (typeof body === 'string') {
      if (body.includes('access_token')) {
        const t = new URLSearchParams(body).get('access_token');
        if (t && t.length > 10) return t;
      }
      if (body.startsWith('{')) {
        try { const t = JSON.parse(body)?.access_token; if (t) return t; } catch {}
      }
    }
    if (body instanceof URLSearchParams) { const t = body.get('access_token'); if (t) return t; }
    if (typeof FormData !== 'undefined' && body instanceof FormData) {
      const t = body.get?.('access_token'); if (t) return t;
    }
    const auth = headers?.['Authorization'] || headers?.['authorization'] || '';
    if (auth) { const t = auth.replace(/^Bearer\s+/i, ''); if (t.length > 10) return t; }
    return null;
  }

  const _origFetch = window.fetch;
  window.fetch = function (input, init) {
    const url = typeof input === 'string' ? input : (input?.url || '');
    if (url.includes('/api/')) {
      _lastIntercept = { url, body: String(init?.body || '').slice(0, 400) };
      const t = _tryExtract(init?.body, init?.headers);
      if (t) { _capturedToken = t; _tokenSource = 'intercept'; }
    }
    return _origFetch.apply(this, arguments);
  };

  const _OrigXHR = window.XMLHttpRequest;
  window.XMLHttpRequest = function () {
    const xhr = new _OrigXHR();
    const origOpen = xhr.open.bind(xhr);
    xhr.open = function (m, u) { xhr._url = u; return origOpen.apply(this, arguments); };
    const origSend = xhr.send.bind(xhr);
    xhr.send = function (body) {
      if (xhr._url?.includes('/api/')) {
        _lastIntercept = { url: xhr._url, body: String(body || '').slice(0, 400) };
        const t = _tryExtract(body, {});
        if (t) { _capturedToken = t; _tokenSource = 'intercept'; }
      }
      return origSend.apply(this, arguments);
    };
    return xhr;
  };
  window.XMLHttpRequest.prototype = _OrigXHR.prototype;

  // ── Token search ──────────────────────────────────────────────────────────
  function searchToken() {
    function isToken(v) { return typeof v === 'string' && v.length > 15 && !v.includes(' ') && !v.startsWith('http'); }
    function findInObj(obj, depth) {
      if (!obj || typeof obj !== 'object' || depth > 6) return null;
      for (const k of Object.keys(obj)) {
        const kl = k.toLowerCase();
        if ((kl.includes('token') || kl.includes('access')) && isToken(obj[k])) return obj[k];
        const r = findInObj(obj[k], depth + 1);
        if (r) return r;
      }
      return null;
    }
    // Vue 2 global store
    try { if (window.__vue_store__) { const t = findInObj(window.__vue_store__.state, 0); if (t) return t; } } catch {}
    // Vue 3 app instance
    try {
      const app = window.__vue_app__ || document.querySelector('#app')?.__vue_app__;
      if (app) { const t = findInObj(app.config?.globalProperties?.$store?.state, 0); if (t) return t; }
    } catch {}
    // localStorage / sessionStorage — both raw and JSON values
    for (const st of [localStorage, sessionStorage]) {
      try {
        for (let i = 0; i < st.length; i++) {
          const k = st.key(i); if (!k) continue;
          const kl = k.toLowerCase();
          const v = st.getItem(k); if (!v) continue;
          // raw string key that looks like a token
          if ((kl.includes('token') || kl.includes('access')) && isToken(v)) return v;
          // JSON object stored under any key — scan its fields
          if (v.startsWith('{')) {
            try {
              const obj = JSON.parse(v);
              const t = findInObj(obj, 0);
              if (t) return t;
            } catch {}
          }
        }
      } catch {}
    }
    return null;
  }

  function diagnose() {
    return [
      `Token capturado: ${_capturedToken ? '✓ ' + _capturedToken.slice(0,10) + '...' : '✗'}`,
      `Último URL: ${_lastIntercept.url || '(nenhum)'}`,
      `Body: ${_lastIntercept.body || '(vazio)'}`,
      `Store/storage: ${searchToken() ? '✓ encontrado' : '✗ não encontrado'}`,
    ].join('\n');
  }

  // ── Config ────────────────────────────────────────────────────────────────
  const CURRENCY_MINS = {
    btslr:'1', usdt:'0.001', usdc:'0.001', btc:'0.00000001', eth:'0.00001',
    ltc:'0.0001', doge:'0.1', trx:'1', bnb:'0.0001', xrp:'0.01',
    sol:'0.001', matic:'0.1',
  };
  const DEFAULTS = {
    currency:'btslr', amount:'1', chance:49.5, direction:'under',
    workers:3, delayMs:0, stopOnHit:true, maxHits:0, copyFmt:'bet',
  };
  let _cfg = (() => {
    try {
      const saved = JSON.parse(localStorage.getItem(LS_CFG) || '{}');
      return { ...DEFAULTS, ...saved, currency:'btslr', amount:'1' };
    }
    catch { return { ...DEFAULTS }; }
  })();
  function saveCfg() { localStorage.setItem(LS_CFG, JSON.stringify(_cfg)); }

  // ── Interval parser ───────────────────────────────────────────────────────
  function parseIntervalValues(input) {
    if (!input?.trim()) return [];
    const r2 = n => Math.round(n * 100) / 100;
    const ok = n => typeof n === 'number' && !isNaN(n) && n >= 0 && n <= 99.99;
    const set = new Set();
    input = input.replace(/\b(\d{1,2})\.(xx|XX|\?\?)\b/g, (_, n) => {
      const b = parseInt(n, 10); return `${b}.00 a ${r2(b + 0.99)}`;
    });
    const rangeRe = /(\d{1,2}(?:[.,]\d{1,2})?)\s*(?:a|e|até|to|–|—|-)\s*(\d{1,2}(?:[.,]\d{1,2})?)/gi;
    let m;
    while ((m = rangeRe.exec(input)) !== null) {
      const lo = r2(Math.min(parseFloat(m[1].replace(',','.')), parseFloat(m[2].replace(',','.'))));
      const hi = r2(Math.max(parseFloat(m[1].replace(',','.')), parseFloat(m[2].replace(',','.'))));
      const cnt = Math.round((hi - lo) / 0.01) + 1;
      if (cnt > 10000) continue;
      for (let v = lo; v <= hi + 1e-9; v = r2(v + 0.01)) set.add(r2(v));
    }
    const brRe = /[(\[]\s*(\d{1,2}(?:[.,]\d{1,2})?)\s*[)\]]/g; brRe.lastIndex = 0;
    while ((m = brRe.exec(input)) !== null) { const n = r2(parseFloat(m[1].replace(',','.'))); if (ok(n)) set.add(n); }
    const stripped = input
      .replace(/(\d{1,2}(?:[.,]\d{1,2})?)\s*(?:a|e|até|to|–|—|-)\s*(\d{1,2}(?:[.,]\d{1,2})?)/gi, '')
      .replace(/[(\[]\s*(\d{1,2}(?:[.,]\d{1,2})?)\s*[)\]]/g, '').replace(/[()[\]]/g, '');
    const numRe = /\b(\d{1,2}[.,]\d{2})\b/g;
    while ((m = numRe.exec(stripped)) !== null) { const n = r2(parseFloat(m[1].replace(',','.'))); if (ok(n)) set.add(n); }
    return [...set].filter(n => ok(n)).sort((a, b) => a - b);
  }

  function detectIntervalInText(text) {
    const brRe = /[(\[]\s*(\d{1,2}[.,]\d{1,2})\s*[)\]]/g;
    const brackets = []; let m; brRe.lastIndex = 0;
    while ((m = brRe.exec(text)) !== null) brackets.push(m[0].trim());
    if (brackets.length >= 2) return brackets.join(' ');
    const range = text.match(/\b(\d{1,2}[.,]\d{2})\s*(?:a|e|até|to|–|—|-)\s*(\d{1,2}[.,]\d{2})\b/i);
    return range ? range[0] : null;
  }

  // ── State ─────────────────────────────────────────────────────────────────
  let _values = parseIntervalValues(localStorage.getItem(LS_ITVL) || '');
  let _running = false, _hits = [], _bets = 0, _errors = 0, _lastError = '';
  let _rateWin = [], _lastDetected = '', _detCount = 0;
  let _balance = null;
  let _abortCtrl = new AbortController();
  let _updateUI = () => {};

  // ── Bet ───────────────────────────────────────────────────────────────────
  function buildBody(token) {
    const isOver = _cfg.direction === 'over';
    const target = isOver ? (MAX_ROLL - parseFloat(_cfg.chance)).toFixed(2) : parseFloat(_cfg.chance).toFixed(2);
    return new URLSearchParams({ access_token: token, amount: parseFloat(_cfg.amount).toFixed(8), over: String(isOver), target, currency: _cfg.currency.toLowerCase() }).toString();
  }

  async function placeBet(token, signal) {
    const res = await fetch(BET_URL, { method:'POST', headers:{'Content-Type':'application/x-www-form-urlencoded'}, body:buildBody(token), signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (data?.success === false) throw new Error(data?.error || data?.message || 'API recusou');
    return data;
  }

  function extractResult(data) {
    const d = data?.data ?? data?.game ?? data ?? {};
    const result = parseFloat(d.result ?? d.roll);
    if (isNaN(result)) return null;
    const id  = d.id ?? d.betId ?? d.bet_id ?? data?.id ?? null;
    const bal = d.new_balance ?? d.balance ?? data?.new_balance ?? data?.balance ?? null;
    return { result, id: id ? String(id) : null, balance: bal != null ? parseFloat(bal) : null };
  }

  function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

  // ── Workers ───────────────────────────────────────────────────────────────
  async function runWorker(getTok, signal) {
    while (_running) {
      const token = getTok();
      if (!token) { await sleep(1000); continue; }
      try {
        const data = await placeBet(token, signal);
        _bets++;
        const ts = Date.now(); _rateWin.push(ts);
        if (_rateWin.length > 600) _rateWin.shift();
        const r = extractResult(data);
        if (r) onResult(r);
        else _updateUI();
        _lastError = '';
        if (_cfg.delayMs > 0) await sleep(_cfg.delayMs);
      } catch (err) {
        if (err.name === 'AbortError') return;
        _errors++; _lastError = err.message; _updateUI();
        await sleep(Math.max(_cfg.delayMs || 0, 500));
      }
    }
  }

  function startWorkers(getTok) {
    if (_running) return; _running = true;
    _abortCtrl = new AbortController();
    _bets = 0; _errors = 0; _lastError = ''; _hits = []; _rateWin = []; _balance = null;
    const n = Math.max(1, parseInt(_cfg.workers) || 3);
    for (let i = 0; i < n; i++) runWorker(getTok, _abortCtrl.signal);
  }

  function stopWorkers() { _running = false; _abortCtrl.abort(); }

  // ── Result ────────────────────────────────────────────────────────────────
  function onResult(r) {
    if (r.balance != null) _balance = r.balance;
    const r2n = Math.round(r.result * 100) / 100;
    const isHit = _values.length > 0 && _values.some(v => Math.abs(v - r2n) < 0.005);
    if (isHit && _running) {
      _hits.push({ num: r2n, id: r.id, ts: Date.now() });
      const limit = parseInt(_cfg.maxHits) || 0;
      if (limit > 0 ? _hits.length >= limit : _cfg.stopOnHit) stopWorkers();
    }
    _updateUI(r2n, isHit);
  }

  function getRPS() {
    const cutoff = Date.now() - 60_000;
    _rateWin = _rateWin.filter(t => t >= cutoff);
    return (_rateWin.length / 60).toFixed(1);
  }

  // ── Format / Chat ──────────────────────────────────────────────────────────
  function formatHits(fmt) {
    if (!_hits.length) return '';
    const ids = _hits.map(h => h.id ? `#${h.id}` : h.num.toFixed(2));
    if (fmt === 'comma') return ids.join(', ');
    if (fmt === 'bet')   return _hits.map(h => h.id ? `#${h.id} ${h.num.toFixed(2)}` : h.num.toFixed(2)).join(' ');
    if (fmt === 'num')   return _hits.map(h => h.num.toFixed(2)).join(' ');
    return ids.join(' ');
  }

  function sendToChat(text, autoSend) {
    const input = document.getElementById('msg-input');
    const btn   = document.getElementById('sendMsg');
    if (!input) { (window._bbToast || console.log)('Chat não encontrado'); return; }
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
    if (setter) setter.call(input, text); else input.value = text;
    input.dispatchEvent(new Event('input',  { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    if (autoSend && btn) setTimeout(() => { if (input.value.trim()) btn.click(); }, 120);
    else { input.focus(); input.setSelectionRange(text.length, text.length); }
  }

  // ── UI ────────────────────────────────────────────────────────────────────
  function init() {
    if (document.getElementById('drp-bb')) return;

    const fl = document.createElement('link');
    fl.rel = 'stylesheet';
    fl.href = 'https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@400;500;600;700&family=JetBrains+Mono:wght@400;700&display=swap';
    document.head.appendChild(fl);

    if (!document.getElementById('drp-bb-crit')) {
      const cs = document.createElement('style');
      cs.id = 'drp-bb-crit';
      cs.textContent = [
        '#bb-wrap{position:fixed!important;z-index:2147483647!important;bottom:20px!important;right:20px!important;',
        'width:min(96px,25vw)!important;display:flex!important;flex-direction:column!important;',
        'align-items:flex-end!important;gap:6px!important;touch-action:none!important;pointer-events:none!important}',
        '#bb-tabscard{pointer-events:auto!important}',
        '#bb-toggle{display:flex!important;align-items:center!important;justify-content:center!important;',
        'flex-direction:column!important;pointer-events:auto!important;touch-action:none!important;cursor:grab!important}',
        '#bb-dock.open{pointer-events:auto!important}',
        '#bb-cfgpanel.open{pointer-events:auto!important}',
      ].join('');
      document.head.appendChild(cs);
    }

    const root = document.createElement('div');
    root.id = 'drp-bb';

    const currencies = ['btslr','usdt','usdc','btc','eth','ltc','doge','trx','bnb','xrp','sol'];

    root.innerHTML = `
<style>
#drp-bb {
  --bg:    oklch(0.18 0.025 260);
  --sf:    oklch(0.22 0.028 260);
  --sf2:   oklch(0.26 0.03  260);
  --bd:    oklch(0.32 0.03  260);
  --fg:    oklch(0.96 0.01  250);
  --mu:    oklch(0.68 0.02  255);
  --pr:    oklch(0.74 0.19  152);
  --prdk:  oklch(0.15 0.03  160);
  --dn:    oklch(0.65 0.22   25);
  --ac:    oklch(0.72 0.18   45);
  --wa:    oklch(0.78 0.16   85);
  --gp: linear-gradient(135deg, oklch(0.78 0.2 152), oklch(0.68 0.18 165));
  --gd: linear-gradient(135deg, oklch(0.70 0.22 25), oklch(0.58 0.2  15));
  --gs: 0 6px 20px -6px oklch(0.74 0.19 152 / 0.55);
  --ge: 0 6px 20px -6px oklch(0.65 0.22  25 / 0.50);
  --ff: 'Space Grotesk', system-ui, sans-serif;
  --fm: 'JetBrains Mono', monospace;
  --r: 14px;
}
#drp-bb * { box-sizing:border-box; font-family:var(--ff); }
#drp-bb .mono { font-family:var(--fm); font-feature-settings:"tnum"; }
@keyframes bbp { 0%,100%{opacity:1} 50%{opacity:.25} }
@keyframes bbs { 0%{transform:scale(1)} 50%{transform:scale(1.15)} 100%{transform:scale(1)} }

/* ── Wrap ── */
#bb-wrap {
  position:fixed !important; z-index:2147483647 !important;
  bottom:20px !important; right:20px !important;
  width:min(96px,25vw);
  display:flex; flex-direction:column; align-items:flex-end; gap:6px;
  touch-action:none; pointer-events:none !important;
}
#bb-dock.open { pointer-events:auto !important; }
#bb-cfgpanel.open { pointer-events:auto !important; }

/* ── Toggle (4th tab — drag handle + open/close) ── */
#bb-toggle {
  flex:1; display:flex; flex-direction:column; align-items:center; justify-content:center;
  gap:3px; padding:9px 4px 7px; border:none; background:none;
  cursor:grab; user-select:none; position:relative; touch-action:none;
  color:var(--mu); transition:color .2s;
}
#bb-toggle:active { cursor:grabbing; }
#bb-toggle.on  { color:var(--pr); }
#bb-toggle.err { color:var(--dn); }
#bb-det-badge {
  display:none; position:absolute; top:4px; right:12%;
  background:oklch(0.55 0.22 260); color:white;
  font-size:8px; font-weight:700; padding:1px 4px;
  border-radius:8px; pointer-events:none;
}

/* ── Dock ── */
#bb-dock {
  width:100%; display:flex; flex-direction:column; gap:6px;
  overflow:hidden; max-height:0; opacity:0;
  pointer-events:none;
  /* close: fade out first, then collapse instantly */
  transition:opacity .22s ease, max-height 0s .22s;
}
#bb-dock.open {
  max-height:600px; opacity:1; pointer-events:auto;
  /* open: expand instantly, then fade in */
  transition:opacity .22s ease, max-height 0s 0s;
}

/* ── Cards ── */
.bb-card {
  width:100%; background:var(--sf); border:1px solid var(--bd);
  border-radius:var(--r); overflow:hidden;
  box-shadow:0 4px 20px oklch(0 0 0/.4), 0 1px 0 oklch(1 0 0/.04) inset;
}

/* Stats card */
#bb-stats {
  display:grid; grid-template-columns:1fr auto 1fr;
  align-items:center; padding:7px 10px 5px; gap:4px;
}
.bb-sl { display:flex; align-items:center; gap:4px; }
#bb-sdt {
  width:7px; height:7px; border-radius:50%; background:var(--bd);
  flex-shrink:0; transition:background .3s;
}
#bb-sdt.on  { background:var(--pr); animation:bbp 1.2s ease-in-out infinite; }
#bb-sdt.err { background:var(--dn); }
#bb-srps { font-size:9px; color:var(--mu); font-weight:600; }
#bb-sroll {
  font-size:22px; font-weight:800; color:var(--fg); font-family:var(--fm);
  text-align:center; line-height:1; letter-spacing:-1px; transition:color .3s;
}
#bb-sroll.hit { color:var(--pr); animation:bbs .4s ease; }
#bb-sbets { font-size:9px; color:var(--mu); font-weight:600; text-align:right; }
#bb-sbal-row {
  display:flex; justify-content:space-between; align-items:baseline;
  padding:0 10px 7px; border-top:1px solid oklch(0.26 0.025 260);
}
#bb-sbal-cur { font-size:9px; font-weight:700; color:var(--mu); letter-spacing:.5px; text-transform:uppercase; }
#bb-sbal { font-size:12px; font-weight:700; color:var(--fg); font-family:var(--fm); transition:color .3s; }
#bb-sbal.up   { color:var(--pr); }
#bb-sbal.down { color:var(--dn); }

/* Target interval row */
#bb-target-row {
  display:flex; gap:5px; align-items:center; padding:3px 8px 6px;
}
#bb-target-row .bb-inp { font-size:11px; padding:6px 8px; min-width:0; }
#bb-target-row .bb-btn { padding:6px 9px; font-size:11px; flex-shrink:0; }
#bb-itvl-sum-wrap { padding:0 8px 5px; min-height:0; }
.bb-itvl-sum { font-size:10px; min-height:12px; }

/* Detected interval strip */
#bb-det {
  display:none; align-items:center; gap:4px;
  padding:5px 8px 6px; border-top:1px solid var(--bd);
  background:oklch(0.20 0.05 240);
}
#bb-det.vis { display:flex; }
#bb-det-lbl { font-size:9px; color:oklch(0.72 0.18 240); font-weight:700; flex-shrink:0; }
#bb-det-txt { flex:1; font-size:10px; color:var(--fg); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font-family:var(--fm); }

/* Action card */
#bb-act { display:flex; padding:8px 8px; }
#bb-main {
  flex:1; height:44px; border-radius:10px; border:none;
  font-size:14px; font-weight:700; cursor:pointer; font-family:var(--ff);
  background:var(--gp); color:var(--prdk); box-shadow:var(--gs);
  display:flex; align-items:center; justify-content:center; gap:6px;
  transition:transform .1s, opacity .15s;
}
#bb-main:active { transform:scale(0.97); }
#bb-main.stop { background:var(--gd); color:oklch(0.97 0 0); box-shadow:var(--ge); }
#bb-main:disabled { opacity:.35; cursor:not-allowed; transform:none; }
#bb-dot { width:11px; height:11px; border-radius:50%; background:var(--bd); transition:background .3s; }
#bb-dot.on  { background:var(--pr); animation:bbp 1.2s ease-in-out infinite; }
#bb-dot.err { background:var(--dn); }
#bb-errrow { font-size:10px; color:var(--dn); padding:0 10px 7px; word-break:break-all; display:none; }
#bb-errrow.vis { display:block; }

/* Tabs card */
#bb-tabscard { width:auto; }
#bb-dock.open ~ #bb-tabscard { width:100%; }
#bb-tabs { display:flex; }
.bbt {
  flex:1; display:flex; flex-direction:column; align-items:center; justify-content:center;
  gap:3px; padding:9px 4px 7px; border:none; background:none; cursor:pointer;
  color:var(--mu); font-family:var(--ff); position:relative; transition:color .2s;
}
.bbt svg { width:18px; height:18px; stroke:currentColor; fill:none; stroke-width:2; stroke-linecap:round; stroke-linejoin:round; }
.bbt-l { font-size:10px; font-weight:600; display:none; }
.bbt.on { color:var(--pr); }
.bbt.on::after {
  content:''; position:absolute; bottom:0; left:16%; right:16%;
  height:2px; border-radius:2px 2px 0 0; background:var(--gp);
}
.bbt-badge { display:none; position:absolute; top:4px; right:12%; background:oklch(0.55 0.22 260); color:white; font-size:8px; font-weight:700; padding:1px 4px; border-radius:8px; }
.bbt-badge.vis { display:block; }

/* ── Config panel ── */
#bb-cfgpanel {
  width:100%; overflow:hidden; max-height:0; opacity:0;
  transition:opacity .22s ease, max-height 0s .22s;
  border-radius:var(--r);
}
#bb-cfgpanel.open {
  max-height:68vh; opacity:1;
  background:var(--bg); border:1px solid var(--bd);
  box-shadow:0 4px 20px oklch(0 0 0/.4);
  transition:opacity .22s ease, max-height 0s 0s;
}
#bb-cfghd {
  display:flex; align-items:center; gap:8px;
  padding:10px 14px 8px; border-bottom:1px solid var(--bd);
  background:var(--sf); flex-shrink:0;
}
#bb-cfgtitle { font-size:13px; font-weight:700; color:var(--fg); flex:1; }
.btp { font-size:10px; font-weight:700; padding:3px 8px; border-radius:20px; cursor:pointer; white-space:nowrap; border:1px solid; }
.btp.ok  { background:oklch(0.15 0.04 152); color:var(--pr);  border-color:oklch(0.28 0.07 152); }
.btp.bad { background:oklch(0.20 0.05  25); color:var(--dn);  border-color:oklch(0.30 0.08  25); }
#bb-cfgclose { background:none; border:none; cursor:pointer; color:var(--mu); font-size:20px; padding:2px 4px; line-height:1; border-radius:6px; }
#bb-cfgclose:hover { color:var(--fg); background:var(--sf2); }
/* reduced horizontal padding to give form fields more room */
#bb-cfgcnt { max-height:calc(68vh - 40px); overflow-y:auto; padding:10px 8px; display:flex; flex-direction:column; gap:10px; scrollbar-width:thin; }
#bb-cfgcnt::-webkit-scrollbar { width:3px; }
#bb-cfgcnt::-webkit-scrollbar-thumb { background:var(--bd); border-radius:2px; }

/* Panes */
.bb-pane { display:none; flex-direction:column; gap:10px; }
.bb-pane.active { display:flex; }

/* Section card */
.bb-sec { background:var(--sf); border:1px solid var(--bd); border-radius:12px; overflow:hidden; box-shadow:0 1px 0 oklch(1 0 0/.04) inset; }
.bb-sec-hd { display:flex; align-items:flex-end; justify-content:space-between; padding:10px 14px 8px; border-bottom:1px solid var(--bd); }
.bb-sup  { font-size:9px; font-weight:700; color:var(--mu); letter-spacing:.6px; text-transform:uppercase; }
.bb-stit { font-size:15px; font-weight:700; color:var(--fg); line-height:1.15; }
.bb-scnt { font-size:11px; color:var(--mu); font-weight:500; }
.bb-sec-b { padding:12px 14px; display:flex; flex-direction:column; gap:9px; }

/* Fields */
.bb-lbl { font-size:10px; font-weight:600; color:var(--mu); letter-spacing:.4px; margin-bottom:3px; }
.bb-row { display:flex; gap:7px; align-items:center; }
.bb-inp {
  flex:1; min-width:0; padding:9px 11px;
  background:oklch(0.27 0.03 260); border:1px solid var(--bd);
  border-radius:9px; color:var(--fg); font-size:13px; outline:none;
  transition:border-color .2s; width:100%;
}
.bb-inp:focus { border-color:var(--pr); }
.bb-inp::placeholder { color:var(--mu); opacity:.6; }
.bb-sel {
  flex:1; min-width:0; padding:9px 11px; width:100%;
  background:oklch(0.27 0.03 260); border:1px solid var(--bd);
  border-radius:9px; color:var(--fg); font-size:13px; outline:none; cursor:pointer;
}

/* Aposta grid — 2-column compact layout */
.bb-ag { display:grid; grid-template-columns:1fr 1fr; gap:6px; padding:8px; }
/* min-width:0 on grid cells prevents blowout when inputs have intrinsic width */
.bb-af { display:flex; flex-direction:column; gap:3px; min-width:0; }
.bb-aspan { grid-column:1 / -1; }
.bb-ag .bb-lbl { font-size:9px; margin-bottom:0; }
.bb-ag .bb-inp { padding:7px 6px; font-size:12px; }
.bb-ag .bb-sel { padding:7px 6px; font-size:12px; }
.bb-ag .bb-step { width:100%; }
.bb-ag .bb-step-b { width:28px; height:32px; }
.bb-ag .bb-step-v { min-width:0; flex:1; font-size:13px; }

/* Buttons */
.bb-btn { padding:9px 13px; border-radius:9px; border:none; font-size:12px; font-weight:700; cursor:pointer; white-space:nowrap; font-family:var(--ff); transition:opacity .15s, transform .1s; }
.bb-btn:active { transform:scale(0.96); }
.bb-btn.ghost { background:var(--sf2); color:var(--mu); border:1px solid var(--bd); }
.bb-btn.ghost:hover { color:var(--fg); }
.bb-btn.prim  { background:var(--gp); color:var(--prdk); box-shadow:var(--gs); }

/* Segment */
.bb-segctl { display:flex; border-radius:9px; overflow:hidden; background:oklch(0.27 0.03 260); border:1px solid var(--bd); }
.bb-seg { flex:1; padding:9px 6px; border:none; cursor:pointer; font-size:12px; font-weight:600; color:var(--mu); background:none; font-family:var(--ff); transition:background .2s, color .2s; }
.bb-seg.on { background:var(--gp); color:var(--prdk); }

/* Stepper */
.bb-step { display:inline-flex; align-items:center; background:oklch(0.27 0.03 260); border:1px solid var(--bd); border-radius:9px; overflow:hidden; }
.bb-step-b { width:38px; height:38px; border:none; cursor:pointer; background:none; color:var(--mu); font-size:19px; font-weight:300; font-family:var(--ff); display:flex; align-items:center; justify-content:center; transition:background .15s, color .15s; }
.bb-step-b:hover { background:var(--sf2); color:var(--fg); }
.bb-step-v { min-width:44px; width:44px; text-align:center; font-size:14px; font-weight:700; color:var(--fg); background:none; border:none; outline:none; padding:0; cursor:text; -moz-appearance:textfield; }
.bb-step-v::-webkit-outer-spin-button, .bb-step-v::-webkit-inner-spin-button { -webkit-appearance:none; margin:0; }

/* Toggle switch */
.bb-sw-row { display:flex; align-items:center; justify-content:space-between; padding:2px 0; }
.bb-sw-lbl { font-size:13px; color:var(--fg); font-weight:500; }
.bb-sw { position:relative; width:44px; height:24px; flex-shrink:0; }
.bb-sw input { opacity:0; width:0; height:0; position:absolute; }
.bb-sw-track { position:absolute; inset:0; border-radius:24px; cursor:pointer; background:var(--bd); transition:background .2s; }
.bb-sw-track:before { content:''; position:absolute; width:18px; height:18px; left:3px; bottom:3px; border-radius:50%; background:white; transition:transform .2s; }
.bb-sw input:checked ~ .bb-sw-track { background:var(--pr); }
.bb-sw input:checked ~ .bb-sw-track:before { transform:translateX(20px); }

/* Misc */
.bb-hint { font-size:11px; color:var(--mu); line-height:1.55; padding:8px 10px; background:oklch(0.20 0.03 260); border-radius:8px; border:1px solid var(--bd); }
.bb-hint b { color:var(--wa); font-weight:600; }
.bb-diag-out { display:none; font-size:10px; color:var(--mu); font-family:var(--fm); background:oklch(0.15 0.02 260); border:1px solid var(--bd); border-radius:8px; padding:8px; white-space:pre-wrap; word-break:break-all; max-height:100px; overflow-y:auto; }
.bb-itvl-sum { font-size:10px; min-height:12px; }
.bb-warn { font-size:11px; color:var(--wa); text-align:center; }

/* Seed row */
#bb-seed-row { display:flex; gap:5px; align-items:center; }
#bb-seed-out { font-size:9px; color:var(--mu); font-family:var(--fm); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; min-width:0; flex:1; }

/* Hits */
.bb-empty { display:flex; flex-direction:column; align-items:center; padding:28px 16px; gap:8px; text-align:center; }
.bb-empty-ico { color:var(--mu); opacity:.4; margin-bottom:4px; }
.bb-empty-t { font-size:13px; font-weight:600; color:var(--mu); }
.bb-empty-s { font-size:11px; color:oklch(0.42 0.02 260); }
.bb-hits-hd { display:flex; align-items:center; gap:5px; padding:7px 14px; border-bottom:1px solid var(--bd); background:oklch(0.20 0.025 260); }
.bb-hits-hd-l { flex:1; font-size:9px; font-weight:700; color:var(--mu); text-transform:uppercase; letter-spacing:.5px; }
.bb-hit-row { display:flex; align-items:center; gap:6px; padding:7px 14px; border-bottom:1px solid oklch(0.21 0.02 260); }
.bb-hit-row:last-child { border-bottom:none; }
.bb-hit-id { flex:1; font-size:12px; font-weight:700; color:var(--pr); font-family:var(--fm); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.bb-hit-id a { color:var(--pr); text-decoration:none; }
.bb-hit-num { font-size:10px; color:var(--mu); font-family:var(--fm); white-space:nowrap; }
.bb-hit-ts  { font-size:9px; color:oklch(0.37 0.02 260); white-space:nowrap; }
.bb-hbtn { padding:4px 8px; border-radius:6px; border:none; font-size:11px; font-weight:700; cursor:pointer; flex-shrink:0; font-family:var(--ff); }
.bb-hbtn.fill { background:var(--sf2); color:var(--mu); border:1px solid var(--bd); }
.bb-hbtn.fill:hover { color:var(--fg); }
/* send button is intentionally larger for easier tapping */
.bb-hbtn.send { background:var(--pr); color:var(--prdk); padding:7px 16px; font-size:13px; border-radius:8px; box-shadow:var(--gs); display:flex; align-items:center; gap:5px; }
.bb-hits-clr { background:none; border:none; cursor:pointer; color:oklch(0.38 0.02 260); font-size:16px; padding:2px 3px; line-height:1; }
.bb-hits-clr:hover { color:var(--dn); }

/* Toast */
.bb-toast { position:fixed; bottom:180px; left:50%; transform:translateX(-50%); background:var(--sf2); color:var(--fg); border-radius:20px; padding:7px 16px; font-size:12px; font-weight:600; border:1px solid var(--bd); z-index:2147483648; pointer-events:none; white-space:nowrap; box-shadow:0 4px 16px oklch(0 0 0/.5); }
</style>

<!-- Floating wrap (draggable unit) -->
<div id="bb-wrap">

  <!-- Config panel -->
  <div id="bb-cfgpanel">
    <div id="bb-cfghd">
      <span id="bb-cfgtitle">Token</span>
      <span class="btp bad" id="bb-tok-badge">✗ sem token</span>
      <button id="bb-cfgclose">×</button>
    </div>
    <div id="bb-cfgcnt">

      <!-- Token pane -->
      <div class="bb-pane active" id="bb-pane-token">
        <div class="bb-sec">
          <div class="bb-sec-hd"><div><div class="bb-sup">AUTENTICAÇÃO</div><div class="bb-stit">Token</div></div></div>
          <div class="bb-sec-b">
            <div>
              <div class="bb-lbl">ACCESS TOKEN</div>
              <input class="bb-inp mono" id="bb-tok-input" type="password" placeholder="Detectado auto — ou cole aqui">
            </div>
            <div class="bb-row">
              <button class="bb-btn ghost" id="bb-scan" style="flex:1;font-size:11px">🔄 Escanear</button>
              <button class="bb-btn ghost" id="bb-diag" style="flex:1;font-size:11px">🔍 Diagnóstico</button>
            </div>
            <div class="bb-diag-out" id="bb-diag-out"></div>
            <div class="bb-hint">💡 Token detectado <b>automaticamente</b> da sessão do browser — sem necessidade de apostas manuais. Se o badge mostrar <b>✗ sem token</b>, recarregue a página logado no Bitsler.</div>
          </div>
        </div>
      </div>

      <!-- Aposta pane -->
      <div class="bb-pane" id="bb-pane-aposta">
        <div class="bb-ag">
          <div class="bb-af">
            <div class="bb-lbl">MOEDA</div>
            <select class="bb-sel" id="bb-currency">
              ${currencies.map(c => `<option value="${c}" ${_cfg.currency===c?'selected':''}>${c.toUpperCase()}</option>`).join('')}
            </select>
          </div>
          <div class="bb-af">
            <div class="bb-lbl">VALOR</div>
            <input class="bb-inp mono" id="bb-amount" value="${_cfg.amount}" placeholder="0.00000001">
          </div>
          <div class="bb-af">
            <div class="bb-lbl">CHANCE %</div>
            <input class="bb-inp mono" id="bb-chance" value="${_cfg.chance}" placeholder="49.5">
          </div>
          <div class="bb-af">
            <div class="bb-lbl">WORKERS</div>
            <div class="bb-step" style="width:100%">
              <button class="bb-step-b" id="bb-wdec">−</button>
              <input class="bb-step-v mono" id="bb-wval" type="number" min="1" value="${_cfg.workers}">
              <button class="bb-step-b" id="bb-winc">+</button>
            </div>
          </div>
          <div class="bb-af bb-aspan">
            <div class="bb-lbl">DIREÇÃO</div>
            <div class="bb-segctl" id="bb-segctl">
              <button class="bb-seg ${_cfg.direction==='under'?'on':''}" data-v="under">Under ↓</button>
              <button class="bb-seg ${_cfg.direction==='over'?'on':''}"  data-v="over">Over ↑</button>
            </div>
          </div>
          <div class="bb-af">
            <div class="bb-lbl">FORMATO</div>
            <select class="bb-sel" id="bb-fmtsel">
              <option value="space" ${_cfg.copyFmt==='space'?'selected':''}>#ID</option>
              <option value="comma" ${_cfg.copyFmt==='comma'?'selected':''}>#ID,</option>
              <option value="bet"   ${_cfg.copyFmt==='bet'  ?'selected':''}>#ID+n</option>
              <option value="num"   ${_cfg.copyFmt==='num'  ?'selected':''}>num</option>
            </select>
          </div>
          <div class="bb-af">
            <div class="bb-lbl">MÁX. HITS</div>
            <input class="bb-inp mono" id="bb-max-hits" type="number" min="0" value="${_cfg.maxHits||''}" placeholder="∞">
          </div>
          <div class="bb-af bb-aspan bb-sw-row" style="padding:2px 0">
            <span class="bb-sw-lbl" style="font-size:12px">Parar ao acertar</span>
            <label class="bb-sw">
              <input type="checkbox" id="bb-stop-on-hit" ${_cfg.stopOnHit?'checked':''}>
              <div class="bb-sw-track"></div>
            </label>
          </div>
          <!-- Seed row -->
          <div class="bb-af bb-aspan">
            <div class="bb-lbl">SEED</div>
            <div id="bb-seed-row">
              <button class="bb-btn ghost" id="bb-seed-btn" style="font-size:11px;padding:7px 10px;flex-shrink:0">🎲 Novo Seed</button>
              <span id="bb-seed-out" class="mono"></span>
            </div>
          </div>
          <div class="bb-warn bb-aspan" id="bb-warn" style="display:none">⚠ Aba em segundo plano — pode reduzir velocidade</div>
        </div>
      </div>

      <!-- Hits pane -->
      <div class="bb-pane" id="bb-pane-hits">
        <div class="bb-sec">
          <div class="bb-sec-hd">
            <div><div class="bb-sup">RESULTADOS</div><div class="bb-stit">Hits</div></div>
            <span class="bb-scnt mono" id="bb-hits-cnt">0 registros</span>
          </div>
          <div id="bb-hits-area">
            <div class="bb-empty">
              <div class="bb-empty-ico"><svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/></svg></div>
              <div class="bb-empty-t">Nenhum hit ainda</div>
              <div class="bb-empty-s">Inicie uma sessão para registrar resultados</div>
            </div>
          </div>
        </div>
      </div>

    </div><!-- /cfgcnt -->
  </div><!-- /cfgpanel -->

  <!-- Dock -->
  <div id="bb-dock">

    <!-- Stats card -->
    <div class="bb-card">
      <div id="bb-stats">
        <div class="bb-sl">
          <div id="bb-sdt"></div>
          <span id="bb-srps">—</span>
        </div>
        <span id="bb-sroll" class="mono">—</span>
        <span id="bb-sbets">0 bets</span>
      </div>
      <div id="bb-sbal-row">
        <span id="bb-sbal-cur">${_cfg.currency.toUpperCase()}</span>
        <span id="bb-sbal" class="mono">—</span>
      </div>
      <div id="bb-target-row">
        <input class="bb-inp mono" id="bb-itvl" value="${localStorage.getItem(LS_ITVL)||''}" placeholder="47.00-48.00 · [10.10]">
        <button class="bb-btn ghost" id="bb-itvl-set">✓</button>
      </div>
      <div id="bb-itvl-sum-wrap"><span id="bb-itvl-sum" class="bb-itvl-sum"></span></div>
      <div id="bb-det">
        <span id="bb-det-lbl">📩</span>
        <span id="bb-det-txt"></span>
        <button class="bb-hbtn fill" id="bb-det-apply" style="font-size:10px;padding:3px 7px">↓</button>
        <button class="bb-hbtn fill" id="bb-det-dismiss" style="font-size:10px;padding:3px 7px">✕</button>
      </div>
    </div>

    <!-- Action card -->
    <div class="bb-card">
      <div id="bb-act">
        <button id="bb-main">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" stroke="none"><polygon points="5 3 19 12 5 21 5 3"/></svg>
          Start
        </button>
      </div>
      <div id="bb-errrow"></div>
    </div>

  </div><!-- /dock -->

  <!-- Tabs bar (always visible — drag handle + nav) -->
  <div class="bb-card" id="bb-tabscard">
    <div id="bb-tabs">
      <button class="bbt" data-tab="token">
        <!-- padlock = credenciais / autenticação -->
        <svg viewBox="0 0 24 24"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>
        <span class="bbt-l">Token</span>
      </button>
      <button class="bbt" data-tab="aposta">
        <!-- dado = aposta -->
        <svg viewBox="0 0 24 24"><rect x="2" y="2" width="20" height="20" rx="3"/><circle cx="8.5" cy="8.5" r="1.5" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none"/><circle cx="15.5" cy="15.5" r="1.5" fill="currentColor" stroke="none"/></svg>
        <span class="bbt-l">Aposta</span>
      </button>
      <button class="bbt" data-tab="hits">
        <div class="bbt-badge" id="bb-hits-badge"></div>
        <!-- alvo = hit -->
        <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none"/></svg>
        <span class="bbt-l">Hits</span>
      </button>
      <!-- Toggle handle (drag + open/close) -->
      <button id="bb-toggle">
        <div id="bb-dot"></div>
        <div id="bb-det-badge"></div>
      </button>
    </div>
  </div>

</div><!-- /wrap -->`;

    document.body.appendChild(root);

    // ── Refs ───────────────────────────────────────────────────────────────
    const wrap      = root.querySelector('#bb-wrap');
    const toggle    = root.querySelector('#bb-toggle');
    const tabscard  = root.querySelector('#bb-tabscard');
    const dock      = root.querySelector('#bb-dock');
    const cfgpanel  = root.querySelector('#bb-cfgpanel');
    const cfgtitle  = root.querySelector('#bb-cfgtitle');
    const tokBadge  = root.querySelector('#bb-tok-badge');
    const tokInput  = root.querySelector('#bb-tok-input');
    const diagOut   = root.querySelector('#bb-diag-out');
    const itvlInput = root.querySelector('#bb-itvl');
    const itvlSum   = root.querySelector('#bb-itvl-sum');
    const detDiv    = root.querySelector('#bb-det');
    const detTxt    = root.querySelector('#bb-det-txt');
    const detBadge  = root.querySelector('#bb-det-badge');
    const warnEl    = root.querySelector('#bb-warn');
    const mainBtn   = root.querySelector('#bb-main');
    const fmtSel    = root.querySelector('#bb-fmtsel');
    const dotEl     = root.querySelector('#bb-dot');
    const sdtEl     = root.querySelector('#bb-sdt');
    const srpsEl    = root.querySelector('#bb-srps');
    const srollEl   = root.querySelector('#bb-sroll');
    const sbetsEl   = root.querySelector('#bb-sbets');
    const errRow    = root.querySelector('#bb-errrow');
    const hitsCnt   = root.querySelector('#bb-hits-cnt');
    const hitsArea  = root.querySelector('#bb-hits-area');
    const hitsBadge = root.querySelector('#bb-hits-badge');
    const wvalEl    = root.querySelector('#bb-wval');
    const sbalEl    = root.querySelector('#bb-sbal');
    const sbalCurEl = root.querySelector('#bb-sbal-cur');

    // Apply critical layout via CSSOM
    const sp = (el, prop, val, imp) => el && el.style.setProperty(prop, val, imp ? 'important' : '');
    sp(wrap,   'position',        'fixed',       true);
    sp(wrap,   'z-index',         '2147483647',  true);
    sp(wrap,   'bottom',          '20px',        true);
    sp(wrap,   'right',           '20px',        true);
    sp(wrap,   'display',         'flex',        true);
    sp(wrap,   'flex-direction',  'column',      true);
    sp(wrap,   'align-items',     'flex-end',    true);
    sp(wrap,   'gap',             '6px',         true);
    sp(wrap,   'pointer-events',  'none',        true);
    sp(wrap,   'touch-action',    'none',        false);
    sp(toggle, 'display',         'flex',        true);
    sp(toggle, 'align-items',     'center',      true);
    sp(toggle, 'justify-content', 'center',      true);
    sp(toggle, 'flex-direction',  'column',      true);
    sp(toggle, 'pointer-events',  'auto',        true);
    sp(toggle, 'touch-action',    'none',        true);
    sp(toggle, 'cursor',          'grab',        false);

    let _dockOpen = false;
    let _activeTab = null;
    let _wVal = _cfg.workers;
    let _dir  = _cfg.direction;

    const TAB_TITLES = { token:'Token', aposta:'Aposta', hits:'Hits' };

    // ── Toast ──────────────────────────────────────────────────────────────
    function showToast(msg) {
      const t = document.createElement('div');
      t.className = 'bb-toast'; t.textContent = msg;
      document.body.appendChild(t);
      setTimeout(() => t.remove(), 2200);
    }
    window._bbToast = showToast;

    // ── Draggable wrap ─────────────────────────────────────────────────────
    (function setupDrag() {
      const sp2 = (prop, val) => wrap.style.setProperty(prop, val, 'important');

      const saved = (() => { try { return JSON.parse(localStorage.getItem(LS_POS) || 'null'); } catch { return null; } })();
      if (saved?.left != null) {
        const vw = window.innerWidth, vh = window.innerHeight;
        const ww = 224, wh = 60;
        const l = Math.max(0, Math.min(vw - ww, parseInt(saved.left)   || 0));
        const b = Math.max(0, Math.min(vh - wh, parseInt(saved.bottom) || 20));
        sp2('left',   l + 'px');
        sp2('bottom', b + 'px');
        sp2('right',  'auto');
      }

      let _drag = false, sx, sy, sl, sb;

      function onStart(cx, cy) {
        _drag = false; sx = cx; sy = cy;
        const br = wrap.getBoundingClientRect();
        sl = br.left; sb = window.innerHeight - br.bottom;
      }
      function onMove(cx, cy) {
        const dx = cx - sx, dy = cy - sy;
        if (!_drag && Math.hypot(dx, dy) < 6) return;
        _drag = true;
        const ww = wrap.offsetWidth || 224;
        const wh = wrap.offsetHeight || 60;
        sp2('left',   Math.max(0, Math.min(window.innerWidth  - ww, sl + dx)) + 'px');
        sp2('bottom', Math.max(0, Math.min(window.innerHeight - wh, sb - dy)) + 'px');
        sp2('right',  'auto');
      }
      function onEnd() {
        if (_drag) localStorage.setItem(LS_POS, JSON.stringify({
          left:   wrap.style.getPropertyValue('left'),
          bottom: wrap.style.getPropertyValue('bottom'),
        }));
      }

      toggle.addEventListener('mousedown', e => {
        if (e.button !== 0) return; onStart(e.clientX, e.clientY);
        const mm = e2 => onMove(e2.clientX, e2.clientY);
        const mu = () => { onEnd(); document.removeEventListener('mousemove', mm); document.removeEventListener('mouseup', mu); };
        document.addEventListener('mousemove', mm); document.addEventListener('mouseup', mu);
      });
      toggle.addEventListener('touchstart', e => {
        const t = e.touches[0]; onStart(t.clientX, t.clientY);
      }, { passive: true });
      toggle.addEventListener('touchmove', e => {
        const t = e.touches[0]; onMove(t.clientX, t.clientY);
        if (_drag) e.preventDefault();
      }, { passive: false });
      toggle.addEventListener('touchend', onEnd);

      toggle.addEventListener('click', () => {
        if (_drag) { _drag = false; return; }
        _dockOpen = !_dockOpen;
        dock.classList.toggle('open', _dockOpen);
        wrap.style.setProperty('width', _dockOpen ? 'min(224px,calc(100vw - 24px))' : 'min(96px,25vw)', 'important');
        if (!_dockOpen) {
          _activeTab = null;
          cfgpanel.classList.remove('open');
          root.querySelectorAll('.bbt').forEach(b => b.classList.remove('on'));
        } else {
          refreshToken();
          requestAnimationFrame(() => {
            const wr = wrap.getBoundingClientRect();
            if (wr.top < 8) {
              const curBot = parseFloat(wrap.style.getPropertyValue('bottom')) || 20;
              sp2('bottom', Math.max(8, curBot - wr.top + 8) + 'px');
            }
            if (wr.left < 8) sp2('left', '8px');
            if (wr.right > window.innerWidth - 8) { sp2('right', '8px'); sp2('left', 'auto'); }
          });
        }
      });
    })();

    // ── Tab switching ──────────────────────────────────────────────────────
    function switchTab(name) {
      if (_activeTab === name) {
        _activeTab = null;
        cfgpanel.classList.remove('open');
        root.querySelectorAll('.bbt').forEach(b => b.classList.remove('on'));
      } else {
        if (!_dockOpen) {
          _dockOpen = true;
          dock.classList.add('open');
          wrap.style.setProperty('width', 'min(224px,calc(100vw - 24px))', 'important');
        }
        _activeTab = name;
        cfgtitle.textContent = TAB_TITLES[name];
        root.querySelectorAll('.bb-pane').forEach(p => p.classList.toggle('active', p.id === 'bb-pane-' + name));
        root.querySelectorAll('.bbt').forEach(b => b.classList.toggle('on', b.dataset.tab === name));
        cfgpanel.classList.add('open');
        if (name === 'token') refreshToken();
      }
    }

    root.querySelectorAll('.bbt').forEach(b => b.addEventListener('click', () => switchTab(b.dataset.tab)));
    root.querySelector('#bb-cfgclose').addEventListener('click', () => {
      _activeTab = null;
      cfgpanel.classList.remove('open');
      root.querySelectorAll('.bbt').forEach(b => b.classList.remove('on'));
    });

    // ── Token ─────────────────────────────────────────────────────────────
    function refreshToken() {
      // auto-detect on every refresh cycle
      if (!_capturedToken) {
        const t = searchToken();
        if (t) { _capturedToken = t; _tokenSource = 'auto'; }
      }
      const t = _capturedToken || tokInput.value.trim();
      if (!t) {
        tokBadge.textContent = '✗ sem token';
        tokBadge.className   = 'btp bad';
      } else {
        const src = _capturedToken
          ? (_tokenSource === 'intercept' ? '✓ capturado' : '✓ auto')
          : '✓ manual';
        tokBadge.textContent = src;
        tokBadge.className   = 'btp ok';
      }
    }
    function getTok() { return _capturedToken || searchToken() || tokInput.value.trim() || null; }

    tokBadge.addEventListener('click', refreshToken);
    setInterval(refreshToken, 1500);

    root.querySelector('#bb-scan').addEventListener('click', () => {
      const t = searchToken();
      if (t) { _capturedToken = t; _tokenSource = 'auto'; tokInput.value = t; diagOut.textContent = '✓ Token encontrado.'; }
      else   { diagOut.textContent = '✗ Não encontrado. Recarregue a página logado no Bitsler.'; }
      diagOut.style.display = ''; refreshToken();
    });
    root.querySelector('#bb-diag').addEventListener('click', () => {
      diagOut.textContent = diagnose(); diagOut.style.display = '';
    });

    // ── Currency preset ───────────────────────────────────────────────────
    root.querySelector('#bb-currency').addEventListener('change', function () {
      const min = CURRENCY_MINS[this.value]; if (min) root.querySelector('#bb-amount').value = min;
      _cfg.currency = this.value; _balance = null; _updateUI();
    });

    // ── Direction segment ─────────────────────────────────────────────────
    root.querySelectorAll('.bb-seg').forEach(b => {
      b.addEventListener('click', () => {
        _dir = b.dataset.v;
        root.querySelectorAll('.bb-seg').forEach(s => s.classList.toggle('on', s.dataset.v === _dir));
      });
    });

    // ── Workers stepper ───────────────────────────────────────────────────
    root.querySelector('#bb-wdec').addEventListener('click', () => { wvalEl.value = Math.max(1, (parseInt(wvalEl.value) || 1) - 1); });
    root.querySelector('#bb-winc').addEventListener('click', () => { wvalEl.value = (parseInt(wvalEl.value) || 1) + 1; });
    wvalEl.addEventListener('change', () => { wvalEl.value = Math.max(1, parseInt(wvalEl.value) || 1); });

    // ── Seed generation ───────────────────────────────────────────────────
    root.querySelector('#bb-seed-btn').addEventListener('click', async () => {
      const token = getTok();
      if (!token) { showToast('✗ Sem token — abra a aba Token para verificar'); return; }
      const btn = root.querySelector('#bb-seed-btn');
      const out = root.querySelector('#bb-seed-out');
      btn.disabled = true; btn.textContent = '⏳';
      try {
        // Generate cryptographically random 16-char alphanumeric client seed
        const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
        const rnd = crypto.getRandomValues(new Uint8Array(16));
        const clientSeed = Array.from(rnd, b => chars[b % chars.length]).join('');

        const res = await fetch(SEED_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ seed_client: clientSeed, access_token: token }).toString(),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        if (data?.success === false) throw new Error(data?.error || data?.message || 'API recusou');
        const hash = data?.server_seed_hash || data?.serverSeedHash || data?.data?.server_seed_hash || '';
        out.textContent = hash ? hash.slice(0, 14) + '…' : '✓ OK';
        if (hash) out.title = hash;
        showToast('🎲 Seed alterado → ' + clientSeed.slice(0, 8) + '…');
      } catch (e) {
        out.textContent = '✗ ' + e.message.slice(0, 22);
        showToast('✗ ' + e.message.slice(0, 40));
      }
      btn.disabled = false; btn.textContent = '🎲 Novo Seed';
    });

    // ── Interval ──────────────────────────────────────────────────────────
    function applyInterval(raw) {
      _values = parseIntervalValues(raw); _hits = [];
      localStorage.setItem(LS_ITVL, raw); itvlInput.value = raw;
      if (!_values.length) {
        itvlSum.textContent = raw ? 'Nenhum valor reconhecido' : '';
        itvlSum.style.color = 'var(--dn)';
      } else {
        const v = _values;
        const txt = v.length <= 4 ? v.map(n => n.toFixed(2)).join(', ') : `${v[0].toFixed(2)}–${v[v.length-1].toFixed(2)} (${v.length})`;
        itvlSum.textContent = txt; itvlSum.style.color = 'var(--pr)';
      }
      renderHits();
    }

    root.querySelector('#bb-itvl-set').addEventListener('click', () => applyInterval(itvlInput.value.trim()));
    itvlInput.addEventListener('keydown', e => { if (e.key === 'Enter') root.querySelector('#bb-itvl-set').click(); });
    if (localStorage.getItem(LS_ITVL)) applyInterval(localStorage.getItem(LS_ITVL));

    // ── Render hits ───────────────────────────────────────────────────────
    function renderHits() {
      const n = _hits.length;
      hitsCnt.textContent = `${n} registro${n !== 1 ? 's' : ''}`;
      hitsBadge.textContent = n; hitsBadge.classList.toggle('vis', n > 0);
      hitsArea.innerHTML = '';
      if (!n) {
        hitsArea.innerHTML = `<div class="bb-empty"><div class="bb-empty-ico"><svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/></svg></div><div class="bb-empty-t">Nenhum hit ainda</div><div class="bb-empty-s">Inicie uma sessão para registrar resultados</div></div>`;
        return;
      }
      const hd = document.createElement('div'); hd.className = 'bb-hits-hd';
      hd.innerHTML = `<span class="bb-hits-hd-l">HITS (${n})</span>`;
      const SEND_SVG = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2" fill="currentColor" stroke="none"/></svg>';
      const mkBtn = (cls, html, title, fn) => { const b = document.createElement('button'); b.className = 'bb-hbtn ' + cls; b.innerHTML = html; b.title = title; b.addEventListener('click', fn); return b; };
      hd.appendChild(mkBtn('fill', '💬', 'Todos no chat', () => { const t = formatHits(fmtSel.value); if (!t) return; sendToChat(t, false); showToast('💬 ' + t.slice(0, 35)); }));
      hd.appendChild(mkBtn('send', SEND_SVG + ' Enviar', 'Enviar todos', () => { const t = formatHits(fmtSel.value); if (!t) return; sendToChat(t, true); showToast('✓ Enviado'); }));
      const clr = document.createElement('button'); clr.className = 'bb-hits-clr'; clr.textContent = '×'; clr.title = 'Limpar';
      clr.addEventListener('click', () => { _hits = []; renderHits(); }); hd.appendChild(clr);
      hitsArea.appendChild(hd);

      [..._hits].reverse().slice(0, 50).forEach(h => {
        const row = document.createElement('div'); row.className = 'bb-hit-row';
        const sid = h.id ? h.id.replace(/[^\w-]/g, '') : null;
        const label = sid ? `<a href="https://www.bitsler.com/bet/${sid}" target="_blank">#${sid}</a>` : h.num.toFixed(2);
        const numTxt = h.id ? `<span class="bb-hit-num">${h.num.toFixed(2)}</span>` : '';
        const d = new Date(h.ts);
        const ts = `${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`;
        row.innerHTML = `<span class="bb-hit-id">${label}</span>${numTxt}<span class="bb-hit-ts">${ts}</span>`;
        const fmt = fmtSel.value;
        const text = h.id ? (fmt === 'num' ? h.num.toFixed(2) : fmt === 'bet' ? `#${h.id} ${h.num.toFixed(2)}` : `#${h.id}`) : h.num.toFixed(2);
        row.appendChild(mkBtn('fill', '💬', 'Colar', e => { e.stopPropagation(); sendToChat(text, false); showToast('💬 ' + text.slice(0,30)); }));
        row.appendChild(mkBtn('send', SEND_SVG, 'Enviar', e => { e.stopPropagation(); sendToChat(text, true); showToast('✓ Enviado'); }));
        hitsArea.appendChild(row);
      });
    }

    // ── _updateUI ─────────────────────────────────────────────────────────
    _updateUI = function (lastRoll, isHit) {
      const st = _running ? 'on' : (_errors > 0 ? 'err' : '');
      sdtEl.className = st; dotEl.className = st; toggle.className = st;

      srpsEl.textContent = _running ? getRPS() + '/s' : '—';
      const limit = parseInt(_cfg.maxHits) || 0;
      sbetsEl.textContent = limit > 0
        ? `${_hits.length}/${limit} ★`
        : _bets + ' bets';

      if (lastRoll !== undefined) {
        srollEl.textContent = lastRoll.toFixed(2);
        if (isHit) {
          srollEl.classList.add('hit');
          clearTimeout(srollEl._t);
          srollEl._t = setTimeout(() => srollEl.classList.remove('hit'), 1500);
        }
      }

      // Balance
      sbalCurEl.textContent = _cfg.currency.toUpperCase();
      if (_balance != null) {
        const cur = _cfg.currency;
        const dp = (cur === 'btc' || cur === 'eth' || cur === 'ltc' || cur === 'bnb' || cur === 'sol') ? 6
                 : (cur === 'usdt' || cur === 'usdc') ? 3 : 2;
        const prev = parseFloat(sbalEl.dataset.prev);
        sbalEl.textContent = _balance.toFixed(dp);
        sbalEl.dataset.prev = _balance;
        if (!isNaN(prev)) {
          const dir = _balance > prev ? 'up' : _balance < prev ? 'down' : '';
          sbalEl.className = 'mono ' + dir;
          clearTimeout(sbalEl._ct);
          sbalEl._ct = setTimeout(() => { sbalEl.className = 'mono'; }, 800);
        }
      } else {
        sbalEl.textContent = '—';
      }

      if (_running) {
        mainBtn.className = 'stop';
        mainBtn.innerHTML = '<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" stroke="none"><rect x="3" y="3" width="18" height="18" rx="2"/></svg> Stop';
      } else {
        mainBtn.className = '';
        mainBtn.innerHTML = '<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" stroke="none"><polygon points="5 3 19 12 5 21 5 3"/></svg> Start';
      }

      const hasErr = !!_lastError;
      errRow.textContent = hasErr ? '✗ ' + _lastError.slice(0, 100) : '';
      errRow.classList.toggle('vis', hasErr);

      if (isHit) {
        renderHits();
        tabscard.style.boxShadow = '0 0 18px oklch(0.74 0.19 152 / 0.8)';
        clearTimeout(tabscard._ft);
        tabscard._ft = setTimeout(() => { tabscard.style.boxShadow = ''; }, 900);
      }
    };

    // ── Controls ──────────────────────────────────────────────────────────
    function readCfg() {
      _cfg.currency  = root.querySelector('#bb-currency').value;
      _cfg.amount    = root.querySelector('#bb-amount').value.trim()     || _cfg.amount;
      _cfg.chance    = parseFloat(root.querySelector('#bb-chance').value) || _cfg.chance;
      _cfg.direction = _dir;
      _cfg.workers   = Math.max(1, parseInt(wvalEl.value) || 3);
      _cfg.stopOnHit = root.querySelector('#bb-stop-on-hit').checked;
      _cfg.maxHits   = Math.max(0, parseInt(root.querySelector('#bb-max-hits').value) || 0);
      _cfg.copyFmt   = fmtSel.value;
      saveCfg();
    }

    mainBtn.addEventListener('click', () => {
      if (_running) { stopWorkers(); _updateUI(); return; }
      if (!getTok()) {
        errRow.textContent = '✗ Aguardando token — abra a aba Token ou recarregue a página logado.';
        errRow.classList.add('vis');
        if (_dockOpen) switchTab('token');
        return;
      }
      readCfg(); startWorkers(getTok); _updateUI();
    });

    fmtSel.addEventListener('change', () => { _cfg.copyFmt = fmtSel.value; saveCfg(); });

    // ── Chat detection ─────────────────────────────────────────────────────
    root.querySelector('#bb-det-apply').addEventListener('click', () => {
      applyInterval(detTxt.textContent); detDiv.classList.remove('vis');
      _detCount = 0; detBadge.style.display = 'none';
    });
    root.querySelector('#bb-det-dismiss').addEventListener('click', () => {
      _lastDetected = detTxt.textContent; detDiv.classList.remove('vis');
      _detCount = 0; detBadge.style.display = 'none';
    });

    new MutationObserver(mutations => {
      for (const mut of mutations) {
        for (const node of mut.addedNodes) {
          if (node.nodeType !== 1 || node.closest?.('#drp-bb')) continue;
          const text = node.textContent || '';
          if (!text.trim()) continue;
          const detected = detectIntervalInText(text);
          if (detected && detected !== _lastDetected) {
            _lastDetected = detected; detTxt.textContent = detected;
            detDiv.classList.add('vis'); _detCount++;
            detBadge.textContent = _detCount; detBadge.style.display = '';
          }
        }
      }
    }).observe(document.body, { childList: true, subtree: true });

    // ── Visibility warning ────────────────────────────────────────────────
    document.addEventListener('visibilitychange', () => {
      warnEl.style.display = document.hidden && _running ? '' : 'none';
    });

    // ── Mini-player green-button integration ──────────────────────────────
    function tryHijackGreenBtn() {
      for (const el of document.querySelectorAll('button,[role="button"]')) {
        if (el.closest?.('#drp-bb') || el._bbHooked) continue;
        const bg = window.getComputedStyle(el).backgroundColor;
        const m = bg.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
        if (!m) continue;
        const [r, g, b] = [+m[1], +m[2], +m[3]];
        if (g > 90 && g > r * 1.4 && g > b * 1.4) {
          el._bbHooked = true;
          el.addEventListener('click', e => {
            e.preventDefault(); e.stopPropagation();
            toggle.click();
          });
          tabscard.style.setProperty('display', 'none', 'important');
          return true;
        }
      }
      return false;
    }
    if (!tryHijackGreenBtn()) {
      let _hookTries = 0;
      const _hookObs = new MutationObserver(() => {
        if (++_hookTries > 30 || tryHijackGreenBtn()) _hookObs.disconnect();
      });
      _hookObs.observe(document.body, { childList: true, subtree: true });
    }

    renderHits();
  }

  function tryInit() {
    if (!document.body) { setTimeout(tryInit, 50); return; }
    setBeacon('orange', 'Betbot v2.7 — init() starting');
    try {
      init();
      setBeacon('lime', 'Betbot v2.7 — init() OK. Widget should be visible at bottom-right.');
    } catch (e) {
      setBeacon('red', 'Betbot v2.7 — init() ERROR: ' + (e && e.message ? e.message : String(e)));
      console.error('[Betbot] init failed:', e);
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', tryInit);
  else tryInit();

  setInterval(() => {
    if (document.body && !document.getElementById('drp-bb')) {
      setBeacon('orange', 'Betbot v2.7 — widget was removed; re-injecting');
      try { init(); setBeacon('lime', 'Betbot v2.7 — re-injected OK'); }
      catch (e) { setBeacon('red', 'Betbot v2.7 — re-inject ERROR: ' + (e && e.message ? e.message : String(e))); console.error('[Betbot] re-init failed:', e); }
    }
  }, 2000);

})();
