# PayLink — Web + Android starter

A standalone PayLink starter with:
- responsive React web app / installable PWA
- Capacitor Android wrapper
- Express API
- SQLite persistence for users, orders and payments
- Paystack + Flutterwave hosted checkout initialization
- server-side transaction verification and signed webhooks
- WhatsApp share links using `/pay/:orderId`

> This is an integration-ready starter, not a live-money production deployment. You must supply gateway credentials, deploy the API over HTTPS, configure webhook URLs, perform compliance/security review, and complete provider onboarding before accepting real payments. Wallet balance is intentionally not represented as withdrawable or stored-value money in this starter; it shows paid order totals only. A regulated wallet/withdrawals feature requires additional licensing, safeguarding, ledger and KYC controls.

## Requirements
- Node.js 20+
- npm
- Android Studio + Android SDK (for APK build)

## 1. Configure the API

```bash
cd server
cp .env.example .env
npm install
npm run dev
```

Set a long random `JWT_SECRET`. Add your Paystack and Flutterwave **secret** keys only to the server `.env`. Never put secret keys in the web app or Android build.

API defaults to `http://localhost:4000`.

## 2. Run the web app

In another terminal:

```bash
cd web
cp .env.example .env
npm install
npm run dev
```

Open `http://localhost:5173`.

## 3. Test flow
1. Register with an email and password.
2. Create an order.
3. Share the order link with WhatsApp, or open the payment page.
4. Choose Paystack or Flutterwave.
5. The server creates the hosted checkout URL.
6. The provider redirects to the web app. The app asks the API to verify the reference.
7. Only a verified successful transaction with matching amount/currency marks the order paid. Webhooks provide an additional server-side confirmation.

Use provider test credentials first. A payment is not successful just because the browser returns to the app.

## 4. Configure gateway webhooks

Set these HTTPS endpoints in the provider dashboards:

- Paystack: `POST https://YOUR_API_HOST/api/webhooks/paystack`
- Flutterwave: `POST https://YOUR_API_HOST/api/webhooks/flutterwave`

Paystack webhook validation uses HMAC SHA-512 with the Paystack secret key (legacy signature header). Flutterwave uses the configured secret hash in `verif-hash`. Confirm the current provider dashboard requirements before production.

## 5. Android wrapper (Capacitor)

First build the web app:

```bash
cd web
npm run build
```

Then from `web/`:

```bash
npm run android:add
npm run android:sync
npm run android:open
```

In `web/capacitor.config.ts`, set `server.url` only for development if needed. For release, remove the development URL and package the built `dist` assets. Android App Links require a domain you control, a verified `/.well-known/assetlinks.json`, and matching Android intent filters. The app uses ordinary HTTPS order links as the fallback path; configure your real domain before release.

## 6. Production checklist
- HTTPS everywhere; configure a real domain and App Links / assetlinks.json.
- Replace demo SQLite deployment with managed PostgreSQL and migrations/backups.
- Add email verification, password reset, MFA, KYC/AML and role-based admin access as legally required.
- Add idempotency keys and a double-entry ledger before any wallet/withdrawal functionality.
- Add audit logs, monitoring, alerting, secrets manager, backups and incident response.
- Restrict CORS, set rate limits, configure trusted proxy correctly and add bot protection.
- Review provider terms, Nigerian regulatory requirements, privacy policy and data retention.
- Run gateway sandbox test cases, webhook replay tests, penetration testing and independent security review.

## Useful provider docs
- Paystack initialize/verify: https://paystack.com/docs/api/transaction/
- Paystack verification guidance: https://paystack.com/docs/payments/verify-payments/
- Paystack webhooks: https://paystack.com/docs/payments/webhooks/
- Flutterwave checkout: https://developer.flutterwave.com/docs/collections-inflow/flutterwave-standard
- Flutterwave verification: https://developer.flutterwave.com/docs/transaction-verification
- Flutterwave webhooks: https://developer.flutterwave.com/docs/webhooks


## Administrator receiving wallet

Each crypto provider configuration includes a receiving wallet address and blockchain/network (for example Ethereum, TRON, or BNB Smart Chain). Checkout templates can use `{wallet_address}` and `{network}` as well as the order, amount, currency, reference and return URL placeholders.

Only use these placeholders if the payment provider explicitly documents support for them. Some providers route settlement to a merchant wallet configured in their merchant dashboard instead of accepting a destination address per checkout. Verify the address and network carefully; transfers to a wrong address or chain may be irreversible.

PayLink stores the receiving address as provider configuration. It does not custody crypto. A configured address does not itself verify payment: orders remain pending until a trusted provider API/webhook or on-chain verification adapter confirms the exact amount, asset, network and destination.
