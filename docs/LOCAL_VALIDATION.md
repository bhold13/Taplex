# Local source validation - December 11, 2026

Baseline: published Sites version 102, `0691f985ae34e2e6e8636ad6b935e631981b5d8a`. Checks ran in `sites-live/` with Node 24.14.1.

| Check | Result |
| --- | --- |
| TypeScript | Passed |
| Wrangler generated types | Regenerated; check passed |
| Portable build and Worker/manifest validation | Passed |
| Full application/NFC/Worker tests | 44 passed, 0 failed |
| HTTP homepage smoke check | 200 |
| Local email/password signup with emulated D1 | 200 |
| Authenticated profile API | 200 |
| Owner API without owner configuration | 503, denied as intended |
| ESLint | 78 errors, 50 warnings in the retrieved source |

The source includes lint failures involving effect-driven state, explicit `any` types, and a `prefer-const` violation. The lint gate remains enabled in GitHub Actions; CI is expected to fail at lint until these inherited issues are resolved. This synchronization does not broadly rewrite the published application to address them.

One rendered-profile test still expected valid YouTube channel links to be rejected. Updated it to verify the published fallback-card behavior, which is also covered by the database/profile regression test. Disallowed video hosts remain rejected.

The existing local database was older than this baseline and failed signup on a missing `profile_id` column. The current Vite configuration uses a separate `.wrangler/taplex-local-v102/` persistence path. Old state was retained. Fresh local signup and authenticated profile reads passed against the new path.

No visual browser QA, production customer-data migration, production upload backup, external-provider integration test, payment, physical NFC programming, or production deployment was performed. Local HTTP checks use isolated test accounts and data. The existing production Site remains at its verified published version.
