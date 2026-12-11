# TapLex Sites application

This folder contains the source of TapLex Sites version 102, plus portable local commands. Start here for current TapLex work.

```powershell
npm.cmd ci
npm.cmd run dev:local -- --port 3000
```

Open http://127.0.0.1:3000. Requires Node 22.13 or newer; Node 24 LTS is recommended for the SQLite-based tests. The Vite Cloudflare integration supplies isolated local D1 and R2 bindings. Local accounts and uploads do not change production.

- [Complete local setup](../docs/LOCAL_SETUP.md)
- [Feature and folder map](../docs/PROJECT_MAP.md)
- [Sites source provenance](../docs/SITES_SYNC.md)
- [Secure NFC provider setup](docs/TapLex_Secure_Provider_Setup.md)
- [Secure NFC completion report](docs/TapLex_Secure_Completion_Report.md)
- [Secure inventory registration](docs/Secure424_Inventory_Registration.md)

## Verify

```powershell
npm.cmd run typecheck
npm.cmd run types:worker:check
npm.cmd run lint:local
npm.cmd run build:local
npm.cmd run test:local
```

Build before running the tests that import the compiled Worker. Local commands work without Bash. The original Sites build/install scripts remain available for hosted/Linux workflows. Read the source map before editing; this app uses `app/`, `components/`, `lib/`, and `server/`, with `@/` pointing to this folder.
