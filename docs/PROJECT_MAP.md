# TapLex project map

`sites-live/` is the current Sites application. Its `@/` import alias points to its root. The instructions for `frontend/src/` apply to the preserved prototype.

| Feature | Routes | Main source |
| --- | --- | --- |
| Storefront and orders | `/`, `/launch`, `/order` | `app/page.tsx`, `lib/catalog.ts`, `app/api/checkout/` |
| Authentication | `/login`, `/signup`, `/forgot-password` | `app/api/auth/`, `lib/taplex-auth.ts`, `app/user-auth.ts` |
| Profiles and gallery | `/dashboard/profile`, `/p/[handle]` | `components/customer/`, `lib/profiles.ts`, `app/api/profile/` |
| Private contacts | `/my-connections`, `/connections` | `lib/profile-contacts.ts`, `app/api/profile-connections/` |
| NFC and events | `/t/[slug]`, `/events/[eventCode]`, `/admin/event-nfc` | `lib/nfc*.ts`, `lib/event-nfc.ts`, `components/nfc/` |
| Experiences and scheduling | `/dashboard/experiences`, `/dashboard/schedule` | `lib/experiences.ts`, `lib/project-schedules.ts` |
| Booking and assets | `/book/[slug]`, `/dashboard/assets` | `lib/assets.ts`, `lib/booking-email.ts`, `app/api/public/bookings/` |
| Owner management | `/admin`, `/admin/manage` | `app/admin/`, `app/api/admin/`, `lib/admin.ts` |
| Secure NFC | `/admin/nfc/security/[unitId]` | `server/secure/`, `tools/`, `docs/` inside `sites-live/` |
| Persistence and runtime | API/Worker internals | `db/`, `drizzle/`, `lib/database.ts`, `lib/runtime.ts`, `worker/` |
| Styles and public assets | All routes | `app/globals.css`, `public/`, `components/` |
| Build and checks | Development tooling | `build/`, `scripts/`, `tests/`, `vite.config.ts` |

Use [LOCAL_SETUP.md](LOCAL_SETUP.md) for startup and [SITES_SYNC.md](SITES_SYNC.md) before refreshing source. Existing `docs/api/`, `docs/database/`, `docs/deployment/`, and `docs/testing/` may describe earlier prototype workflows; check the target application before applying them.

See [the complete changed-file index](SITES_FILE_MANIFEST.md) and [recorded validation](LOCAL_VALIDATION.md).
