import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { nanoid } from 'nanoid';
import db, { id, now } from './db.js';
import { initializeCheckout, verifyPayment, handlePaystackWebhook, handleFlutterwaveWebhook } from './payments.js';

const app = express();
app.use(helmet());
app.use(cors({ origin: (process.env.WEB_ORIGIN || 'http://localhost:5173').split(','), credentials: false }));
app.use(rateLimit({ windowMs: 60_000, limit: 120 }));
app.use('/api/webhooks/paystack', express.raw({ type: 'application/json' }));
app.use(express.json({ limit: '200kb' }));

const authLimit = rateLimit({ windowMs: 15 * 60_000, limit: 12 });
const tokenFor = user => jwt.sign({ sub: user.id, email: user.email }, process.env.JWT_SECRET, { expiresIn: '12h' });
function auth(req, res, next) {
  const token = (req.headers.authorization || '').replace(/^Bearer /, '');
  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET);
    req.user = db.prepare('SELECT id,email FROM users WHERE id=?').get(payload.sub);
    if (!req.user) return res.status(401).json({ error: 'Unauthorized' });
    next();
  } catch { return res.status(401).json({ error: 'Please sign in again.' }); }
}
const money = amount => Number(amount);
const publicOrder = o => ({ id:o.id, description:o.description, amountKobo:o.amount_kobo, amount:Number((o.amount_kobo/100).toFixed(2)), currency:o.currency, status:o.status, createdAt:o.created_at, customerName:o.customer_name || '' });

app.get('/', (_,res) => res.json({ ok:true, service:'PAYCOM API', health:'/api/health' }));
app.get('/api/health', (_,res) => res.json({ ok:true, service:'PAYCOM API' }));

const DEFAULT_CURRENCIES = ['NGN','USD','GHS','KES','ZAR','EUR','GBP','CAD','AUD','JPY','XOF','EGP','INR','AED','TRY','CNY'];
const currencies = () => [...new Set([...DEFAULT_CURRENCIES, ...(process.env.EXTRA_CURRENCIES||'').split(',').map(c=>c.trim().toUpperCase()).filter(c=>/^[A-Z]{3}$/.test(c))])];
app.get('/api/currencies', (_,res) => res.json({ currencies: currencies() }));

app.post('/api/auth/register', authLimit, async (req,res) => {
  const parsed = z.object({ email:z.string().email().max(180), password:z.string().min(10).max(100) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error:'Enter a valid email and a password of at least 10 characters.' });
  const email = parsed.data.email.toLowerCase();
  if (db.prepare('SELECT id FROM users WHERE email=?').get(email)) return res.status(409).json({ error:'An account with this email already exists.' });
  const user = { id:id(), email };
  db.prepare('INSERT INTO users (id,email,password_hash,created_at) VALUES (?,?,?,?)')
    .run(user.id,email,await bcrypt.hash(parsed.data.password,12),now());
  res.status(201).json({ token:tokenFor(user), user });
});

app.post('/api/auth/login', authLimit, async (req,res) => {
  const parsed = z.object({ email:z.string().email(), password:z.string().min(1) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error:'Enter your email and password.' });
  const user = db.prepare('SELECT * FROM users WHERE email=?').get(parsed.data.email.toLowerCase());
  if (!user || !(await bcrypt.compare(parsed.data.password,user.password_hash))) return res.status(401).json({ error:'Incorrect email or password.' });
  res.json({ token:tokenFor(user), user:{id:user.id,email:user.email} });
});

app.get('/api/me', auth, (req,res) => res.json({ user:req.user }));

const passwordSchema = z.string().min(10).max(100);
app.post('/api/auth/change-password', auth, async (req,res) => {
  const parsed = z.object({ currentPassword:z.string().min(1).max(100), newPassword:passwordSchema }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error:'New password must be between 10 and 100 characters.' });
  const row = db.prepare('SELECT * FROM users WHERE id=?').get(req.user.id);
  if (!row || !(await bcrypt.compare(parsed.data.currentPassword, row.password_hash))) return res.status(401).json({ error:'Current password is incorrect.' });
  db.prepare('UPDATE users SET password_hash=? WHERE id=?').run(await bcrypt.hash(parsed.data.newPassword, 12), req.user.id);
  res.json({ ok:true, message:'Password updated.' });
});

