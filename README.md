# Sairam Jewelers: admin console

Staff-only dashboard for the store. There is **no customer sign-in** — the single way in is
an admin email and password.

Node 22.13+ (uses built-in `node:sqlite`) + Express. Database file: `data/sairam.db`.

```bash
npm install
npm start          # or: npm run dev  (auto-restart on changes)
# open http://localhost:3000
```

If the port is busy (`EADDRINUSE`), either stop the old process or start on another port:
`PORT=3100 npm start`.

## Sign-in
Only the accounts listed under `admins` in `config.json` can sign in. Set their passwords
there (8+ characters) before the first start; they are stored in the database as scrypt
hashes and `config.json` is git-ignored.

`config.json` is created from `config.example.json` on first start.

## What's in the dashboard
| View | What it does |
| --- | --- |
| Overview | Pending work, value held, delivery progress, gold rates, 7-day document chart, latest documents |
| Inventory | The hallmarked collection with live prices from `goldRates` |
| Reception | Digital reception book: receipts, invoices, estimates, repairs and orders, from intake to delivery |
| Upload photos | Shared photo library; anything here can be attached to a showcase piece |
| Showcase CMS | Curate the ornaments shown at the counter (publish, feature, retire) |
| Customers | Every customer the store holds a record for, with document count and lifetime value |
| Staff activity | Security log of every admin sign-in attempt, plus the authorised account list |

## Gold rates
Edit `goldRates` in `config.json` (per gram, INR) and restart. Prices in Inventory are
weight × rate + 14% making charges + stone value.

## Migration note (v3)
Customer login was removed. On first start the server drops the `users` and `otp_requests`
tables and deletes any non-admin session or login event. Reception customer records
(`rc_customers`) are store records, not logins, and are untouched.
