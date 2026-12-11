# TapLex

Start with **[sites-live/](sites-live/README.md)** for the application that matches the published Sites version at [taplex.co](https://taplex.co).

The current local baseline is Sites version **102**, source commit `0691f985ae34e2e6e8636ad6b935e631981b5d8a`, verified December 11, 2026. This repository contains the application source and bundled public assets. Hosted customer data, uploaded media, credentials, and third-party services are separate.

## Run locally (PowerShell)

```powershell
cd sites-live
npm.cmd ci
npm.cmd run dev:local -- --port 3000
```

Open http://127.0.0.1:3000. See [local setup and feature parity](docs/LOCAL_SETUP.md) for accounts, local storage, external integrations, and checks.

## Find your work

| Location | Purpose |
| --- | --- |
| [sites-live/](sites-live/README.md) | Current Sites app: TypeScript, Vinext, D1, R2 |
| [docs/LOCAL_SETUP.md](docs/LOCAL_SETUP.md) | Local startup, configuration, checks, limitations |
| [docs/SITES_SYNC.md](docs/SITES_SYNC.md) | Verified source version and safe future sync procedure |
| [docs/PROJECT_MAP.md](docs/PROJECT_MAP.md) | Features, routes, source folders, and operational documentation |
| frontend/ | Preserved older Next.js/Firebase prototype; different from the live Sites app |
| backend/ | Preserved earlier API foundation |
| assets/ | Brand and product source assets |
| work/ | Ignored local scratch/checkouts; includes unfinished NFC work, preserved separately |

Use the Sites app for current product work. The earlier Firebase setup is retained in [docs/FIREBASE_PROFILE_SETUP.md](docs/FIREBASE_PROFILE_SETUP.md) for the prototype only.
