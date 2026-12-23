/*
 * The editor's startup guard (0.3.1). A plain script that runs before the editor's module, so it
 * still works when that module, or anything it imports, cannot be loaded or throws while starting:
 * it says what happened, offers Retry and the public Help, and shows a short diagnostic the person
 * can read before copying it. The editor tells it how far it got (stage) and when it is up (ready);
 * from then on it does nothing. It never touches projects, autosaves, media
 * or settings (it reads the colors to start with, nothing else).
 */
(function () {
  'use strict';
  // Loaded in the head, before the module and before the body exists: listen now, find the box later.
  var box = null;
  var version = 'unknown';
  var stage = 'loading the program';
  var done = false;
  var shown = '';
  var notes = [];

  // The colors of the theme chosen in Settings (0.3.4), so that a light interface does not start with a dark page.
  // Only colors, each checked; without them, or where storage is blocked, the page starts dark.
  try {
    var look = JSON.parse(localStorage.getItem('sandbox-look') || 'null');
    var root = document.documentElement;
    if (look && typeof look === 'object') {
      ['bg', 'panel', 'button', 'line', 'edge', 'text', 'accent'].forEach(function (k) {
        if (/^#[0-9a-f]{6}$/.test(look[k])) root.style.setProperty('--look-' + k, look[k]);
      });
      if (look.scheme === 'light') root.style.colorScheme = 'light';
    }
  } catch (e) { /* starts dark */ }

  // Paths on the person's computer can appear in a development server's messages: never show them.
  function clean(text) {
    return String(text).slice(0, 400)
      .replace(/file:\/\/\/?[^\s'"]*/gi, '‹path›')
      // A drive letter only after a non-letter, so the "p:/" of "http://" is not taken for one.
      .replace(/(^|[^A-Za-z])(?:[A-Za-z]:[\\/]|\\\\[^\s\\]+\\|\/(?:Users|home|mnt|Volumes|media|tmp|var)\/)[^\s'";]*/g, '$1‹path›');
  }

  function has(test) { try { return test() ? 'yes' : 'no'; } catch (e) { return 'no'; } }

  function diagnostics(problem) {
    return [
      'SandBox ' + version + ' could not start',
      'Stage: ' + stage,
      'Problem: ' + clean(problem),
      'Page: ' + location.origin + location.pathname,
      'Browser: ' + navigator.userAgent,
      'Needs: secure ' + (window.isSecureContext ? 'yes' : 'NO') +
        ', modules ' + has(function () { return 'noModule' in HTMLScriptElement.prototype; }) +
        ', webcodecs ' + has(function () { return typeof VideoDecoder !== 'undefined' && typeof AudioDecoder !== 'undefined'; }) +
        ', webgl2 ' + has(function () {
          var gl = document.createElement('canvas').getContext('webgl2');
          var lose = gl && gl.getExtension('WEBGL_lose_context');
          if (lose) lose.loseContext();
          return gl;
        }) +
        ', audioworklet ' + has(function () { return typeof AudioWorkletNode !== 'undefined'; }) +
        ', offscreencanvas ' + has(function () { return typeof OffscreenCanvas !== 'undefined'; }) +
        ', indexeddb ' + has(function () { return typeof indexedDB !== 'undefined'; }),
    ].concat(notes.length ? ['Also: ' + notes.map(clean).join(' | ')] : []).join('\n');
  }

  function el(tag, attrs, text) {
    var e = document.createElement(tag);
    for (var k in attrs) e.setAttribute(k, attrs[k]);
    if (text) e.textContent = text;
    return e;
  }

  function actions(withDetails) {
    var row = el('p', { 'class': 'startup-actions' });
    var retry = el('button', { type: 'button' }, 'Retry');
    retry.addEventListener('click', function () { location.reload(); });
    row.appendChild(retry);
    row.appendChild(el('a', { href: '../help/troubleshooting/' }, 'Help and troubleshooting'));
    row.appendChild(el('a', { href: '../' }, 'SandBox home page'));
    if (withDetails) row.appendChild(el('a', { href: 'https://github.com/gitouko/SandBox/issues/new/choose', target: '_blank', rel: 'noopener' }, 'Report a bug'));
    return row;
  }

  function show(kind, title, explain, problem) {
    if (done || shown === 'failed') return;
    box = box || document.getElementById('startup');
    if (!box) {
      if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { show(kind, title, explain, problem); });
      return;
    }
    version = box.getAttribute('data-version') || version;
    shown = kind;
    box.setAttribute('data-state', kind);
    box.setAttribute('role', kind === 'failed' ? 'alert' : 'status');
    var parts = [el('h1', {}, title), el('p', {}, explain),
      el('p', {}, 'Your projects, autosaves and settings have not been touched, so trying again is safe.'), actions(kind === 'failed')];
    if (kind === 'failed') {
      var details = el('details', {});
      details.appendChild(el('summary', {}, 'Details for a bug report'));
      details.appendChild(el('p', {}, 'Nothing is sent anywhere. Read this, then copy it into your report if you want to.'));
      var text = el('textarea', { readonly: '', rows: '8', spellcheck: 'false', 'aria-label': 'Startup diagnostics' });
      text.value = diagnostics(problem);
      details.appendChild(text);
      var copy = el('button', { type: 'button' }, 'Copy details');
      copy.addEventListener('click', function () {
        text.select();
        var p = navigator.clipboard && navigator.clipboard.writeText ? navigator.clipboard.writeText(text.value) : Promise.reject(new Error('no clipboard'));
        p.then(function () { copy.textContent = 'Copied'; }, function () { copy.textContent = 'Selected: press Ctrl+C or ⌘C'; });
      });
      details.appendChild(copy);
      parts.push(details);
    }
    // Written for old browsers too (the one that cannot run modules must still see this).
    while (box.firstChild) box.removeChild(box.firstChild);
    for (var i = 0; i < parts.length; i++) box.appendChild(parts[i]);
  }

  function fail(problem, explain) {
    show('failed', 'The SandBox editor could not start', explain || ('Something went wrong while the editor was ' + stage + '.'), problem);
  }

  function onError(e) {
    if (done) return;
    var t = e.target;
    if (t && t.tagName === 'SCRIPT') {
      fail('a script could not be loaded: ' + (t.src ? t.src.split('?')[0].split('/').pop() : 'inline'), 'Part of the editor could not be loaded from the site. That is usually the connection, or a new version of SandBox being published while this page was opening.');
    } else if (e instanceof ErrorEvent) {
      fail((e.message || 'error') + (e.filename ? ' (' + e.filename.split('/').pop() + ':' + e.lineno + ')' : ''));
    }
  }

  function onRejection(e) {
    // A promise nobody waited for is noted; the editor reports a failed start itself (fail below).
    var r = e.reason;
    if (!done) notes.push('unhandled: ' + (r && r.message ? r.message : String(r)));
  }

  window.addEventListener('error', onError, true);
  window.addEventListener('unhandledrejection', onRejection);
  var slow = setTimeout(function () {
    show('slow', 'Still starting…', 'The editor is taking longer than usual to open (it was ' + stage + '). It may still finish; if nothing changes, try again or look at Help.');
  }, 20000);
  function modules() {
    if (!('noModule' in HTMLScriptElement.prototype)) fail('JavaScript modules are not supported', 'This browser is too old to run the SandBox editor. The Help pages work in any browser.');
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', modules); else modules();

  window.SandBoxStartup = {
    stage: function (name) { if (!done) stage = String(name); },
    ready: function () {
      done = true;
      clearTimeout(slow);
      window.removeEventListener('error', onError, true);
      window.removeEventListener('unhandledrejection', onRejection);
      box = box || document.getElementById('startup');
      if (box && box.parentNode) box.parentNode.removeChild(box);
    },
    fail: function (error) { fail(error && error.message ? error.message : String(error)); },
  };
})();
