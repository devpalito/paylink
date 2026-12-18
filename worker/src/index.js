import bcrypt from 'bcryptjs';
import { z } from 'zod';

// ---------- helpers ----------
const now = () => new Date().toISOString();
const uuid = () => crypto.randomUUID();
const ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_-';
function nanoid(size = 12) {
  const bytes = crypto.getRandomValues(new Uint8Array(size));
  let out = '';
  for (let i = 0; i < size; i++) out += ALPHABET[bytes[i] & 63];
  return out;
}
const enc = new TextEncoder();
const b64url = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const b64urlDecode = str => {
  const pad = str.length % 4 ? '='.repeat(4 - (str.length % 4)) : '';
  const bin = atob(str.replace(/-/g, '+').replace(/_/g, '/') + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};
async function hmacKey(secret) {
  return crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}
async function signToken(payload, secret) {
  const header = b64url(enc.encode(JSON.stringify({ alg: 'HS256', typ: 'JWT' })));
  const body = b64url(enc.encode(JSON.stringify({ ...payload, exp: Math.floor(Date.now() / 1000) + 12 * 3600 })));
  const data = `${header}.${body}`;
  const sig = await crypto.subtle.sign('HMAC', await hmacKey(secret), enc.encode(data));
  return `${data}.${b64url(sig)}`;
}
async function verifyToken(token, secret) {
  try {
    const parts = String(token || '').split('.');
    if (parts.length !== 3) return null;
    const data = `${parts[0]}.${parts[1]}`;
    const sig = b64urlDecode(parts[2]);
    const ok = await crypto.subtle.verify('HMAC', await hmacKey(secret), sig, enc.encode(data));
    if (!ok) return null;
    const payload = JSON.parse(new TextDecoder().decode(b64urlDecode(parts[1])));
    if (!payload.exp || payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch { return null; }
}

const DEFAULT_CURRENCIES = ['NGN', 'USD', 'GHS', 'KES', 'ZAR', 'EUR', 'GBP', 'CAD', 'AUD', 'JPY', 'XOF', 'EGP', 'INR', 'AED', 'TRY', 'CNY'];
const safeHttps = value => {
  try { const u = new URL(value); return u.protocol === 'https:' && !u.username && !u.password; }
  catch { return false; }
};
const LOGO_MAX = 60000;
const safeLogo = value => {
  if (!value) return true;
  if (typeof value !== 'string' || value.length > LOGO_MAX) return false;
  if (/^data:image\/(png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(value)) return true;
  return value.length <= 500 && safeHttps(value);
};
const publicOrder = o => ({
  id: o.id, description: o.description, amountKobo: o.amount_kobo,
  amount: Number((o.amount_kobo / 100).toFixed(2)), currency: o.currency,
  status: o.status, createdAt: o.created_at, customerName: o.customer_name || '',
  confirmedAt: o.confirmed_at || '', rejectionReason: o.rejection_reason || '',
  slipStatus: o.slip_status || '', slipUploadedAt: o.slip_uploaded_at || '',
  slipId: o.slip_id || ''
});
const EXCHANGE_DEFAULT_URLS = { bybit: 'https://www.bybit.com/', bitget: 'https://www.bitget.com/', binance: 'https://www.binance.com/' };
const defaultExchangeUrl = name => {
  const key = String(name || '').toLowerCase();
  for (const k of Object.keys(EXCHANGE_DEFAULT_URLS)) if (key.includes(k)) return EXCHANGE_DEFAULT_URLS[k];
  return 'https://www.bybit.com/';
};
const SLIP_MAX_BYTES = 2 * 1024 * 1024;
const SLIP_MIMES = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'application/pdf'];
const CHUNK = 50000;
const slipMeta = s => ({ id: s.id, orderId: s.order_id, providerId: s.provider_id, providerName: s.provider_name, filename: s.filename, mimeType: s.mime_type, sizeBytes: s.size_bytes, status: s.status, rejectReason: s.reject_reason || '', uploadedAt: s.uploaded_at, reviewedAt: s.reviewed_at || '', reviewedBy: s.reviewed_by || '' });

// Simple in-memory rate limiter (best effort per isolate).
const buckets = new Map();
function rateLimited(key, limit, windowMs) {
  const ts = Date.now();
  const arr = (buckets.get(key) || []).filter(t => ts - t < windowMs);
  if (arr.length >= limit) { buckets.set(key, arr); return true; }
  arr.push(ts); buckets.set(key, arr);
  if (buckets.size > 5000) buckets.clear();
  return false;
}

// ---------- main handler ----------
export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method.toUpperCase();
    const origins = (env.WEB_ORIGIN || 'http://localhost:5173').split(',').map(s => s.trim()).filter(Boolean);
    const reqOrigin = request.headers.get('Origin') || '';
    const allowOrigin = origins.includes(reqOrigin) ? reqOrigin : origins[0];
    const cors = {
      'Access-Control-Allow-Origin': allowOrigin,
      'Access-Control-Allow-Methods': 'GET,POST,PATCH,PUT,DELETE,OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type,Authorization',
      'Access-Control-Max-Age': '86400',
      'Vary': 'Origin'
    };
    const json = (data, status = 200, extra = {}) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...cors, ...extra } });
    const empty = (status = 204) => new Response(null, { status, headers: cors });

    if (method === 'OPTIONS') return empty(204);

    const db = env.DB;
    let m;
    try {
      await ensureAdmin(db, env);

      if (method === 'GET' && path === '/') return json({ ok: true, service: 'PAYCOM API', health: '/api/health', runtime: 'cloudflare-worker-d1' });
      if (method === 'GET' && path === '/api/health') return json({ ok: true, service: 'PAYCOM API' });
      if (method === 'GET' && path === '/api/currencies') {
        const extra = (env.EXTRA_CURRENCIES || '').split(',').map(c => c.trim().toUpperCase()).filter(c => /^[A-Z]{3}$/.test(c));
        return json({ currencies: [...new Set([...DEFAULT_CURRENCIES, ...extra])] });
      }

      // ---------- auth ----------
      if (method === 'POST' && path === '/api/auth/register') {
        if (rateLimited(`reg:${request.headers.get('CF-Connecting-IP') || 'x'}`, 30, 15 * 60_000)) return json({ error: 'Too many attempts. Please try again later.' }, 429);
        const body = await readJson(request);
        const parsed = z.object({ email: z.string().email().max(180), password: z.string().min(10).max(100) }).safeParse(body);
        if (!parsed.success) return json({ error: 'Enter a valid email and a password of at least 10 characters.' }, 400);
        const email = parsed.data.email.toLowerCase();
        const existing = await db.prepare('SELECT id FROM users WHERE email=?').bind(email).first();
        if (existing) return json({ error: 'An account with this email already exists.' }, 409);
        const user = { id: uuid(), email };
        await db.prepare('INSERT INTO users (id,email,password_hash,created_at) VALUES (?,?,?,?)')
          .bind(user.id, email, await bcrypt.hash(parsed.data.password, 10), now()).run();
        const isAdmin = isAdminEmail(email, env);
        return json({ token: await signToken({ sub: user.id, email }, env.JWT_SECRET), user: { ...user, isAdmin } }, 201);
      }
      if (method === 'POST' && path === '/api/auth/login') {
        if (rateLimited(`login:${request.headers.get('CF-Connecting-IP') || 'x'}`, 40, 15 * 60_000)) return json({ error: 'Too many attempts. Please try again later.' }, 429);
        const body = await readJson(request);
        const parsed = z.object({ email: z.string().email(), password: z.string().min(1) }).safeParse(body);
        if (!parsed.success) return json({ error: 'Enter your email and password.' }, 400);
        const row = await db.prepare('SELECT * FROM users WHERE email=?').bind(parsed.data.email.toLowerCase()).first();
        if (!row || !(await bcrypt.compare(parsed.data.password, row.password_hash))) return json({ error: 'Incorrect email or password.' }, 401);
        const isAdmin = isAdminEmail(row.email, env);
        return json({ token: await signToken({ sub: row.id, email: row.email }, env.JWT_SECRET), user: { id: row.id, email: row.email, isAdmin } });
      }
      if (method === 'POST' && path === '/api/auth/reset-password') {
        if (rateLimited(`reset:${request.headers.get('CF-Connecting-IP') || 'x'}`, 20, 15 * 60_000)) return json({ error: 'Too many attempts. Please try again later.' }, 429);
        const body = await readJson(request);
        const parsed = z.object({ email: z.string().email().max(180), newPassword: z.string().min(10).max(100) }).safeParse(body);
        if (!parsed.success) return json({ error: 'Enter your registered email and a new password of at least 10 characters.' }, 400);
        const email = parsed.data.email.toLowerCase();
        const user = await db.prepare('SELECT id FROM users WHERE email=?').bind(email).first();
        if (!user) return json({ error: 'No account exists for that email address.' }, 404);
        await db.prepare('UPDATE users SET password_hash=? WHERE id=?').bind(await bcrypt.hash(parsed.data.newPassword, 10), user.id).run();
        return json({ ok: true, message: 'Password changed. You can sign in with your new password.' });
      }

      const auth = await authenticate(request, env, db);
      if (path === '/api/me' && method === 'GET') {
        if (!auth.user) return json({ error: auth.error || 'Please sign in again.' }, 401);
        return json({ user: { ...auth.user, isAdmin: auth.isAdmin } });
      }
      if (method === 'POST' && path === '/api/auth/change-password') {
        if (!auth.user) return json({ error: auth.error || 'Please sign in again.' }, 401);
        const body = await readJson(request);
        const parsed = z.object({ currentPassword: z.string().min(1).max(100), newPassword: z.string().min(10).max(100) }).safeParse(body);
        if (!parsed.success) return json({ error: 'New password must be between 10 and 100 characters.' }, 400);
        const row = await db.prepare('SELECT * FROM users WHERE id=?').bind(auth.user.id).first();
        if (!row || !(await bcrypt.compare(parsed.data.currentPassword, row.password_hash))) return json({ error: 'Current password is incorrect.' }, 401);
        await db.prepare('UPDATE users SET password_hash=? WHERE id=?').bind(await bcrypt.hash(parsed.data.newPassword, 10), auth.user.id).run();
        return json({ ok: true, message: 'Password updated.' });
      }

      // ---------- public providers ----------
      if (method === 'GET' && path === '/api/crypto-providers') {
        const { results } = await db.prepare('SELECT id,name,website_url,kind,network,wallet_address,logo_url,enabled,display_mode FROM crypto_providers WHERE enabled=1 ORDER BY kind DESC, name').all();
        const providers = (results || []).map(p => ({ ...p, kind: p.kind || 'onramp', url: p.website_url || (p.kind === 'exchange' ? defaultExchangeUrl(p.name) : '') }));
        return json({ providers });
      }

      // ---------- admin routes ----------
      if (path.startsWith('/api/admin/')) {
        if (!auth.user) return json({ error: auth.error || 'Please sign in again.' }, 401);
        if (!auth.isAdmin) return json({ error: 'Administrator access is required for this account.' }, 403);

        if (method === 'GET' && path === '/api/admin/stats') {
          const users = await db.prepare('SELECT COUNT(*) AS c FROM users').first();
          const orders = await db.prepare('SELECT COUNT(*) AS c FROM orders').first();
          const providers = await db.prepare('SELECT COUNT(*) AS c FROM crypto_providers').first();
          const visits = await db.prepare('SELECT COUNT(*) AS c FROM analytics_visits').first();
          const paid = await db.prepare("SELECT COALESCE(SUM(amount_kobo),0) AS s FROM orders WHERE status='paid'").first();
          const confirmed = await db.prepare("SELECT COUNT(*) AS c FROM orders WHERE status='paid'").first();
          const slipPending = await db.prepare("SELECT COUNT(*) AS c FROM orders WHERE status='slip_uploaded'").first();
          const rejected = await db.prepare("SELECT COUNT(*) AS c FROM orders WHERE status='rejected'").first();
          return json({ stats: { users: users.c, orders: orders.c, providers: providers.c, visits: visits.c, paidKobo: paid.s, confirmedOrders: confirmed.c, slipsAwaitingConfirmation: slipPending.c, rejectedOrders: rejected.c } });
        }
        if (method === 'GET' && path === '/api/admin/crypto-providers') {
          const { results } = await db.prepare('SELECT * FROM crypto_providers ORDER BY created_at DESC').all();
          return json({ providers: results || [] });
        }
        if (method === 'POST' && path === '/api/admin/crypto-providers') {
          const body = await readJson(request);
          const parsed = z.object({
            name: z.string().trim().min(2).max(60),
            kind: z.enum(['onramp', 'exchange']).default('onramp'),
            websiteUrl: z.string().url().optional().or(z.literal('')),
            checkoutUrlTemplate: z.string().url().optional().or(z.literal('')),
            walletAddress: z.string().trim().min(10).max(180),
            network: z.string().trim().min(2).max(60),
            displayMode: z.enum(['auto', 'embedded', 'browser']).default('auto'),
            enabled: z.boolean().default(true),
            logoUrl: z.string().trim().max(LOGO_MAX).optional()
          }).safeParse(body);
          if (!parsed.success) return json({ error: 'Enter a valid provider name, type and HTTPS URLs.' }, 400);
          const kind = parsed.data.kind || 'onramp';
          const websiteUrl = (parsed.data.websiteUrl || '').trim() || (kind === 'exchange' ? defaultExchangeUrl(parsed.data.name) : '');
          const template = (parsed.data.checkoutUrlTemplate || '').trim();
          if (!safeHttps(websiteUrl)) return json({ error: 'Enter a valid HTTPS website URL.' }, 400);
          if (kind === 'onramp' && !safeHttps(template)) return json({ error: 'Onramp providers require an HTTPS checkout URL template.' }, 400);
          if (kind === 'exchange' && template && !safeHttps(template)) return json({ error: 'Only HTTPS provider URLs are allowed.' }, 400);
          if (!safeLogo(parsed.data.logoUrl)) return json({ error: 'Logo must be a PNG/JPG/WebP/GIF image under 45KB, or an HTTPS URL.' }, 400);
          const idValue = nanoid(12);
          await db.prepare('INSERT INTO crypto_providers (id,name,website_url,checkout_url_template,wallet_address,network,enabled,display_mode,logo_url,kind,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
            .bind(idValue, parsed.data.name, websiteUrl, template, parsed.data.walletAddress, parsed.data.network, parsed.data.enabled ? 1 : 0, parsed.data.displayMode, parsed.data.logoUrl || '', kind, now()).run();
          const provider = await db.prepare('SELECT * FROM crypto_providers WHERE id=?').bind(idValue).first();
          return json({ provider }, 201);
        }
        m = path.match(/^\/api\/admin\/crypto-providers\/([^/]+)$/);
        if (m && method === 'PATCH') {
          const current = await db.prepare('SELECT * FROM crypto_providers WHERE id=?').bind(m[1]).first();
          if (!current) return json({ error: 'Provider not found.' }, 404);
          const body = await readJson(request);
          const parsed = z.object({
            name: z.string().trim().min(2).max(60).optional(), websiteUrl: z.string().url().optional().or(z.literal('')),
            checkoutUrlTemplate: z.string().url().optional().or(z.literal('')), walletAddress: z.string().trim().min(10).max(180).optional(),
            network: z.string().trim().min(2).max(60).optional(), enabled: z.boolean().optional(),
            displayMode: z.enum(['auto', 'embedded', 'browser']).optional(), logoUrl: z.string().trim().max(LOGO_MAX).optional(),
            kind: z.enum(['onramp', 'exchange']).optional()
          }).safeParse(body);
          if (!parsed.success) return json({ error: 'Invalid provider settings.' }, 400);
          const v = parsed.data;
          const kind = v.kind || current.kind || 'onramp';
          const website = (v.websiteUrl !== undefined ? v.websiteUrl : current.website_url) || (kind === 'exchange' ? defaultExchangeUrl(v.name || current.name) : '');
          const template = v.checkoutUrlTemplate !== undefined ? v.checkoutUrlTemplate : (current.checkout_url_template || '');
          if (!safeHttps(website)) return json({ error: 'Only HTTPS URLs are allowed.' }, 400);
          if (kind === 'onramp' && !safeHttps(template)) return json({ error: 'Onramp providers require an HTTPS checkout URL template.' }, 400);
          if (kind === 'exchange' && template && !safeHttps(template)) return json({ error: 'Only HTTPS URLs are allowed.' }, 400);
          if (v.logoUrl !== undefined && !safeLogo(v.logoUrl)) return json({ error: 'Logo must be a PNG/JPG/WebP/GIF image under 45KB, or an HTTPS URL.' }, 400);
          const logo = v.logoUrl === undefined ? (current.logo_url || '') : v.logoUrl;
          await db.prepare('UPDATE crypto_providers SET name=?,website_url=?,checkout_url_template=?,wallet_address=?,network=?,enabled=?,display_mode=?,logo_url=?,kind=? WHERE id=?')
            .bind(v.name || current.name, website, template, v.walletAddress || current.wallet_address, v.network || current.network,
              v.enabled === undefined ? current.enabled : (v.enabled ? 1 : 0), v.displayMode || current.display_mode, logo, kind, m[1]).run();
          const provider = await db.prepare('SELECT * FROM crypto_providers WHERE id=?').bind(m[1]).first();
          return json({ provider });
        }
        if (m && method === 'DELETE') {
          await db.batch([
            db.prepare('DELETE FROM crypto_checkouts WHERE provider_id=?').bind(m[1]),
            db.prepare('DELETE FROM crypto_providers WHERE id=?').bind(m[1])
          ]);
          return empty(204);
        }
        if (method === 'GET' && path === '/api/admin/orders') {
          const { results: orders } = await db.prepare(`SELECT o.*, u.email AS user_email FROM orders o LEFT JOIN users u ON u.id=o.user_id ORDER BY o.created_at DESC LIMIT 200`).all();
          const { results: slips } = await db.prepare('SELECT id,order_id,provider_id,provider_name,filename,mime_type,size_bytes,status,reject_reason,uploaded_at,reviewed_at,reviewed_by FROM payment_slips ORDER BY uploaded_at DESC').all();
          const latest = {};
          for (const sl of slips || []) if (!latest[sl.order_id]) latest[sl.order_id] = slipMeta(sl);
          const list = (orders || []).map(o => {
            const sl = latest[o.id] || null;
            return {
              ...publicOrder({ ...o, slip_status: sl ? sl.status : '', slip_uploaded_at: sl ? sl.uploadedAt : '', slip_id: sl ? sl.id : '' }),
              userEmail: o.user_email || '', slip: sl,
              slipStatus: sl ? sl.status : (o.status === 'paid' ? 'confirmed' : 'none'),
              confirmedAt: o.confirmed_at || '', rejectionReason: o.rejection_reason || ''
            };
          });
          return json({ orders: list });
        }
        m = path.match(/^\/api\/admin\/slips\/([^/]+)$/);
        if (m && method === 'GET') {
          const slip = await db.prepare('SELECT * FROM payment_slips WHERE id=?').bind(m[1]).first();
          if (!slip) return json({ error: 'Slip not found.' }, 404);
          const { results: chunks } = await db.prepare('SELECT seq,data FROM payment_slip_chunks WHERE slip_id=? ORDER BY seq').bind(m[1]).all();
          const base64 = (chunks || []).map(c => c.data).join('');
          return json({ slip: { ...slipMeta(slip), dataUrl: `data:${slip.mime_type};base64,${base64}` } });
        }
        m = path.match(/^\/api\/admin\/orders\/([^/]+)\/confirm$/);
        if (m && method === 'POST') {
          const order = await db.prepare('SELECT * FROM orders WHERE id=?').bind(m[1]).first();
          if (!order) return json({ error: 'Order not found.' }, 404);
          const ts = now();
          await db.batch([
            db.prepare("UPDATE orders SET status='paid', confirmed_at=?, rejection_reason='' WHERE id=?").bind(ts, m[1]),
            db.prepare("UPDATE payment_slips SET status='confirmed', reviewed_at=?, reviewed_by=?, reject_reason='' WHERE order_id=? AND status='uploaded'").bind(ts, auth.user.email, m[1])
          ]);
          const updated = await db.prepare('SELECT * FROM orders WHERE id=?').bind(m[1]).first();
          return json({ ok: true, order: publicOrder(updated), confirmedAt: ts });
        }
        m = path.match(/^\/api\/admin\/orders\/([^/]+)\/reject$/);
        if (m && method === 'POST') {
          const body = await readJson(request);
          const reason = String(body.reason || '').trim().slice(0, 300) || 'Payment slip rejected by admin.';
          const order = await db.prepare('SELECT * FROM orders WHERE id=?').bind(m[1]).first();
          if (!order) return json({ error: 'Order not found.' }, 404);
          const ts = now();
          await db.batch([
            db.prepare("UPDATE orders SET status='rejected', rejection_reason=? WHERE id=?").bind(reason, m[1]),
            db.prepare("UPDATE payment_slips SET status='rejected', reject_reason=?, reviewed_at=?, reviewed_by=? WHERE order_id=? AND status='uploaded'").bind(reason, ts, auth.user.email, m[1])
          ]);
          const updated = await db.prepare('SELECT * FROM orders WHERE id=?').bind(m[1]).first();
          return json({ ok: true, order: publicOrder(updated), rejectionReason: reason });
        }
        if (method === 'GET' && path === '/api/admin/analytics') {
          const ONLINE_MS = Number(env.ANALYTICS_ONLINE_MS || 60000);
          const { results } = await db.prepare(`SELECT a.*, o.description AS order_description, o.currency AS order_currency, o.amount_kobo AS order_amount_kobo, o.customer_name AS order_customer_name
            FROM analytics_visits a LEFT JOIN orders o ON o.id=a.order_id ORDER BY a.last_seen DESC LIMIT 200`).all();
          const current = Date.now();
          const visits = (results || []).map(r => {
            const lastMs = Date.parse(r.last_seen);
            const online = current - lastMs <= ONLINE_MS;
            const offlineMs = Math.max(0, current - lastMs);
            return {
              id: r.id, visitorId: r.visitor_id, orderId: r.order_id, orderDescription: r.order_description || '',
              name: r.name || r.order_customer_name || `Visitor ${String(r.visitor_id).slice(0, 6)}`,
              linkPath: `/pay/${r.order_id}`, country: r.country || '', userAgent: r.user_agent || '',
              visits: r.visits, firstSeen: r.first_seen, lastSeen: r.last_seen, online,
              offlineSinceMs: online ? 0 : offlineMs, status: online ? 'online' : 'offline'
            };
          });
          return json({ onlineThresholdMs: ONLINE_MS, serverTime: new Date(current).toISOString(), online: visits.filter(v => v.online).length, offline: visits.filter(v => !v.online).length, visits });
        }
        return json({ error: 'Not found.' }, 404);
      }

      // ---------- crypto checkout (public) ----------
      m = path.match(/^\/api\/public\/orders\/([^/]+)\/crypto\/([^/]+)\/checkout$/);
      if (m && method === 'POST') {
        return await cryptoCheckout(db, env, m[1], decodeURIComponent(m[2]), null);
      }
      m = path.match(/^\/api\/public\/orders\/([^/]+)\/crypto-checkout$/);
      if (m && method === 'POST') {
        const body = await readJson(request);
        const providerId = body?.providerId || body?.provider_id || body?.provider || '';
        return await cryptoCheckout(db, env, m[1], providerId, body?.providerName || null);
      }
      m = path.match(/^\/api\/public\/orders\/([^/]+)\/crypto-status$/);
      if (m && method === 'GET') {
        const order = await db.prepare('SELECT id,status FROM orders WHERE id=?').bind(m[1]).first();
        if (!order) return json({ error: 'Order not found.' }, 404);
        return json({ status: order.status });
      }

      // ---------- payment slips (public) ----------
      m = path.match(/^\/api\/public\/orders\/([^/]+)\/payment-slip$/);
      if (m && method === 'GET') {
        const order = await db.prepare('SELECT id,status,confirmed_at,rejection_reason FROM orders WHERE id=?').bind(m[1]).first();
        if (!order) return json({ error: 'Order not found.' }, 404);
        const slip = await db.prepare('SELECT * FROM payment_slips WHERE order_id=? ORDER BY uploaded_at DESC LIMIT 1').bind(m[1]).first();
        return json({ orderStatus: order.status, confirmedAt: order.confirmed_at || '', rejectionReason: order.rejection_reason || '', slip: slip ? slipMeta(slip) : null });
      }
      if (m && method === 'POST') {
        const body = await readJson(request);
        const parsed = z.object({
          providerId: z.string().trim().max(60).optional().default(''),
          providerName: z.string().trim().max(80).optional().default(''),
          filename: z.string().trim().max(200).optional().default('payment-slip'),
          mimeType: z.string().trim().max(80),
          dataBase64: z.string().min(10)
        }).safeParse(body);
        if (!parsed.success) return json({ error: 'Choose a payment slip file (JPG, PNG, WebP or PDF).' }, 400);
        const order = await db.prepare('SELECT * FROM orders WHERE id=?').bind(m[1]).first();
        if (!order) return json({ error: 'Order not found.' }, 404);
        if (order.status === 'paid') return json({ error: 'This order has already been confirmed.' }, 409);
        const mime = parsed.data.mimeType.toLowerCase();
        if (!SLIP_MIMES.includes(mime)) return json({ error: 'Payment slip must be a JPG, PNG, WebP image or PDF.' }, 400);
        let base64 = parsed.data.dataBase64.replace(/^data:[^;]+;base64,/, '').replace(/\s+/g, '');
        if (!/^[A-Za-z0-9+/=]+$/.test(base64)) return json({ error: 'Invalid file data.' }, 400);
        const sizeBytes = Math.floor(base64.length * 3 / 4);
        if (sizeBytes > SLIP_MAX_BYTES) return json({ error: 'Payment slip is too large. Maximum size is 2MB.' }, 400);
        let provider = null;
        if (parsed.data.providerId) provider = await db.prepare('SELECT * FROM crypto_providers WHERE id=?').bind(parsed.data.providerId).first();
        const slipId = uuid();
        const ts = now();
        const stmts = [
          db.prepare('INSERT INTO payment_slips (id,order_id,provider_id,provider_name,filename,mime_type,size_bytes,status,uploaded_at) VALUES (?,?,?,?,?,?,?,?,?)')
            .bind(slipId, order.id, provider ? provider.id : parsed.data.providerId, provider ? provider.name : parsed.data.providerName, parsed.data.filename, mime, sizeBytes, 'uploaded', ts),
          db.prepare("UPDATE orders SET status='slip_uploaded', rejection_reason='' WHERE id=?").bind(order.id)
        ];
        for (let i = 0, seq = 0; i < base64.length; i += CHUNK, seq++) {
          stmts.push(db.prepare('INSERT INTO payment_slip_chunks (slip_id,seq,data) VALUES (?,?,?)').bind(slipId, seq, base64.slice(i, i + CHUNK)));
        }
        await db.batch(stmts);
        return json({ ok: true, slip: { id: slipId, orderId: order.id, providerId: provider ? provider.id : parsed.data.providerId, providerName: provider ? provider.name : parsed.data.providerName, filename: parsed.data.filename, mimeType: mime, sizeBytes, status: 'uploaded', uploadedAt: ts }, orderStatus: 'slip_uploaded', message: 'Slip uploaded — awaiting admin confirmation.' }, 201);
      }

      // ---------- analytics public ----------
      if (method === 'POST' && path === '/api/analytics/visit') {
        const body = await readJson(request);
        const parsed = z.object({ visitorId: z.string().trim().min(6).max(80).regex(/^[A-Za-z0-9_-]+$/), orderId: z.string().trim().min(4).max(40), name: z.string().trim().max(80).optional() }).safeParse(body);
        if (!parsed.success) return json({ error: 'Invalid visit payload.' }, 400);
        const order = await db.prepare('SELECT id, customer_name FROM orders WHERE id=?').bind(parsed.data.orderId).first();
        if (!order) return json({ error: 'Order not found.' }, 404);
        const existing = await db.prepare('SELECT * FROM analytics_visits WHERE visitor_id=? AND order_id=?').bind(parsed.data.visitorId, parsed.data.orderId).first();
        const name = (parsed.data.name || '').trim();
        const ua = String(request.headers.get('user-agent') || '').slice(0, 300);
        const country = String(request.headers.get('cf-ipcountry') || '').slice(0, 8);
        const ts = now();
        if (existing) {
          await db.prepare("UPDATE analytics_visits SET last_seen=?, visits=visits+1, name=CASE WHEN ?!='' THEN ? ELSE name END, user_agent=?, country=CASE WHEN ?!='' THEN ? ELSE country END WHERE id=?")
            .bind(ts, name, name, ua, country, country, existing.id).run();
          return json({ visitId: existing.id, visitorId: parsed.data.visitorId, orderId: parsed.data.orderId, lastSeen: ts });
        }
        const visitId = uuid();
        await db.prepare('INSERT INTO analytics_visits (id,visitor_id,order_id,name,user_agent,country,visits,first_seen,last_seen) VALUES (?,?,?,?,?,?,?,?,?)')
          .bind(visitId, parsed.data.visitorId, parsed.data.orderId, name || order.customer_name || '', ua, country, 1, ts, ts).run();
        return json({ visitId, visitorId: parsed.data.visitorId, orderId: parsed.data.orderId, lastSeen: ts }, 201);
      }
      if (method === 'POST' && path === '/api/analytics/heartbeat') {
        const body = await readJson(request);
        const parsed = z.object({ visitorId: z.string().trim().min(6).max(80).regex(/^[A-Za-z0-9_-]+$/), orderId: z.string().trim().min(4).max(40) }).safeParse(body);
        if (!parsed.success) return json({ error: 'Invalid heartbeat payload.' }, 400);
        const ts = now();
        const info = await db.prepare('UPDATE analytics_visits SET last_seen=? WHERE visitor_id=? AND order_id=?').bind(ts, parsed.data.visitorId, parsed.data.orderId).run();
        if (!info.meta || !info.meta.changes) return json({ error: 'Visit not found.' }, 404);
        return json({ ok: true, lastSeen: ts });
      }

      // ---------- orders ----------
      if (path === '/api/orders' && method === 'GET') {
        if (!auth.user) return json({ error: auth.error || 'Please sign in again.' }, 401);
        const { results } = await db.prepare('SELECT * FROM orders WHERE user_id=? ORDER BY created_at DESC').bind(auth.user.id).all();
        const { results: slips } = await db.prepare('SELECT * FROM payment_slips WHERE order_id IN (SELECT id FROM orders WHERE user_id=?) ORDER BY uploaded_at DESC').bind(auth.user.id).all();
        const latest = {};
        for (const sl of slips || []) if (!latest[sl.order_id]) latest[sl.order_id] = sl;
        return json({ orders: (results || []).map(o => { const sl = latest[o.id]; return publicOrder({ ...o, slip_status: sl ? sl.status : '', slip_uploaded_at: sl ? sl.uploaded_at : '', slip_id: sl ? sl.id : '' }); }) });
      }
      if (path === '/api/orders' && method === 'POST') {
        if (!auth.user) return json({ error: auth.error || 'Please sign in again.' }, 401);
        const body = await readJson(request);
        const currency = String(body.currency || (body.amountNaira !== undefined && body.amount === undefined ? 'NGN' : (env.DEFAULT_CURRENCY || 'NGN'))).trim().toUpperCase();
        if (!/^[A-Z]{3}$/.test(currency)) return json({ error: 'Enter a valid 3-letter currency code.' }, 400);
        const rawAmount = body.amount !== undefined ? body.amount : body.amountNaira;
        const parsed = z.object({
          description: z.string().trim().min(2).max(120),
          amount: z.number().positive().max(10_000_000),
          customerName: z.string().trim().max(80).optional().default('')
        }).safeParse({ description: body.description, amount: Number(rawAmount), customerName: body.customerName });
        if (!parsed.success) return json({ error: 'Enter a description and a valid amount.' }, 400);
        const amount = Math.round(parsed.data.amount * 100);
        const order = { id: nanoid(12), user_id: auth.user.id, description: parsed.data.description, amount_kobo: amount, currency, status: 'pending', created_at: now(), customer_name: parsed.data.customerName || '' };
        await db.prepare('INSERT INTO orders (id,user_id,description,amount_kobo,currency,status,created_at,customer_name) VALUES (?,?,?,?,?,?,?,?)')
          .bind(order.id, order.user_id, order.description, order.amount_kobo, order.currency, order.status, order.created_at, order.customer_name).run();
        return json({ order: publicOrder(order) }, 201);
      }
      m = path.match(/^\/api\/orders\/([^/]+)$/);
      if (m && method === 'GET') {
        const order = await db.prepare('SELECT o.*,u.email FROM orders o JOIN users u ON u.id=o.user_id WHERE o.id=?').bind(m[1]).first();
        if (!order) return json({ error: 'Order not found.' }, 404);
        const slip = await db.prepare('SELECT * FROM payment_slips WHERE order_id=? ORDER BY uploaded_at DESC LIMIT 1').bind(m[1]).first();
        const enriched = { ...order, slip_status: slip ? slip.status : '', slip_uploaded_at: slip ? slip.uploaded_at : '', slip_id: slip ? slip.id : '' };
        return json({ order: publicOrder(enriched), slip: slip ? slipMeta(slip) : null, customerEmail: order.email });
      }

      return json({ error: 'Not found.' }, 404);
    } catch (e) {
      console.error('Unhandled error', e && e.stack || e);
      return json({ error: 'Unexpected server error.' }, 500);
    }
  }
};

