/* Go Boil the Water: signup Worker.
   Takes a signup from any form on goboilthewater.com and puts the person into GoHighLevel.

   Secrets / variables (set in the Cloudflare dashboard, never in this file):
     GHL_TOKEN          secret   GHL Private Integration token (scopes: contacts view + edit)
     GHL_LOCATION_ID    variable H8slkkGlCGWUBJVUqWwg
     TURNSTILE_SECRET   secret   optional; when set, every signup must carry a valid Turnstile token
*/

const GHL = 'https://services.leadconnectorhq.com';
const ALLOWED_ORIGINS = ['https://goboilthewater.com', 'https://www.goboilthewater.com'];

/* Role the form sends -> the tag the Welcome workflow branches on. */
const ROLE_TAGS = {
  'husband/partner': 'role-husband-partner',
  'husband': 'role-husband-partner',
  'partner': 'role-husband-partner',
  'mom': 'role-mom',
  'midwife': 'role-midwife-doula',
  'doula': 'role-midwife-doula'
};

/* Which offer or form the person came through -> tags that say what they asked for. */
const OFFER_TAGS = {
  ch1: ['lm-chapter-1', 'src-quiz'],
  workbook: ['lm-workbook', 'src-quiz'],
  email: ['src-email-box'],
  guest: ['form-guest'],
  directory: ['form-directory'],
  bulk: ['form-bulk']
};

/* A contact with any of these tags never gets the Welcome (and so never the Follow-up) again. */
const NO_WELCOME_IF = ['auto-welcome-sent', 'auto-welcome-start', 'src-mailchimp-import', 'status-unsubscribed'];

function slug(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30);
}

function cors(request) {
  const origin = request.headers.get('Origin') || '';
  const ok = ALLOWED_ORIGINS.includes(origin);
  return {
    'Access-Control-Allow-Origin': ok ? origin : ALLOWED_ORIGINS[0],
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin'
  };
}

function json(request, body, status) {
  return new Response(JSON.stringify(body), {
    status: status || 200,
    headers: Object.assign({ 'Content-Type': 'application/json' }, cors(request))
  });
}

async function readBody(request) {
  const type = request.headers.get('Content-Type') || '';
  if (type.includes('application/json')) return { data: await request.json(), form: false };
  const fd = await request.formData();
  const data = {};
  for (const [k, v] of fd.entries()) data[k] = typeof v === 'string' ? v : '';
  // Plain HTML form fallback uses the old field names.
  if (data.EMAIL && !data.email) data.email = data.EMAIL;
  if (data.FNAME && !data.firstName) data.firstName = data.FNAME;
  return { data, form: true };
}

async function turnstileOk(env, token, ip) {
  if (!env.TURNSTILE_SECRET) return true;
  if (!token) return false;
  const body = new URLSearchParams({ secret: env.TURNSTILE_SECRET, response: token });
  if (ip) body.set('remoteip', ip);
  const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body });
  const out = await r.json().catch(() => ({}));
  return !!out.success;
}

async function ghl(env, path, method, body) {
  const res = await fetch(GHL + path, {
    method,
    headers: {
      'Authorization': 'Bearer ' + env.GHL_TOKEN,
      'Version': '2021-07-28',
      'Content-Type': 'application/json',
      'Accept': 'application/json'
    },
    body: body ? JSON.stringify(body) : undefined
  });
  const text = await res.text();
  let out = {};
  try { out = text ? JSON.parse(text) : {}; } catch (e) { out = { raw: text }; }
  if (!res.ok) {
    const err = new Error('GHL ' + method + ' ' + path + ' -> ' + res.status + ' ' + text.slice(0, 300));
    err.status = res.status;
    throw err;
  }
  return out;
}

function buildTags(d) {
  const tags = ['src-website'];
  const role = ROLE_TAGS[String(d.role || '').toLowerCase()];
  if (role) tags.push(role);
  (OFFER_TAGS[d.offer] || []).forEach(t => tags.push(t));
  if (d.stage) tags.push('stage-' + slug(d.stage));
  String(d.focus || '').split(',').map(slug).filter(Boolean).slice(0, 4).forEach(f => tags.push('focus-' + f));
  if (d.source && slug(d.source)) tags.push('from-' + slug(d.source));
  return Array.from(new Set(tags));
}

async function handleSignup(env, d) {
  const email = String(d.email || '').trim().toLowerCase();
  const firstName = String(d.firstName || '').trim().slice(0, 60);

  // 1. Create or find the contact. Tags are NOT sent here: GHL would overwrite the ones already on the contact.
  const body = { locationId: env.GHL_LOCATION_ID, email, source: 'goboilthewater.com' };
  if (firstName) body.firstName = firstName;
  const up = await ghl(env, '/contacts/upsert', 'POST', body);
  const contact = up.contact || {};
  const id = contact.id;
  if (!id) throw new Error('GHL upsert returned no contact id');
  const existing = (contact.tags || []).map(t => String(t).toLowerCase());

  // 2. Add what we learned about them (role first, so the Welcome branches correctly).
  await ghl(env, '/contacts/' + id + '/tags', 'POST', { tags: buildTags(d) });

  // 3. Start the Welcome only for people who have never had it.
  const blocked = NO_WELCOME_IF.some(t => existing.includes(t));
  let welcomed = false;
  if (!blocked) {
    await ghl(env, '/contacts/' + id + '/tags', 'POST', { tags: ['auto-welcome-start'] });
    welcomed = true;
  }
  return { contactId: id, isNew: !!up.new, welcomed };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(request) });
    if (url.pathname !== '/subscribe' || request.method !== 'POST') return json(request, { ok: false, error: 'not_found' }, 404);

    const origin = request.headers.get('Origin');
    if (origin && !ALLOWED_ORIGINS.includes(origin)) return json(request, { ok: false, error: 'origin' }, 403);

    let parsed;
    try { parsed = await readBody(request); } catch (e) { return json(request, { ok: false, error: 'bad_request' }, 400); }
    const d = parsed.data || {};

    // Honeypot: real people leave this empty. Pretend it worked.
    if (d.hp || d.b_hp) return json(request, { ok: true });

    const email = String(d.email || '').trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) return json(request, { ok: false, error: 'email' }, 400);

    if (!(await turnstileOk(env, d.token || d['cf-turnstile-response'], request.headers.get('CF-Connecting-IP')))) {
      return json(request, { ok: false, error: 'captcha' }, 400);
    }

    try {
      const out = await handleSignup(env, d);
      if (parsed.form) return Response.redirect((origin || ALLOWED_ORIGINS[0]) + '/?subscribed=1', 303);
      return json(request, { ok: true, welcomed: out.welcomed });
    } catch (e) {
      console.error(e.message);
      return json(request, { ok: false, error: 'server' }, 502);
    }
  }
};
