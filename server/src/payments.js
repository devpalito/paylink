import crypto from 'node:crypto';
import { nanoid } from 'nanoid';
import db, { id, now } from './db.js';

const apiBase = () => (process.env.API_PUBLIC_URL || 'http://localhost:4000').replace(/\/$/, '');
const webOrigin = () => (process.env.WEB_ORIGIN || 'http://localhost:5173').replace(/\/$/, '');

export async function initializeCheckout(order, user, provider) {
  const reference = `pl_${nanoid(22)}`;
  const callback = `${webOrigin()}/payment/return`;
  let checkoutUrl, providerId = null;

  if (provider === 'paystack') {
    if (!process.env.PAYSTACK_SECRET_KEY) throw new Error('Paystack is not configured on the server.');
    const response = await fetch('https://api.paystack.co/transaction/initialize', {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.PAYSTACK_SECRET_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: user.email, amount: order.amount_kobo, currency: order.currency,
        reference, callback_url: callback,
        metadata: { order_id: order.id, paylink_reference: reference }
      })
    });
    const data = await response.json();
    if (!response.ok || !data.status) throw new Error(data.message || 'Paystack initialization failed.');
    checkoutUrl = data.data.authorization_url;
  } else if (provider === 'flutterwave') {
    if (!process.env.FLUTTERWAVE_SECRET_KEY) throw new Error('Flutterwave is not configured on the server.');
    const response = await fetch('https://api.flutterwave.com/v3/payments', {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.FLUTTERWAVE_SECRET_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        tx_ref: reference, amount: (order.amount_kobo / 100).toFixed(2), currency: order.currency,
        redirect_url: callback,
        customer: { email: user.email },
        customizations: { title: 'PayLink', description: order.description },
        meta: { order_id: order.id }
      })
    });
    const data = await response.json();
    if (!response.ok || data.status !== 'success') throw new Error(data.message || 'Flutterwave initialization failed.');
    checkoutUrl = data.data.link;
  } else {
    throw new Error('Unsupported payment provider.');
  }

  db.prepare(`INSERT INTO payments (id,order_id,provider,reference,provider_id,amount_kobo,currency,status,created_at)
              VALUES (?,?,?,?,?,?,?,?,?)`)
    .run(id(), order.id, provider, reference, providerId, order.amount_kobo, order.currency, 'pending', now());
  return { checkoutUrl, reference };
}

export async function verifyPayment(reference, provider) {
  const payment = db.prepare('SELECT * FROM payments WHERE reference = ? AND provider = ?').get(reference, provider);
  if (!payment) throw new Error('Payment reference not found.');

  let verified = false;
  if (provider === 'paystack') {
    const response = await fetch(`https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`, {
      headers: { Authorization: `Bearer ${process.env.PAYSTACK_SECRET_KEY}` }
    });
    const data = await response.json();
    verified = response.ok && data.status === true &&
      data.data.status === 'success' &&
      data.data.reference === reference &&
      Number(data.data.amount) === payment.amount_kobo &&
      data.data.currency === payment.currency;
  } else {
    // Flutterwave's redirect may provide transaction_id; reference lookup is not enough.
    // Verify by querying transactions with tx_ref and then verify the returned transaction ID.
    const listResponse = await fetch(`https://api.flutterwave.com/v3/transactions?tx_ref=${encodeURIComponent(reference)}`, {
      headers: { Authorization: `Bearer ${process.env.FLUTTERWAVE_SECRET_KEY}` }
    });
    const list = await listResponse.json();
    const tx = list?.data?.find(x => x.tx_ref === reference);
    if (tx?.id) {
      const response = await fetch(`https://api.flutterwave.com/v3/transactions/${tx.id}/verify`, {
        headers: { Authorization: `Bearer ${process.env.FLUTTERWAVE_SECRET_KEY}` }
      });
      const data = await response.json();
      verified = response.ok && data.status === 'success' &&
        data.data.status === 'successful' && data.data.tx_ref === reference &&
        Math.round(Number(data.data.amount) * 100) >= payment.amount_kobo &&
        data.data.currency === payment.currency;
    }
  }

  if (verified) markPaid(payment);
  return { verified, orderId: payment.order_id };
}

function markPaid(payment) {
  const update = db.transaction(() => {
    db.prepare("UPDATE payments SET status='success', verified_at=? WHERE reference=? AND status!='success'")
      .run(now(), payment.reference);
    db.prepare("UPDATE orders SET status='paid' WHERE id=?").run(payment.order_id);
  });
  update();
}

export function handlePaystackWebhook(rawBody, signature) {
  if (!process.env.PAYSTACK_SECRET_KEY) return false;
  const expected = crypto.createHmac('sha512', process.env.PAYSTACK_SECRET_KEY).update(rawBody).digest('hex');
  const a = Buffer.from(expected);
  const b = Buffer.from(signature || '');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false;
  const event = JSON.parse(rawBody.toString('utf8'));
  if (event.event === 'charge.success') {
    const reference = event.data?.reference;
    const payment = db.prepare("SELECT * FROM payments WHERE reference=? AND provider='paystack'").get(reference);
    if (payment && Number(event.data.amount) === payment.amount_kobo && event.data.currency === payment.currency) markPaid(payment);
  }
  return true;
}

export function handleFlutterwaveWebhook(body, signature) {
  if (!process.env.FLUTTERWAVE_SECRET_HASH || !signature ||
      signature !== process.env.FLUTTERWAVE_SECRET_HASH) return false;
  // A webhook is only a notification. Re-verify against Flutterwave before fulfilling.
  const reference = body?.data?.tx_ref;
  if (body?.event === 'charge.completed' && reference) {
    const payment = db.prepare("SELECT * FROM payments WHERE reference=? AND provider='flutterwave'").get(reference);
    if (payment) {
      // Queue-free verification here is safe for small deployments; production should enqueue.
      return { reference, payment };
    }
  }
  return true;
}
