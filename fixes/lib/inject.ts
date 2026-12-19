import { compileRules } from '@/lib/adblock';

/** Script run before the page loads: hides selectors and blocks matching requests. */
export function buildBlockerScript(rules: string[], removed: string[] = []): string {
  const c = compileRules(rules);
  const data = JSON.stringify({ hosts: c.hosts, css: c.css, rm: removed });
  return `(function(){
  try {
    var D = ${data};
    var hosts = {}; D.hosts.forEach(function(h){hosts[h]=1;});
    var count = 0;
    function report(){ try{ window.ReactNativeWebView.postMessage(JSON.stringify({type:'blocked',count:count})); }catch(e){} }
    function blocked(u){
      try {
        var h = new URL(u, location.href).hostname.toLowerCase();
        while (h.indexOf('.') > -1) { if (hosts[h]) return true; h = h.slice(h.indexOf('.')+1); }
      } catch(e){}
      return false;
    }
    function hit(){ count++; report(); }
    if (D.hosts.length) {
      var of = window.fetch;
      if (of) window.fetch = function(i,o){ var u = typeof i==='string'?i:(i&&i.url); if (u && blocked(u)) { hit(); return Promise.reject(new TypeError('Blocked by WebRap')); } return of.apply(this, arguments); };
      var oo = XMLHttpRequest.prototype.open;
      XMLHttpRequest.prototype.open = function(m,u){ if (u && blocked(String(u))) { this.__wrBlocked = true; hit(); } return oo.apply(this, arguments); };
      var os = XMLHttpRequest.prototype.send;
      XMLHttpRequest.prototype.send = function(){ if (this.__wrBlocked) { try{ this.abort(); }catch(e){} return; } return os.apply(this, arguments); };
      var sweep = function(n){
        if (n.nodeType !== 1) return;
        var els = [n].concat([].slice.call(n.querySelectorAll ? n.querySelectorAll('script[src],img[src],iframe[src],link[href]') : []));
        els.forEach(function(e){
          var u = e.getAttribute && (e.getAttribute('src') || e.getAttribute('href'));
          if (u && /^(SCRIPT|IMG|IFRAME|LINK)$/.test(e.tagName) && blocked(u)) { hit(); if (e.parentNode) e.parentNode.removeChild(e); }
        });
      };
      new MutationObserver(function(ms){ ms.forEach(function(m){ m.addedNodes.forEach(sweep); }); }).observe(document, {childList:true, subtree:true});
    }
    var valid = function(s){ try { document.createDocumentFragment().querySelector(s); return true; } catch(e){ return false; } };
    var rm = D.rm.filter(valid).filter(function(s){ return !/^\\\\s*(html|body|:root)\\\\s*$/i.test(s); });
    if (rm.length) {
      var rmSel = rm.join(',');
      var sweepRm = function(){ try { var n = document.querySelectorAll(rmSel); n.forEach(function(e){ if (e.parentNode) e.parentNode.removeChild(e); }); if (n.length) { count += n.length; report(); } } catch(e){} };
      document.addEventListener('DOMContentLoaded', sweepRm);
      var t; new MutationObserver(function(){ clearTimeout(t); t = setTimeout(sweepRm, 50); }).observe(document, {childList:true, subtree:true});
      window.addEventListener('load', sweepRm);
    }
    var css = D.css.concat(rm).filter(valid).filter(function(s){ return !/^\\\\s*(html|body|:root)\\\\s*$/i.test(s); });
    if (css.length) {
      var st = document.createElement('style');
      st.setAttribute('data-webrap', '1');
      var rule = css.map(function(s){ return s + ' { display: none !important; }'; }).join('\\\\n');
      st.textContent = rule;
      var attach = function(){ if (!st.isConnected) (document.head || document.documentElement).appendChild(st); };
      attach();
      document.addEventListener('DOMContentLoaded', function(){
        attach();
        try { var n = document.querySelectorAll(css.join(',')).length; if (n) { count += n; report(); } } catch(e){}
      });
      new MutationObserver(attach).observe(document.documentElement, {childList:true});
    }
  } catch(e){}
})(); true;`;
}

/** Metadata lines of a `==UserScript==` header: `@match`, `@include`, `@exclude`. */
export function parseUserscriptMeta(code: string): { match: string[]; exclude: string[] } {
  const out = { match: [] as string[], exclude: [] as string[] };
  const block = /\/\/\s*==UserScript==([\s\S]*?)\/\/\s*==\/UserScript==/.exec(code);
  if (!block) return out;
  for (const line of block[1].split(/\r?\n/)) {
    const m = /^\s*\/\/\s*@(match|include|exclude|exclude-match)\s+(\S.*?)\s*$/.exec(line);
    if (!m) continue;
    (m[1].startsWith('exclude') ? out.exclude : out.match).push(m[2]);
  }
  return out;
}

