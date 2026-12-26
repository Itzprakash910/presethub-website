# Razorpay setup

Razorpay is the only payment gateway. It handles presets, Pro plans, the ₹1 trial, tips, boosts, coupons and refunds.

## Keys and webhook
1. Razorpay Dashboard → Account & Settings → API Keys → generate a key (test or live).
2. Set `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET` on the server. Never put the secret in the frontend.
3. Dashboard → Webhooks → add `https://presethub.site/api/payments/razorpay/webhook`. Set a secret and use it as `RAZORPAY_WEBHOOK_SECRET`. Enable `payment.captured`, `payment.failed`, and `refund.processed`.

## How a payment works
1. The browser asks the server for an order (`/api/payments/razorpay/create-order`, `/subscribe`, `/tip`, `/boost`). The amount is decided on the server, from the database and the plan table.
2. Razorpay Checkout opens with that order. On success the browser sends the payment id and signature to `/api/payments/razorpay/verify`.
3. The server checks the HMAC signature and asks Razorpay for the captured payment. Only then is the order marked paid and fulfilled.
4. The webhook does the same for payments that finish after the browser closed. It is signed, so a forged request is refused.

## Refunds
Refund in the Razorpay dashboard. The `refund.processed` webhook reverses the order (Pro time, preset access, earnings, tip total, boost). Admins can also mark a refund in the admin panel, which reverses the same things.

## Cleanup
Run `node scripts/payments-cleanup.js` once after the update to see old Cashfree, PhonePe, or YOUPI orders. Check their dashboards before using `--expire-legacy`.