const resetLimit = rateLimit({ windowMs: 15 * 60_000, limit: 20 });
app.post('/api/auth/reset-password', resetLimit, async (req,res) => {
  const parsed = z.object({ email:z.string().email().max(180), newPassword:passwordSchema }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error:'Enter your registered email and a new password of at least 10 characters.' });
  const email = parsed.data.email.toLowerCase();
  const user = db.prepare('SELECT id FROM users WHERE email=?').get(email);
  if (!user) return res.status(404).json({ error:'No account exists for that email address.' });
  db.prepare('UPDATE users SET password_hash=? WHERE id=?').run(await bcrypt.hash(parsed.data.newPassword, 12), user.id);
  res.json({ ok:true, message:'Password changed. You can sign in with your new password.' });
});

// Idempotently ensure the configured admin account exists on startup.
async function ensureAdmin(){
  const adminEmail = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
  const adminPassword = process.env.ADMIN_PASSWORD || '';
  if (!adminEmail || !adminPassword) return;
  try {
    const existing = db.prepare('SELECT id FROM users WHERE email=?').get(adminEmail);
    if (existing) {
      if (!(await bcrypt.compare(adminPassword, db.prepare('SELECT password_hash FROM users WHERE id=?').get(existing.id).password_hash))) {
        db.prepare('UPDATE users SET password_hash=? WHERE id=?').run(await bcrypt.hash(adminPassword, 12), existing.id);
      }
      return;
    }
    db.prepare('INSERT INTO users (id,email,password_hash,created_at) VALUES (?,?,?,?)')
      .run(id(), adminEmail, await bcrypt.hash(adminPassword, 12), now());
    console.log('Seeded admin account', adminEmail);
  } catch(e) { console.error('Admin seed failed', e.message); }
}
ensureAdmin();

