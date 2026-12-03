// Serici Beauty — website + Tap Payments checkout.
// No outside packages needed. Settings come from Railway "Variables":
//   TAP_SECRET_KEY          Tap secret key (sk_test_... to test, sk_live_... to go live)   [required to sell]
//   DELIVERY_INSIDE_DOHA    delivery fee in QAR for inside Doha, e.g. 20                    [required to sell]
//   DELIVERY_OUTSIDE_DOHA   delivery fee in QAR for outside Doha, e.g. 35                   [required to sell]
//   SITE_URL                https://sericibeauty.com (default)
//   RESEND_API_KEY          optional — sends you an order email for every paid order
//   ORDER_EMAIL             optional — where order emails go (default sericibeauty@gmail.com)

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const SITE_URL = (process.env.SITE_URL || 'https://sericibeauty.com').replace(/\/$/, '');
const TAP_KEY = process.env.TAP_SECRET_KEY || '';
const RESEND_KEY = process.env.RESEND_API_KEY || '';
const ORDER_EMAIL = process.env.ORDER_EMAIL || 'sericibeauty@gmail.com';
const fee = v => { const n = Number(v); return Number.isFinite(n) && n >= 0 ? n : null; };
const DELIVERY = { inside: fee(process.env.DELIVERY_INSIDE_DOHA), outside: fee(process.env.DELIVERY_OUTSIDE_DOHA) };

// Prices live here on the server, so nobody can change them in their browser.
const PRODUCTS = {
  featherweight: { name: 'The Featherweight Élixir', price: 189 },
  restorative:   { name: 'The Restorative Élixir',   price: 189 },
};

// ---------- reviews (saved on a Railway volume so they survive restarts) ----------
const DATA_DIR = process.env.RAILWAY_VOLUME_MOUNT_PATH || process.env.REVIEWS_DIR || path.join(__dirname, 'data');
const REVIEWS_FILE = path.join(DATA_DIR, 'reviews.json');
const ADMIN_KEY = process.env.ADMIN_KEY || '';
let reviews = [];
try { fs.mkdirSync(DATA_DIR, { recursive: true }); reviews = JSON.parse(fs.readFileSync(REVIEWS_FILE, 'utf8')); if (!Array.isArray(reviews)) reviews = []; }
catch (e) { reviews = []; }
function saveReviews() {
  const tmp = REVIEWS_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(reviews, null, 1));
  fs.renameSync(tmp, REVIEWS_FILE);
}
const REVIEW_PRODUCTS = ['featherweight', 'restorative', 'root', 'massager', 'both'];
const postLog = new Map(); // ip -> [timestamps]
function clientIp(req) { return String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim(); }
function rateLimited(ip) {
  const now = Date.now(), hour = 3600e3;
  const list = (postLog.get(ip) || []).filter(t => now - t < hour);
  if (list.length >= 3) { postLog.set(ip, list); return true; }
  list.push(now); postLog.set(ip, list); return false;
}
const publicReview = r => ({ id: r.id, name: r.name, rating: r.rating, product: r.product, text: r.text, date: r.date });

async function postReview(req, res) {
  let input;
  try { input = JSON.parse(await readBody(req, 8000)); } catch { return sendJSON(res, 400, { error: 'bad_request' }); }
  if (input.website) return sendJSON(res, 200, { ok: true }); // bot trap
  const name = clean(input.name, 40);
  const text = String(input.text == null ? '' : input.text).replace(/[\u0000-\u0008\u000b-\u001f]/g, ' ').trim().slice(0, 800);
  const rating = Math.round(Number(input.rating));
  const product = REVIEW_PRODUCTS.includes(input.product) ? input.product : '';
  if (!name || name.length < 2) return sendJSON(res, 400, { error: 'name' });
  if (!(rating >= 1 && rating <= 5)) return sendJSON(res, 400, { error: 'rating' });
  if (text.length < 10) return sendJSON(res, 400, { error: 'text' });
  if (rateLimited(clientIp(req))) return sendJSON(res, 429, { error: 'too_many' });
  const review = { id: crypto.randomBytes(6).toString('hex'), name, rating, product, text, date: new Date().toISOString(), ip: clientIp(req).slice(0, 45) };
  reviews.unshift(review);
  try { saveReviews(); } catch (e) { console.error('could not save review', e.message); }
  console.log(`NEW REVIEW ${review.id} | ${rating}★ | ${name} | ${product || '-'} | ${text.slice(0, 120)}`);
  sendJSON(res, 200, { ok: true, review: publicReview(review) });
}