/** Removes the `==UserScript==` header so only the script body is run. */
export function stripUserscriptHeader(code: string): string {
  return code.replace(/\/\/\s*==UserScript==[\s\S]*?\/\/\s*==\/UserScript==[ \t]*\r?\n?/, '');
}

/** Wraps a userscript: header stripped, @match/@exclude honoured, GM_* helpers provided, errors contained. */
export function wrapUserscript(name: string, code: string): string {
  const meta = parseUserscriptMeta(code);
  const body = stripUserscriptHeader(code);
  const guard = JSON.stringify(meta);
  return `(function(){
var __meta = ${guard};
function __re(p){
  if (p === '<all_urls>' || p === '*') return /^https?:/;
  if (p.length > 2 && p[0] === '/' && p[p.length-1] === '/') { try { return new RegExp(p.slice(1,-1)); } catch(e){ return null; } }
  return new RegExp('^' + p.replace(/[.+?^\${}()|[\\]\\\\]/g, '\\\\$&').replace(/\\*/g, '.*') + '$');
}
function __any(list){ var u = location.href; return list.some(function(p){ var r = __re(p); return r ? r.test(u) : false; }); }
if (__meta.match.length && !__any(__meta.match)) return;
if (__meta.exclude.length && __any(__meta.exclude)) return;
var GM_info = { script: { name: ${JSON.stringify(name)} } };
var __store = {};
function GM_addStyle(css){ var s = document.createElement('style'); s.textContent = css; (document.head || document.documentElement).appendChild(s); return s; }
function GM_getValue(k, d){ try { var v = localStorage.getItem('__gm_' + k); return v === null ? d : JSON.parse(v); } catch(e){ return d; } }
function GM_setValue(k, v){ try { localStorage.setItem('__gm_' + k, JSON.stringify(v)); } catch(e){} }
function GM_deleteValue(k){ try { localStorage.removeItem('__gm_' + k); } catch(e){} }
function GM_log(){ try { console.log.apply(console, arguments); } catch(e){} }
function GM_listValues(){ var out = []; try { for (var i = 0; i < localStorage.length; i++) { var k = localStorage.key(i); if (k && k.indexOf('__gm_') === 0) out.push(k.slice(5)); } } catch(e){} return out; }
function GM_xmlhttpRequest(o){
  o = o || {};
  var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
  var done = false, timer = null;
  function finish(fn, arg){ if (done) return; done = true; if (timer) clearTimeout(timer); try { if (typeof fn === 'function') fn(arg); } catch(e){} }
  if (ctrl && o.timeout) timer = setTimeout(function(){ try { ctrl.abort(); } catch(e){} finish(o.ontimeout, {}); }, o.timeout);
  var headers = {};
  try {
    Object.keys(o.headers || {}).forEach(function(k){
      var low = k.toLowerCase();
      if (low === 'user-agent' || low === 'referer' || low === 'cookie' || low === 'host' || low === 'origin' || low === 'content-length') return;
      if (o.headers[k]) headers[k] = o.headers[k];
    });
  } catch(e){}
  try {
    fetch(o.url, { method: o.method || 'GET', headers: headers, body: o.data, credentials: 'include', signal: ctrl ? ctrl.signal : undefined }).then(function(r){
      return r.text().then(function(t){
        var hdrs = '';
        try { r.headers.forEach(function(v, k){ hdrs += k + ': ' + v + '\\r\\n'; }); } catch(e){}
        finish(o.onload, { status: r.status, statusText: r.statusText, responseText: t, response: t, responseHeaders: hdrs, finalUrl: r.url });
      });
    }).catch(function(e){
      if (e && e.name === 'AbortError') finish(o.ontimeout, {});
      else finish(o.onerror, { error: String(e), status: 0 });
    });
  } catch(e) { finish(o.onerror, { error: String(e), status: 0 }); }
  return { abort: function(){ try { if (ctrl) ctrl.abort(); } catch(e){} } };
}
function GM_registerMenuCommand(name, fn){ try { window.__gmMenu = window.__gmMenu || {}; window.__gmMenu[name] = fn; } catch(e){} }
function GM_unregisterMenuCommand(){}
function GM_openInTab(u){ try { window.open(u, '_blank'); } catch(e){} }
function GM_notification(){}
var unsafeWindow = window;
try {
${body}
} catch (e) { try { window.ReactNativeWebView.postMessage(JSON.stringify({type:'scriptError',name:${JSON.stringify(name)},message:String(e)})); } catch(_){} }
})();`;
}

export function hostMatcher(rules: string[]): (url: string) => boolean {
  const hosts = new Set(compileRules(rules).hosts);
  return (url) => {
    const m = /^[a-z]+:\/\/([^/:?#]+)/i.exec(url);
    if (!m) return false;
    let h = m[1].toLowerCase();
    while (h.includes('.')) {
      if (hosts.has(h)) return true;
      h = h.slice(h.indexOf('.') + 1);
    }
    return false;
  };
}