const adminOnly = (req,res,next) => {
  const adminEmail = (process.env.ADMIN_EMAIL || '').toLowerCase();
  if (!adminEmail || req.user?.email?.toLowerCase() !== adminEmail) return res.status(403).json({ error:'Administrator access is not configured for this account.' });
  next();
};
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
const logoField = z.string().trim().max(LOGO_MAX).optional();
app.get('/api/crypto-providers', (req,res) => {
  const providers = db.prepare('SELECT id,name,website_url,network,wallet_address,logo_url,enabled,display_mode FROM crypto_providers WHERE enabled=1 ORDER BY name').all();
  res.json({ providers });
});
app.get('/api/admin/crypto-providers', auth, adminOnly, (req,res) => {
  res.json({ providers:db.prepare('SELECT * FROM crypto_providers ORDER BY created_at DESC').all() });
});
app.post('/api/admin/crypto-providers', auth, adminOnly, (req,res) => {
  const parsed = z.object({
    name:z.string().trim().min(2).max(60),
    websiteUrl:z.string().url(),
    checkoutUrlTemplate:z.string().url(),
    walletAddress:z.string().trim().min(10).max(180),
    network:z.string().trim().min(2).max(60),
    displayMode:z.enum(['auto','embedded','browser']).default('auto'),
    enabled:z.boolean().default(true),
    logoUrl:logoField
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({error:'Enter a valid provider name and HTTPS website/checkout URL.'});
  if (!safeHttps(parsed.data.websiteUrl) || !safeHttps(parsed.data.checkoutUrlTemplate)) return res.status(400).json({error:'Only HTTPS provider URLs are allowed.'});
  if (!safeLogo(parsed.data.logoUrl)) return res.status(400).json({error:'Logo must be a PNG/JPG/WebP/GIF image under 45KB, or an HTTPS URL.'});
  const idValue=nanoid(12);
  db.prepare('INSERT INTO crypto_providers (id,name,website_url,checkout_url_template,wallet_address,network,enabled,display_mode,logo_url,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
    .run(idValue,parsed.data.name,parsed.data.websiteUrl,parsed.data.checkoutUrlTemplate,parsed.data.walletAddress,parsed.data.network,parsed.data.enabled?1:0,parsed.data.displayMode,parsed.data.logoUrl||'',now());
  res.status(201).json({provider:db.prepare('SELECT * FROM crypto_providers WHERE id=?').get(idValue)});
});
app.patch('/api/admin/crypto-providers/:id', auth, adminOnly, (req,res) => {
  const current=db.prepare('SELECT * FROM crypto_providers WHERE id=?').get(req.params.id);
  if(!current)return res.status(404).json({error:'Provider not found.'});
  const parsed=z.object({name:z.string().trim().min(2).max(60).optional(),websiteUrl:z.string().url().optional(),checkoutUrlTemplate:z.string().url().optional(),walletAddress:z.string().trim().min(10).max(180).optional(),network:z.string().trim().min(2).max(60).optional(),enabled:z.boolean().optional(),displayMode:z.enum(['auto','embedded','browser']).optional(),logoUrl:logoField}).safeParse(req.body);
  if(!parsed.success)return res.status(400).json({error:'Invalid provider settings.'});
  const v=parsed.data, website=v.websiteUrl||current.website_url, template=v.checkoutUrlTemplate||current.checkout_url_template;
  if(!safeHttps(website)||!safeHttps(template))return res.status(400).json({error:'Only HTTPS URLs are allowed.'});
  if(v.logoUrl!==undefined && !safeLogo(v.logoUrl))return res.status(400).json({error:'Logo must be a PNG/JPG/WebP/GIF image under 45KB, or an HTTPS URL.'});
  const logo = v.logoUrl===undefined ? (current.logo_url||'') : v.logoUrl;
  db.prepare('UPDATE crypto_providers SET name=?,website_url=?,checkout_url_template=?,wallet_address=?,network=?,enabled=?,display_mode=?,logo_url=? WHERE id=?')
    .run(v.name||current.name,website,template,v.walletAddress||current.wallet_address,v.network||current.network,v.enabled===undefined?current.enabled:(v.enabled?1:0),v.displayMode||current.display_mode,logo,req.params.id);
  res.json({provider:db.prepare('SELECT * FROM crypto_providers WHERE id=?').get(req.params.id)});
});
app.delete('/api/admin/crypto-providers/:id', auth, adminOnly, (req,res) => {
  db.transaction(() => {
    db.prepare('DELETE FROM crypto_checkouts WHERE provider_id=?').run(req.params.id);
    db.prepare('DELETE FROM crypto_providers WHERE id=?').run(req.params.id);
  })();
  res.sendStatus(204);
});
app.post('/api/public/orders/:id/crypto/:providerId/checkout', async (req,res) => {
  const order=db.prepare('SELECT * FROM orders WHERE id=?').get(req.params.id);
  let provider=db.prepare('SELECT * FROM crypto_providers WHERE id=? AND enabled=1').get(req.params.providerId);
  // Tolerate stale provider ids cached in a visitor's browser: fall back to matching by name or wallet.
  if (!provider) {
    const wanted = String(req.params.providerId || '').trim();
    provider = db.prepare('SELECT * FROM crypto_providers WHERE enabled=1 AND (name=? OR wallet_address=?) ORDER BY created_at DESC LIMIT 1').get(wanted, wanted);
  }
  if(!order) return res.status(404).json({error:'This payment link is no longer available. It may have expired or the server data was reset.'});
  if(!provider) return res.status(404).json({error:'The selected payment provider is not available. Please refresh the page and choose a provider again.'});
  if(order.status==='paid')return res.status(409).json({error:'This order has already been paid.'});
  const ref=nanoid(18);
  const replacements={order_id:order.id,amount:(order.amount_kobo/100).toFixed(2),currency:order.currency,reference:ref,wallet_address:provider.wallet_address,network:provider.network,return_url:`${process.env.WEB_ORIGIN||'http://localhost:5173'}/pay/${order.id}?crypto_reference=${ref}`};
  let checkoutUrl=provider.checkout_url_template;
  for(const [key,value] of Object.entries(replacements)) checkoutUrl=checkoutUrl.replaceAll(`{${key}}`,encodeURIComponent(value));
  let parsedUrl;
  try { parsedUrl=new URL(checkoutUrl); } catch { return res.status(400).json({error:'Invalid configured checkout URL.'}); }
  if(parsedUrl.protocol!=='https:' || parsedUrl.hostname!==new URL(provider.website_url).hostname)
    return res.status(400).json({error:'Checkout URL host must match the configured provider website host.'});
  db.prepare('INSERT INTO crypto_checkouts (id,order_id,provider_id,checkout_url,status,created_at) VALUES (?,?,?,?,?,?)')
    .run(id(),order.id,provider.id,checkoutUrl,'pending',now());
  res.json({checkoutUrl,provider:provider.name,reference:ref,network:provider.network,receivingWallet:provider.wallet_address,verification:'manual_or_provider_webhook'});
});
app.post('/api/public/orders/:id/crypto-checkout', async (req,res) => {
  const providerId = req.body?.providerId || req.body?.provider_id || req.body?.provider || '';
  const order = db.prepare('SELECT * FROM orders WHERE id=?').get(req.params.id);
  let provider = db.prepare('SELECT * FROM crypto_providers WHERE id=? AND enabled=1').get(providerId);
  if (!provider && req.body?.providerName) provider = db.prepare('SELECT * FROM crypto_providers WHERE enabled=1 AND name=? ORDER BY created_at DESC LIMIT 1').get(req.body.providerName);
  if(!order) return res.status(404).json({error:'This payment link is no longer available. It may have expired or the server data was reset.'});
  if(!provider) return res.status(404).json({error:'The selected payment provider is not available. Please refresh the page and choose a provider again.'});
  if(order.status==='paid') return res.status(409).json({error:'This order has already been paid.'});
  const ref=nanoid(18);
  const replacements={order_id:order.id,amount:(order.amount_kobo/100).toFixed(2),currency:order.currency,reference:ref,wallet_address:provider.wallet_address,network:provider.network,return_url:`${(process.env.WEB_ORIGIN||'http://localhost:5173').split(',')[0]}/pay/${order.id}?crypto_reference=${ref}`};
  let checkoutUrl=provider.checkout_url_template;
  for(const [key,value] of Object.entries(replacements)) checkoutUrl=checkoutUrl.replaceAll(`{${key}}`,encodeURIComponent(value));
  let parsedUrl;
  try { parsedUrl=new URL(checkoutUrl); } catch { return res.status(400).json({error:'Invalid configured checkout URL.'}); }
  if(parsedUrl.protocol!=='https:' || parsedUrl.hostname!==new URL(provider.website_url).hostname)
    return res.status(400).json({error:'Checkout URL host must match the configured provider website host.'});
  db.prepare('INSERT INTO crypto_checkouts (id,order_id,provider_id,checkout_url,status,created_at) VALUES (?,?,?,?,?,?)')
    .run(id(),order.id,provider.id,checkoutUrl,'pending',now());
  res.json({checkoutUrl,provider:provider.name,providerId:provider.id,logoUrl:provider.logo_url||'',reference:ref,network:provider.network,receivingWallet:provider.wallet_address,verification:'manual_or_provider_webhook'});
});
app.get('/api/public/orders/:id/crypto-status', (req,res) => {
  const order=db.prepare('SELECT id,status FROM orders WHERE id=?').get(req.params.id);
  if(!order)return res.status(404).json({error:'Order not found.'});
  res.json({status:order.status});
});


// ---------- Visitor analytics engine ----------
const ONLINE_MS = Number(process.env.ANALYTICS_ONLINE_MS || 60000);
const visitorIdSchema = z.string().trim().min(6).max(80).regex(/^[A-Za-z0-9_-]+$/);
app.post('/api/analytics/visit', (req,res) => {
  const parsed = z.object({ visitorId:visitorIdSchema, orderId:z.string().trim().min(4).max(40), name:z.string().trim().max(80).optional() }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error:'Invalid visit payload.' });
  const order = db.prepare('SELECT id, customer_name FROM orders WHERE id=?').get(parsed.data.orderId);
  if (!order) return res.status(404).json({ error:'Order not found.' });
  const existing = db.prepare('SELECT * FROM analytics_visits WHERE visitor_id=? AND order_id=?').get(parsed.data.visitorId, parsed.data.orderId);
  const name = (parsed.data.name || '').trim();
  const ua = String(req.headers['user-agent'] || '').slice(0, 300);
  const country = String(req.headers['cf-ipcountry'] || req.headers['x-vercel-ip-country'] || req.headers['x-country'] || '').slice(0, 8);
  const ts = now();
  if (existing) {
    db.prepare('UPDATE analytics_visits SET last_seen=?, visits=visits+1, name=CASE WHEN ?!=\'\' THEN ? ELSE name END, user_agent=?, country=CASE WHEN ?!=\'\' THEN ? ELSE country END WHERE id=?')
      .run(ts, name, name, ua, country, country, existing.id);
    return res.status(200).json({ visitId: existing.id, visitorId: parsed.data.visitorId, orderId: parsed.data.orderId, lastSeen: ts });
  }
  const visitId = id();
  db.prepare('INSERT INTO analytics_visits (id,visitor_id,order_id,name,user_agent,country,visits,first_seen,last_seen) VALUES (?,?,?,?,?,?,?,?,?)')
    .run(visitId, parsed.data.visitorId, parsed.data.orderId, name || order.customer_name || '', ua, country, 1, ts, ts);
  res.status(201).json({ visitId, visitorId: parsed.data.visitorId, orderId: parsed.data.orderId, lastSeen: ts });
});
app.post('/api/analytics/heartbeat', (req,res) => {
  const parsed = z.object({ visitorId:visitorIdSchema, orderId:z.string().trim().min(4).max(40) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error:'Invalid heartbeat payload.' });
  const ts = now();
  const info = db.prepare('UPDATE analytics_visits SET last_seen=? WHERE visitor_id=? AND order_id=?').run(ts, parsed.data.visitorId, parsed.data.orderId);
  if (!info.changes) return res.status(404).json({ error:'Visit not found.' });
  res.json({ ok:true, lastSeen:ts });
});
app.get('/api/admin/analytics', auth, adminOnly, (req,res) => {
  const rows = db.prepare(`SELECT a.*, o.description AS order_description, o.currency AS order_currency, o.amount_kobo AS order_amount_kobo, o.customer_name AS order_customer_name
    FROM analytics_visits a LEFT JOIN orders o ON o.id=a.order_id ORDER BY a.last_seen DESC LIMIT 200`).all();
  const current = Date.now();
  const visits = rows.map(r => {
    const lastMs = Date.parse(r.last_seen);
    const online = current - lastMs <= ONLINE_MS;
    const offlineMs = Math.max(0, current - lastMs);
    return {
      id:r.id, visitorId:r.visitor_id, orderId:r.order_id, orderDescription:r.order_description || '',
      name: r.name || r.order_customer_name || `Visitor ${String(r.visitor_id).slice(0,6)}`,
      linkPath:`/pay/${r.order_id}`, country:r.country || '', userAgent:r.user_agent || '',
      visits:r.visits, firstSeen:r.first_seen, lastSeen:r.last_seen, online,
      offlineSinceMs: online ? 0 : offlineMs, status: online ? 'online' : 'offline'
    };
  });
  res.json({ onlineThresholdMs: ONLINE_MS, serverTime: new Date(current).toISOString(), online: visits.filter(v=>v.online).length, offline: visits.filter(v=>!v.online).length, visits });
});


app.get('/api/orders', auth, (req,res) => {
  const orders = db.prepare('SELECT * FROM orders WHERE user_id=? ORDER BY created_at DESC').all(req.user.id);
  res.json({ orders:orders.map(publicOrder) });
});

app.post('/api/orders', auth, (req,res) => {
  const body = req.body || {};
  const currency = String(body.currency || (body.amountNaira !== undefined && body.amount === undefined ? 'NGN' : (process.env.DEFAULT_CURRENCY || 'NGN'))).trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) return res.status(400).json({ error:'Enter a valid 3-letter currency code.' });
  const rawAmount = body.amount !== undefined ? body.amount : body.amountNaira;
  const parsed = z.object({
    description:z.string().trim().min(2).max(120),
    amount:z.number().positive().max(10_000_000),
    customerName:z.string().trim().max(80).optional().default('')
  }).safeParse({ description:body.description, amount: Number(rawAmount), customerName: body.customerName });
  if (!parsed.success) return res.status(400).json({ error:'Enter a description and a valid amount.' });
  const amount = Math.round(parsed.data.amount * 100);
  const order = { id:nanoid(12), user_id:req.user.id, description:parsed.data.description, amount_kobo:amount, currency, status:'pending', created_at:now(), customer_name:parsed.data.customerName || '' };
  db.prepare('INSERT INTO orders (id,user_id,description,amount_kobo,currency,status,created_at,customer_name) VALUES (?,?,?,?,?,?,?,?)')
    .run(order.id,order.user_id,order.description,order.amount_kobo,order.currency,order.status,order.created_at,order.customer_name);
  res.status(201).json({ order:publicOrder(order) });
});

app.get('/api/orders/:id', (req,res) => {
  const order = db.prepare('SELECT o.*,u.email FROM orders o JOIN users u ON u.id=o.user_id WHERE o.id=?').get(req.params.id);
  if (!order) return res.status(404).json({ error:'Order not found.' });
  res.json({ order:publicOrder(order), customerEmail:order.email });
});


app.post('/api/public/orders/:id/checkout', async (req,res) => {
  const parsed = z.object({
    provider:z.enum(['paystack','flutterwave']),
    email:z.string().email().max(180)
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error:'Enter a valid email and choose a payment provider.' });
  const order = db.prepare('SELECT o.*,u.email AS merchant_email FROM orders o JOIN users u ON u.id=o.user_id WHERE o.id=?').get(req.params.id);
  if (!order) return res.status(404).json({ error:'Order not found.' });
  if (order.status === 'paid') return res.status(409).json({ error:'This order has already been paid.' });
  try {
    const result = await initializeCheckout(order,{ email:parsed.data.email },parsed.data.provider);
    res.json({ ...result, provider:parsed.data.provider });
  } catch(e) { res.status(502).json({ error:e.message || 'Could not start checkout.' }); }
});

app.post('/api/payments/verify-public', async (req,res) => {
  const parsed = z.object({ reference:z.string().min(4), provider:z.enum(['paystack','flutterwave']) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error:'Invalid payment reference.' });
  try {
    const result = await verifyPayment(parsed.data.reference,parsed.data.provider);
    res.json(result);
  } catch(e) { res.status(502).json({ error:e.message || 'Verification failed.' }); }
});

app.post('/api/orders/:id/checkout', auth, async (req,res) => {
  const provider = req.body?.provider;
  if (!['paystack','flutterwave'].includes(provider)) return res.status(400).json({ error:'Choose Paystack or Flutterwave.' });
  const order = db.prepare('SELECT * FROM orders WHERE id=? AND user_id=?').get(req.params.id,req.user.id);
  if (!order) return res.status(404).json({ error:'Order not found.' });
  if (order.status === 'paid') return res.status(409).json({ error:'This order has already been paid.' });
  try {
    const result = await initializeCheckout(order,req.user,provider);
    res.json({ ...result, provider });
  } catch(e) { res.status(502).json({ error:e.message || 'Could not start checkout.' }); }
});

app.post('/api/payments/verify', auth, async (req,res) => {
  const parsed = z.object({ reference:z.string().min(4), provider:z.enum(['paystack','flutterwave']) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error:'Invalid payment reference.' });
  const p = db.prepare('SELECT p.*,o.user_id FROM payments p JOIN orders o ON o.id=p.order_id WHERE p.reference=? AND p.provider=?')
    .get(parsed.data.reference,parsed.data.provider);
  if (!p || p.user_id !== req.user.id) return res.status(404).json({ error:'Payment not found.' });
  try {
    const result = await verifyPayment(parsed.data.reference,parsed.data.provider);
    res.json(result);
  } catch(e) { res.status(502).json({ error:e.message || 'Verification failed.' }); }
});

app.post('/api/webhooks/paystack', (req,res) => {
  const ok = handlePaystackWebhook(req.body,req.headers['paystack-signature'] || req.headers['x-paystack-signature']);
  res.sendStatus(ok ? 200 : 401);
});

app.post('/api/webhooks/flutterwave', async (req,res) => {
  const result = handleFlutterwaveWebhook(req.body,req.headers['verif-hash']);
  if (result === false) return res.sendStatus(401);
  if (result?.reference) {
    try { await verifyPayment(result.reference,'flutterwave'); } catch { return res.sendStatus(500); }
  }
  res.sendStatus(200);
});

app.use((err,req,res,next) => {
  console.error(err);
  res.status(500).json({ error:'Unexpected server error.' });
});
const port = Number(process.env.PORT || 4000);
app.listen(port, () => console.log(`PayLink API listening on ${port}`));