function keyOk(k) {
  if (!ADMIN_KEY || typeof k !== 'string' || k.length !== ADMIN_KEY.length) return false;
  return crypto.timingSafeEqual(Buffer.from(k), Buffer.from(ADMIN_KEY));
}
function adminPage(res, key, msg) {
  const rows = reviews.map(r => `<li><div><b>${'★'.repeat(r.rating)}${'☆'.repeat(5 - r.rating)}</b> <strong>${esc(r.name)}</strong> <small>${esc(r.product || '')} · ${esc(r.date.slice(0, 10))}</small><p>${esc(r.text)}</p></div>
    <form method="post" action="/admin/delete" onsubmit="return confirm('Delete this review?')"><input type="hidden" name="key" value="${esc(key)}"><input type="hidden" name="id" value="${esc(r.id)}"><button>Delete</button></form></li>`).join('');
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex', 'Referrer-Policy': 'no-referrer' });
  res.end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Serici reviews admin</title>
<style>body{font-family:-apple-system,system-ui,sans-serif;background:#F4EADB;color:#3B271B;margin:0;padding:24px;max-width:760px;margin:auto}h1{font-weight:400}li{list-style:none;background:#fff8ec;border:1px solid #dacbb3;border-radius:6px;padding:16px;margin:0 0 12px;display:flex;gap:16px;justify-content:space-between;align-items:flex-start}ul{padding:0}b{color:#9C6B3B}small{color:#86674D}p{margin:8px 0 0;white-space:pre-wrap}button{background:#8E3A22;color:#fff;border:0;border-radius:6px;padding:10px 14px;font-size:15px}.msg{background:#3B271B;color:#F4EADB;padding:10px 14px;border-radius:6px}</style>
<h1>Serici reviews (${reviews.length})</h1>${msg ? `<p class="msg">${esc(msg)}</p>` : ''}<ul>${rows || '<li>No reviews yet.</li>'}</ul>`);
}
async function adminDelete(req, res) {
  const params = new URLSearchParams(await readBody(req, 2000).catch(() => ''));
  const key = params.get('key') || '';
  if (!keyOk(key)) { res.writeHead(403, { 'Content-Type': 'text/plain' }); return res.end('Not allowed'); }
  const id = params.get('id');
  const before = reviews.length;
  reviews = reviews.filter(r => r.id !== id);
  if (reviews.length !== before) { try { saveReviews(); } catch (e) { console.error(e.message); } }
  adminPage(res, key, reviews.length !== before ? 'Review deleted.' : 'Review not found.');
}

const shopOpen = () => Boolean(TAP_KEY) && DELIVERY.inside !== null && DELIVERY.outside !== null;

// ---------- static files ----------
const ROOT = __dirname;
const STATIC = {
  '/': ['index.html', 'text/html; charset=utf-8', 'no-cache'],
  '/index.html': ['index.html', 'text/html; charset=utf-8', 'no-cache'],
  '/quiz': ['index.html', 'text/html; charset=utf-8', 'no-cache'],
  '/guide': ['index.html', 'text/html; charset=utf-8', 'no-cache'],
  '/shop': ['index.html', 'text/html; charset=utf-8', 'no-cache'],
  '/order': ['index.html', 'text/html; charset=utf-8', 'no-cache'],
  '/directions': ['index.html', 'text/html; charset=utf-8', 'no-cache'],
  '/about': ['index.html', 'text/html; charset=utf-8', 'no-cache'],
  '/reviews': ['index.html', 'text/html; charset=utf-8', 'no-cache'],
  '/favicon.ico': ['favicon.ico', 'image/x-icon', 'public, max-age=86400'],
  '/apple-touch-icon.png': ['apple-touch-icon.png', 'image/png', 'public, max-age=86400'],
};
function serveStatic(res, route) {
  const [file, type, cache] = STATIC[route];
  fs.readFile(path.join(ROOT, file), (err, data) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': cache, 'X-Content-Type-Options': 'nosniff' });
    res.end(data);
  });
}

// ---------- helpers ----------
function sendJSON(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}
function redirect(res, to) { res.writeHead(302, { Location: to, 'Cache-Control': 'no-store' }); res.end(); }
function readBody(req, limit = 20000) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > limit) { reject(new Error('too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}
const clean = (v, max = 120) => String(v == null ? '' : v).replace(/[\u0000-\u001f<>]/g, ' ').trim().slice(0, max);
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

async function tap(method, url, body) {
  const r = await fetch((process.env.TAP_API_BASE || 'https://api.tap.company/v2') + url, {
    method,
    headers: { Authorization: 'Bearer ' + TAP_KEY, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error('Tap error ' + r.status); e.data = data; throw e; }
  return data;
}

// ---------- create a checkout ----------
async function createCheckout(req, res) {
  if (!shopOpen()) return sendJSON(res, 503, { error: 'closed' });
  let input;
  try { input = JSON.parse(await readBody(req)); } catch { return sendJSON(res, 400, { error: 'bad_request' }); }

  const lines = [];
  for (const [id, qty] of Object.entries(input.items || {})) {
    const p = PRODUCTS[id]; const q = Math.floor(Number(qty));
    if (p && q >= 1 && q <= 20) lines.push({ id, name: p.name, qty: q, price: p.price });
  }
  if (!lines.length) return sendJSON(res, 400, { error: 'empty_cart' });

  const zone = input.zone === 'outside' ? 'outside' : input.zone === 'inside' ? 'inside' : null;
  if (!zone) return sendJSON(res, 400, { error: 'no_zone' });

  const c = input.customer || {};
  const firstName = clean(c.firstName, 40), lastName = clean(c.lastName, 40);
  const phone = String(c.phone || '').replace(/\D/g, '').replace(/^974/, '').slice(0, 12);
  const email = clean(c.email, 100);
  const address = {
    area: clean(c.area, 60), zone: clean(c.zoneNo, 10), street: clean(c.street, 20),
    building: clean(c.building, 20), unit: clean(c.unit, 20), notes: clean(c.notes, 200),
  };
  if (!firstName || phone.length !== 8 || !address.zone || !address.street || !address.building) return sendJSON(res, 400, { error: 'missing_details' });
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return sendJSON(res, 400, { error: 'bad_email' });

  const subtotal = lines.reduce((s, l) => s + l.qty * l.price, 0);
  const delivery = DELIVERY[zone];
  const total = Math.round((subtotal + delivery) * 100) / 100;
  const orderId = 'SB-' + Date.now().toString(36).toUpperCase().slice(-5) + crypto.randomBytes(1).toString('hex').toUpperCase();
  const itemsText = lines.map(l => `${l.qty} x ${l.name}`).join(', ');
  const addressText = [address.area && `Area: ${address.area}`, address.zone && `Zone ${address.zone}`, address.street && `Street ${address.street}`,
    address.building && `Building ${address.building}`, address.unit && `Unit ${address.unit}`].filter(Boolean).join(', ');

  const customer = { first_name: firstName, last_name: lastName || '-', phone: { country_code: 974, number: Number(phone) } };
  if (email) customer.email = email;

  try {
    const charge = await tap('POST', '/charges', {
      amount: total,
      currency: 'QAR',
      customer_initiated: true,
      threeDSecure: true,
      save_card: false,
      description: `Serici Beauty ${orderId}: ${itemsText} + delivery (${zone === 'inside' ? 'inside Doha' : 'outside Doha'})`.slice(0, 250),
      metadata: {
        udf1: itemsText.slice(0, 250),
        udf2: (zone === 'inside' ? 'Inside Doha' : 'Outside Doha') + ` (delivery ${delivery} QAR)`,
        udf3: addressText.slice(0, 250),
        udf4: (address.notes || '-').slice(0, 250),
        udf5: input.lang === 'ar' ? 'ar' : 'en',
      },
      reference: { transaction: orderId, order: orderId },
      receipt: { email: Boolean(email), sms: true },
      customer,
      source: { id: 'src_all' },
      post: { url: SITE_URL + '/api/tap-webhook' },
      redirect: { url: SITE_URL + '/order-complete' },
    });
    const url = charge && charge.transaction && charge.transaction.url;
    if (!url) throw new Error('no payment url');
    sendJSON(res, 200, { url, orderId });
  } catch (e) {
    console.error('checkout failed', e.message, JSON.stringify(e.data || {}));
    sendJSON(res, 502, { error: 'payment_unavailable' });
  }
}

// ---------- after payment ----------
const notified = new Set();
async function notifyOrder(charge) {
  if (!charge || charge.status !== 'CAPTURED' || notified.has(charge.id)) return;
  notified.add(charge.id);
  const m = charge.metadata || {}; const cu = charge.customer || {};
  const order = (charge.reference && charge.reference.order) || charge.id;
  const phone = cu.phone ? `+${cu.phone.country_code} ${cu.phone.number}` : '-';
  console.log(`PAID ORDER ${order} | ${charge.amount} ${charge.currency} | ${m.udf1} | ${m.udf2} | ${cu.first_name} ${cu.last_name} ${phone} | ${m.udf3} | notes: ${m.udf4}`);
  if (!RESEND_KEY) return;
  const rows = [['Order', order], ['Paid', `${charge.amount} ${charge.currency}`], ['Items', m.udf1], ['Delivery', m.udf2],
    ['Name', `${cu.first_name || ''} ${cu.last_name && cu.last_name !== '-' ? cu.last_name : ''}`], ['Phone', phone],
    ['Email', cu.email || '-'], ['Address', m.udf3], ['Notes', m.udf4], ['Tap payment', charge.id]];
  const html = `<div style="font-family:Georgia,serif;color:#3B271B"><h2 style="font-weight:400">New paid order — ${esc(order)}</h2>
    <table cellpadding="8" style="border-collapse:collapse;font-family:Arial,sans-serif;font-size:14px">${rows.map(([k, v]) =>
      `<tr><td style="color:#86674D;border-bottom:1px solid #eadcc6">${esc(k)}</td><td style="border-bottom:1px solid #eadcc6"><b>${esc(v || '-')}</b></td></tr>`).join('')}</table></div>`;
  try {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + RESEND_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: 'Serici Beauty Orders <onboarding@resend.dev>', to: [ORDER_EMAIL],
        subject: `New order ${order} — ${charge.amount} QAR (paid)`, html }),
    });
    if (!r.ok) console.error('order email failed', r.status, await r.text());
  } catch (e) { console.error('order email failed', e.message); }
}

async function orderComplete(req, res, query) {
  const id = String(query.get('tap_id') || '');
  if (!/^chg_[A-Za-z0-9]+$/.test(id) || !TAP_KEY) return redirect(res, '/?payment=failed');
  try {
    const charge = await tap('GET', '/charges/' + id);
    if (charge.status === 'CAPTURED') {
      await notifyOrder(charge);
      const order = (charge.reference && charge.reference.order) || '';
      return redirect(res, '/?payment=success&order=' + encodeURIComponent(order));
    }
    return redirect(res, '/?payment=failed');
  } catch (e) {
    console.error('order check failed', e.message);
    return redirect(res, '/?payment=failed');
  }
}

async function tapWebhook(req, res) {
  let body = {};
  try { body = JSON.parse(await readBody(req, 200000)); } catch {}
  res.writeHead(200); res.end('ok');
  // Never trust the webhook body on its own: look the payment up with Tap directly.
  const id = body && body.id;
  if (typeof id === 'string' && /^chg_[A-Za-z0-9]+$/.test(id) && TAP_KEY) {
    try { await notifyOrder(await tap('GET', '/charges/' + id)); } catch (e) { console.error('webhook check failed', e.message); }
  }
}

// ---------- router ----------
http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const route = url.pathname;
  try {
    if (req.method === 'GET' && route === '/api/shop') {
      return sendJSON(res, 200, { open: shopOpen(), delivery: DELIVERY, products: PRODUCTS, test: TAP_KEY.startsWith('sk_test') });
    }
    if (req.method === 'GET' && route === '/api/reviews') return sendJSON(res, 200, { reviews: reviews.slice(0, 200).map(publicReview) });
    if (req.method === 'POST' && route === '/api/reviews') return postReview(req, res);
    if (req.method === 'GET' && route === '/admin') {
      const k = url.searchParams.get('key') || '';
      if (!keyOk(k)) { res.writeHead(403, { 'Content-Type': 'text/plain' }); return res.end('Not allowed'); }
      return adminPage(res, k, '');
    }
    if (req.method === 'POST' && route === '/admin/delete') return adminDelete(req, res);
    if (req.method === 'POST' && route === '/api/checkout') return createCheckout(req, res);
    if (req.method === 'GET' && route === '/order-complete') return orderComplete(req, res, url.searchParams);
    if (req.method === 'POST' && route === '/api/tap-webhook') return tapWebhook(req, res);
    if ((req.method === 'GET' || req.method === 'HEAD') && STATIC[route]) return serveStatic(res, route);
    res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('Not found');
  } catch (e) {
    console.error(e);
    if (!res.headersSent) sendJSON(res, 500, { error: 'server_error' });
  }
}).listen(PORT, () => console.log(`Serici Beauty running on port ${PORT} — shop ${shopOpen() ? 'OPEN' : 'closed (waiting for settings)'}`));
