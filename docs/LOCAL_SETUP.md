# Local TapLex setup

## Start

Run from the repository root using PowerShell. Install Node 22.13 or newer (Node 24 LTS supports the SQLite test runner used here).

```powershell
cd sites-live
npm.cmd ci
npm.cmd run dev:local -- --port 3000
```

Visit http://127.0.0.1:3000. The launcher binds to loopback by default. Use the same hostname throughout a session because cookies and origin checks depend on it. Stop with Ctrl+C.

The Cloudflare Vite plugin emulates D1 and R2 locally, with runtime state under `.wrangler/taplex-local-v102/`. This isolates the current baseline from incompatible older local state in `.wrangler/state/`, which is preserved. The application initializes its schema when data-backed features are used. Keep this state private and out of Git. A fresh local database starts without production customers, orders, uploaded media, or NFC assignments.

## Accounts and configuration

Use `/signup` to create a local email/password account, then `/dashboard/profile` to edit its profile. Keep test passwords distinct from production passwords. Owner access is enforced on the server; it requires `ADMIN_EMAIL` to match the email of a local account.

For optional server configuration, create an ignored `sites-live/.dev.vars` file using `.dev.vars.example` as the key reference, then restart Vite. Fill only the settings required for your local test. Never commit real values. The secure provider's existing `.env.example` is an additional reference for its configuration.

## What matches the published version

| Area | Local behavior |
| --- | --- |
| UI, routes, code, bundled product photos | Same version-102 source, with portable development scripts |
| Email/password profiles, contacts, store records | Local D1 data; create local test accounts and records |
| Uploads | Local R2; production uploads are not included |
| Admin and owner pages | Same server authorization; configure your local owner email |
| NFC resolver, events, secure NFC | Same implementation; existing production tag records are absent locally |
| Stripe checkout, payouts, webhooks | Requires Stripe test credentials and separately configured local webhook forwarding |
| Google/Apple/ChatGPT sign-in | Requires provider configuration or Sites dispatch; not an offline local identity service |
| Booking email, password reset, magic links | External email service requires credentials and network access |
| Firebase push, music/video embeds, external links | Depend on the respective external services |

Source parity is not a copy of production state or a completely disconnected replacement for third-party services. NFC chips programmed with `https://taplex.co` still open the live site. Do not reprogram customer tags to localhost. Production data exports and media backups require a separate private backup workflow; do not put customer data into GitHub.

## Check the code

```powershell
npm.cmd run typecheck
npm.cmd run types:worker:check
npm.cmd run lint:local
npm.cmd run build:local
npm.cmd run test:local
```

The build validates the Worker export and Site identity. Tests include migration/database flows, rendered public routes, authorization, runtime isolation, booking email, and secure NFC fixtures. If Worker types drift, run `npm.cmd run types:worker`, then repeat the check. Install dependencies only when missing or when the lockfile changes.

## Manual verification

1. Open `/`, `/launch`, `/order`, and `/nfc-demo`; check product images and navigation at mobile width.
2. Create a local account at `/signup`; sign out, sign in, and open `/dashboard/profile`.
3. Edit the local profile and open its `/p/<handle>` URL in a signed-out window.
4. Confirm signed-out `/admin` and customer dashboards redirect to login, and a non-owner account cannot use admin APIs.
5. With local owner access configured, create test records and verify they persist after restarting the server.

Build and automated checks do not substitute for live payment/provider or real-chip verification.
