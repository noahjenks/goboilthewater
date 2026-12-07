/* Shared signup helper.
   Sends every signup (quiz, email boxes, guest/directory/bulk forms) to the signup Worker, which puts the person in GoHighLevel.
   Exposes window.gbtwSubscribe(payload) -> Promise<{ok, welcomed}>.
   Also handles any <form data-gbtw-subscribe="email"> (the email-only boxes at the bottom of pages). */
(function () {
  'use strict';

  // The Worker's address. Set after the Worker is deployed on api.goboilthewater.com.
  var ENDPOINT = 'https://api.goboilthewater.com/subscribe';
  // Cloudflare Turnstile site key (public). Leave empty until the Turnstile widget is created.
  var TURNSTILE_SITEKEY = '';

  function track(name, params) { if (typeof window.gtag === 'function') window.gtag('event', name, params || {}); }

  /* ---------- Turnstile (invisible), loaded only when a site key is set ---------- */
  var tsReady = null, tsWidget = null, tsHost = null;
  function loadTurnstile() {
    if (!TURNSTILE_SITEKEY) return Promise.resolve(null);
    if (tsReady) return tsReady;
    tsReady = new Promise(function (resolve) {
      window.__gbtwTsLoaded = function () { resolve(window.turnstile); };
      var s = document.createElement('script');
      s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=__gbtwTsLoaded';
      s.async = true;
      s.onerror = function () { resolve(null); };
      document.head.appendChild(s);
    });
    return tsReady;
  }
  function getToken() {
    if (!TURNSTILE_SITEKEY) return Promise.resolve('');
    return loadTurnstile().then(function (ts) {
      if (!ts) return '';
      return new Promise(function (resolve) {
        if (!tsHost) { tsHost = document.createElement('div'); tsHost.style.display = 'none'; document.body.appendChild(tsHost); }
        var done = false;
        function finish(t) { if (!done) { done = true; resolve(t || ''); } }
        if (tsWidget !== null) { try { ts.remove(tsWidget); } catch (e) {} }
        tsWidget = ts.render(tsHost, { sitekey: TURNSTILE_SITEKEY, size: 'invisible', callback: finish, 'error-callback': function () { finish(''); } });
        ts.execute(tsWidget);
        setTimeout(function () { finish(''); }, 8000);
      });
    });
  }

  /* ---------- Send one signup ---------- */
  function subscribe(p) {
    var src = p.source || 'direct';
    if (!p.source) { try { src = localStorage.getItem('gbtw_src') || 'direct'; } catch (e) {} }
    return getToken().then(function (token) {
      var ctl = typeof AbortController === 'function' ? new AbortController() : null;
      var timer = setTimeout(function () { if (ctl) ctl.abort(); }, 12000);
      return fetch(ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: p.email, firstName: p.firstName || '', role: p.role || '', stage: p.stage || '', focus: p.focus || '',
          source: src, offer: p.offer || 'email', page: location.pathname, hp: p.hp || '', token: token
        }),
        signal: ctl ? ctl.signal : undefined
      }).then(function (res) {
        clearTimeout(timer);
        return res.json().catch(function () { return { ok: false }; });
      }).catch(function (e) {
        clearTimeout(timer);
        return { ok: false, error: 'network' };
      });
    });
  }
  window.gbtwSubscribe = subscribe;

  /* ---------- Email-only boxes ---------- */
  document.querySelectorAll('form.email-form').forEach(function (form) {
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var input = form.querySelector('input[type=email]');
      var btn = form.querySelector('button[type=submit]');
      var email = input ? input.value.trim() : '';
      var note = form.parentNode.querySelector('.email-note');
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        if (note) note.textContent = 'Enter a full email address, like name@example.com.';
        if (input) input.focus();
        return;
      }
      var hp = form.querySelector('input[name=hp]');
      var label = btn ? btn.textContent : '';
      if (btn) { btn.disabled = true; btn.textContent = 'Sending…'; }
      subscribe({ email: email, offer: 'email', hp: hp ? hp.value : '' }).then(function (out) {
        if (out && out.ok) {
          track('newsletter_signup', { form_name: 'email_box', page: location.pathname });
          form.hidden = true;
          if (note) note.textContent = 'You’re on the list. Watch for a note from Noah in your inbox.';
          else form.insertAdjacentHTML('afterend', '<p class="email-note">You’re on the list. Watch for a note from Noah in your inbox.</p>');
        } else {
          if (btn) { btn.disabled = false; btn.textContent = label; }
          if (note) note.innerHTML = 'Something went wrong on our end. Try again, or email <a href="mailto:noah@goboilthewater.com">noah@goboilthewater.com</a>.';
        }
      });
    });
  });
})();