function isAdminEmail(email, env) {
  const admin = (env.ADMIN_EMAIL || '').trim().toLowerCase();
  return !!admin && String(email || '').toLowerCase() === admin;
}

async function readJson(request) {
  try { return await request.json(); } catch { return {}; }
}

async function authenticate(request, env, db) {
  const token = (request.headers.get('authorization') || '').replace(/^Bearer /, '');
  if (!token) return { user: null, isAdmin: false, error: 'Please sign in again.' };
  const payload = await verifyToken(token, env.JWT_SECRET);
  if (!payload || !payload.sub) return { user: null, isAdmin: false, error: 'Please sign in again.' };
  const row = await db.prepare('SELECT id,email FROM users WHERE id=?').bind(payload.sub).first();
  if (!row) return { user: null, isAdmin: false, error: 'Unauthorized' };
  return { user: { id: row.id, email: row.email }, isAdmin: isAdminEmail(row.email, env), error: null };
}

async function cryptoCheckout(db, env, orderId, providerId, providerName) {
  const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' } });
  const order = await db.prepare('SELECT * FROM orders WHERE id=?').bind(orderId).first();
  let provider = await db.prepare('SELECT * FROM crypto_providers WHERE id=? AND enabled=1').bind(providerId).first();
  if (!provider) {
    const wanted = String(providerId || '').trim();
    provider = await db.prepare('SELECT * FROM crypto_providers WHERE enabled=1 AND (name=? OR wallet_address=?) ORDER BY created_at DESC LIMIT 1').bind(wanted, wanted).first();
  }
  if (!provider && providerName) {
    provider = await db.prepare('SELECT * FROM crypto_providers WHERE enabled=1 AND name=? ORDER BY created_at DESC LIMIT 1').bind(providerName).first();
  }
  if (!order) return json({ error: 'This payment link is no longer available. It may have expired or the server data was reset.' }, 404);
  if (!provider) return json({ error: 'The selected payment provider is not available. Please refresh the page and choose a provider again.' }, 404);
  if (order.status === 'paid') return json({ error: 'This order has already been paid.' }, 409);
  const ref = nanoid(18);
  const webOrigin = (env.WEB_ORIGIN || 'http://localhost:5173').split(',')[0].trim();
  const replacements = {
    order_id: order.id, amount: (order.amount_kobo / 100).toFixed(2), currency: order.currency, reference: ref,
    wallet_address: provider.wallet_address, network: provider.network,
    return_url: `${webOrigin}/pay/${order.id}?crypto_reference=${ref}`
  };
  let checkoutUrl = provider.checkout_url_template;
  for (const [key, value] of Object.entries(replacements)) checkoutUrl = checkoutUrl.replaceAll(`{${key}}`, encodeURIComponent(value));
  let parsedUrl;
  try { parsedUrl = new URL(checkoutUrl); } catch { return json({ error: 'Invalid configured checkout URL.' }, 400); }
  if (parsedUrl.protocol !== 'https:' || parsedUrl.hostname !== new URL(provider.website_url).hostname)
    return json({ error: 'Checkout URL host must match the configured provider website host.' }, 400);
  await db.prepare('INSERT INTO crypto_checkouts (id,order_id,provider_id,checkout_url,status,created_at) VALUES (?,?,?,?,?,?)')
    .bind(uuid(), order.id, provider.id, checkoutUrl, 'pending', now()).run();
  return json({
    checkoutUrl, provider: provider.name, providerId: provider.id, logoUrl: provider.logo_url || '',
    reference: ref, network: provider.network, receivingWallet: provider.wallet_address,
    verification: 'manual_or_provider_webhook'
  });
}

let adminSeedPromise = null;
async function ensureAdmin(db, env) {
  if (!adminSeedPromise) {
    adminSeedPromise = (async () => {
      const adminEmail = (env.ADMIN_EMAIL || '').trim().toLowerCase();
      const adminPassword = env.ADMIN_PASSWORD || '';
      if (!adminEmail || !adminPassword) return;
      try {
        const existing = await db.prepare('SELECT id,password_hash FROM users WHERE email=?').bind(adminEmail).first();
        if (existing) {
          if (!(await bcrypt.compare(adminPassword, existing.password_hash))) {
            await db.prepare('UPDATE users SET password_hash=? WHERE id=?').bind(await bcrypt.hash(adminPassword, 10), existing.id).run();
          }
          return;
        }
        await db.prepare('INSERT INTO users (id,email,password_hash,created_at) VALUES (?,?,?,?)')
          .bind(uuid(), adminEmail, await bcrypt.hash(adminPassword, 10), now()).run();
        console.log('Seeded admin account', adminEmail);
      } catch (e) {
        adminSeedPromise = null;
        console.error('Admin seed failed', e && e.message);
      }
    })();
  }
  await adminSeedPromise;
}
