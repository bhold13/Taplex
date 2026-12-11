> Update from v89: the protected AWS Secrets Manager/Node EV2 adapter is now implemented for factory commissioning and same-version interrupted-write recovery. See [the current provider setup guide](TapLex_Secure_Provider_Setup.md). The historical report below describes the earlier integration. No AWS provider deployment or physical production commissioning has been verified. Existing development registration is unchanged.

# TapLex Secure implementation and provisioning report

## Status

Inspected production version: **84**. Source inspected: `5145eb3f458bb79bf4394daaf09ab79cda73149a`.

Software integration and contact downloads are implemented. **The physical NTAG 424 DNA success condition is not yet verified.** No production HSM/KMS adapter, desktop reader, physical tag or consumer phone was available for this session. Secure tags fail closed until configured and attested. Do not advertise physical authentication as commissioned yet.

## Architecture found and preserved

TapLex uses React 19, Next/Vinext, a Cloudflare Worker, D1, R2, application authentication, Stripe and Drizzle migrations. The live D1 table inventory was inspected read-only.

`nfc_units` is the existing NFC registry. `nfc_batches` owns batches; `nfc_destinations` holds current destinations. Units keep their existing owner, profile, lifecycle and permanent resolver. `experience_connections` links existing experiences to units, events, membership programs, stores/products and assets. `nfc_schedule_rules` supplies destination schedules. `nfc_tap_events`, `nfc_conversion_events`, `nfc_audit_logs` and existing contact tables remain in use.

Current routes include `/p/{handle}`, `/t/{slug}`, `/e/{eventCode}/{tagId}`, `/x/{publicToken}`, `/events/{eventCode}`, `/m/{slug}`, `/member/{membershipId}`, and `/book/{slug}`. They were verified against source. `/x/` supports the existing unified experience slugs and legacy music destination tokens.

No second tag registry or experience builder was introduced. No existing resolver token was rewritten. No production rows were read into fixtures or deleted, reset or reseeded by this work.

## Contact downloads

My Connections now has a prominent **Download all contacts** button and **Download filtered contacts** button. Downloads use the existing authenticated CSV endpoint, preserve consent columns and private notes, and show loading, success and error feedback. Filter searches now consistently include social platform and handle. CSV opens in Excel or Google Sheets. Existing owner/admin access and CSV escaping are preserved.

## Additive migration

`drizzle/0019_parallel_molly_hayes.sql`, its snapshot, and appended journal entry:

- Adds batch purpose and security mode to `nfc_batches`.
- Adds security mode/status/profile, key reference/version, UID hash/encrypted-UID slot, verified counter/time/event, provisioning/revocation times to `nfc_units`.
- Creates `nfc_security_profiles`, `nfc_auth_events`, `nfc_provisioning_jobs`, and `nfc_security_alerts` using existing unit/destination relationships.
- Adds a unique index for one fresh physical authentication per unit/counter.
- Existing records receive `STANDARD` and `NOT_CONFIGURED`. The existing `chip_type` column is reused.

SQL contains only new tables/indexes and added columns. No DROP, table replacement, data backfill, rename, seed or resolver update. Earlier migration history remains unchanged. The secure default profile is created only when a new secure batch needs it.

## Security services and routing

`lib/nfc-secure.ts`: strict mirrored-value parsing, protected-provider verification, UID hash binding, status/revocation checks, atomic counter high-water mark, sanitized authentication events and alerts.

`lib/nfc-key-provider.ts`: reference-only protected HTTPS provider abstraction. The website sends an opaque key reference/version and encrypted SDM values, and receives only authentication result, counter and UID hash. Missing provider configuration fails closed. HTTPS redirects are rejected. Responses are validated and narrowed; provider failures are not logged with payloads.

`server/secure/sdm.mjs`: server-only NXP SDM reference verifier composed from AES operations and the NIST CMAC construction. Deterministic NXP/NIST vectors verify the derivation, decryption, truncation and comparison. The website does not import this cryptographic implementation or receive AES key bytes.

`server/secure/ndef.mjs`: generates the exact Type 4 URI record and calculates mirror offsets from its complete file bytes, including NLEN and URI prefix. It preserves `https://taplex.co/t/{existing-token}`. Supported commissioned profile is **encrypted PICC UID + counter, empty MAC-input range**. File number 2, MetaRead key 2 and FileRead key 1. Other SDM formats and TagTamper remain unsupported and fail closed.

The existing `/t/` page checks security first, then calls the existing `resolveNfcTag`. Only VERIFIED/FRESH requests enter physical tap analytics. A duplicate authenticated URL may reopen its current destination but does not create another physical tap. Older counters are blocked. Diagnostic requests do not consume counters or produce physical-tap analytics. Key-version changes retain the counter high-water mark. Secure claims require the SDM proof as well as existing account/purchaser/ownership checks.

Authentication does not issue membership, check-in, reward or admission rights. Those existing business rules remain separate. No new benefit redemption action was added. The reusable TapLex Verified component is available for trusted server results; it is not driven by an untrusted URL flag.

## Admin and batch changes

Existing inventory links to `/admin/nfc/security/{unitId}` with Overview, Destination, Security, Analytics and History tabs. It displays provisioning/SDM state, key version, counters, authentication/freshness statistics, alerts and provisioning history. It offers diagnostic testing, provisioning queue, guarded re-provisioning, revoke and restore. AES keys are never entered or displayed.

Batch purpose is separate from security. Profile batches retain profile claiming. Experience/Music/Event/Membership/Product/Custom batches require an existing connected experience; they do not create duplicate experiences. Typed purposes are validated against the existing experience type. Secure batches select NTAG 424 DNA and require provisioning. Existing status/owner/destination relationships are reused.

Re-provisioning requires exact serial confirmation, the same physical UID hash and a non-decreasing key version. Jobs expire in 15 minutes and are tied to one existing tag. A successful token cannot be reused. Backend completion requires protected-service read-back attestation plus backend SDM verification, not a browser-supplied success flag. A stale job cannot overwrite a newer job. Failures remain auditable.

## Exact commissioning steps

**Prerequisite:** a production protected provider must be implemented and deployed before these steps can finish. The supplied provider service is the HTTP boundary; it requires a real HSM/KMS/SAM and EV2 provisioning adapter. It is not a ready-made connection to a particular vendor.

1. Connect an ISO 14443-4 / ISO 7816-4 compatible PC/SC reader and install its driver. Install Python 3 and `pyscard` in a local virtual environment:

   ```sh
   python -m venv taplex-reader-env
   # Activate the virtual environment for your operating system.
   python -m pip install pyscard
   ```

2. Implement the protected service adapter outside this repository's public assets. Required methods:
   - `getSdmOperations(keyReference, keyVersion)`: protected AES MetaRead decryption, FileRead block encryption, and session encryption operations.
   - `beginProvisioning({plan, uidHash})`: bind an expiring reader session to the job, expected chip UID hash, key reference/version and exact NDEF plan.
   - `advanceProvisioning({sessionId, responseHex})`: perform NXP AuthenticateEV2First, protected key changes, NDEF writing and ChangeFileSettings through reader APDUs; verify response MACs, read back keys/settings/NDEF, and perform a real SDM read.
   - `verifyProvisioningReceipt(receipt, plan)`: verify an expiring, one-use attestation bound to the exact job/tag/key version/NDEF/settings. Never accept an arbitrary success flag.

   `begin/advance` return `{sessionId, apdu}` while communicating and `{done:true, receipt, tapUrl}` only after read-back verification. Production master/tag keys must remain inside the protected provider/HSM/SAM. Do not use the publicly known zero-key NXP test fixtures on sold tags.

3. Deploy `server/secure/provider-service.mjs` behind an authenticated HTTPS gateway. Use the bundled AWS adapter or set `TAPLEX_HSM_ADAPTER` to another reviewed protected adapter. Configure distinct site/provisioner credential files as described in the current setup guide. The service listens on localhost. The implementation must enforce session ownership/expiry, expected UID, monotonic key version, exact file settings, and receipt binding. Configure the Site's **secret** runtime values `TAPLEX_SECURE_PROVIDER_URL` and `TAPLEX_SECURE_PROVIDER_TOKEN` to its verification service. Do not put AES keys in either value.

4. Download the desktop utility from a tag's Security tab, or use `tools/taplex-secure/provision.py`. Put the physical tag on the reader and identify it:

   ```sh
   python provision.py --identify
   ```

   It selects the NDEF application, reads GetVersion, validates chip capability, and prints only a SHA-256 UID hash. This is capability detection, not an NXP originality-signature check. Tags using an unsupported RandomID identification configuration must be handled by the protected adapter before this utility can match them.

5. In existing NFC inventory create/select a **TapLex Secure** tag. Connect its desired existing destination. Open Security. Enter its opaque `kms:`, `hsm:` or `sam:` key reference, version and the UID hash. Queue provisioning. Keep the returned job token private. Re-provisioning additionally requires serial confirmation.

6. Configure the desktop process's `TAPLEX_SECURE_PROVIDER_URL` and `TAPLEX_PROVISIONER_TOKEN` through a secure local credential mechanism. The provider must give that credential permission to relay commissioning APDUs, not expose raw keys. Run:

   ```sh
   python provision.py --job-id JOB_ID_FROM_ADMIN
   ```

   Paste the job token at the hidden prompt. The utility checks the expected physical UID before modifying the card, relays APDUs to the protected service, and submits its attested test read to TapLex. A job becomes PROVISIONED only after both attestation and SDM verification succeed. The utility itself does not implement EV2 or raw key changes; those are the protected adapter's responsibility. Failed jobs require physical inspection before retry.

7. Remove the tag from the reader field. Tap it with an ordinary NFC-enabled phone. Confirm the intended existing experience opens and admin shows VERIFIED/FRESH with one secure physical tap. Refresh the same URL: the count must stay unchanged. Tap again in a new RF session: the counter/count should increase. Test an older captured URL: it must be blocked. Change the destination in existing NFC controls and tap again without rewriting the tag. Test revoke and restore. Test the linked membership/event business rules separately.

**Do not mark commissioning complete before step 7 passes with real hardware.** A plain NFC-writing app or copying the template URL alone does not configure SDM or application keys.

## Verification evidence

- `npm run typecheck`: passed.
- `npm run build`: passed; ESM Worker default.fetch and deployment artifact validated.
- `node --test tests/*.test.mjs`: **17 passed, 0 failed**.
- `python -m py_compile tools/taplex-secure/provision.py`: passed.
- `git diff --check`: passed.
- Client bundle scan found no provider token variable, SDM decryption function, derivation vector, or NXP fixture key/session-key constants.

New checks cover official NXP session-key and encrypted-PICC/CMAC vectors; NIST CMAC vectors; exact NDEF offsets; valid/malformed/invalid CMAC; UID binding; unconfigured/revoked/unknown tags; diagnostics; duplicate/replay/stale counters; fresh counters with retired keys; counter history across version rotation; secure claims; existing destination edits; profile, music, membership, event, booking and external routing; unauthorized admin/provisioning access; wrong physical tag; attestation requirements; and one-use job completion.

The existing database-backed lifecycle and rendered-HTML checks cover standard NFC, profile aliases and `/p/`, event NFC, Experiences, memberships/commerce, store and Stripe configuration boundaries, booking routes, email authentication, claims, contact sharing/CSV export, private API permissions, PWA behavior and external destinations. These are software checks, not a live Stripe charge or a physical NFC test. Secure membership/event/booking routing was checked as destination routing; no new admission or benefit authorization engine was introduced.

## Known limitations

- Production protected provider/EV2 adapter is not configured or commissioned.
- Physical reader/tag/phone tests were not run. No physical tag was modified.
- No actual payment was charged; payment integrations were regression-tested at existing boundaries.
- Mobile layout received responsive implementation and server rendering checks, not interactive device/browser QA.
- Encrypted file-data SDM, clear UID/counter mirroring profiles, RandomID commissioning and TagTamper are not implemented.
- Badge component is supplied, but verified badges are not automatically injected into every destination. External websites cannot receive an authoritative badge from TapLex without a separate integration.
- AES fixtures are published NXP/NIST examples in tests only. They are not production keys or a production key provider.

## Routes changed

Changed: `/t/{slug}` and `/api/tags/claim`.

Added: `/admin/nfc/security/{unitId}`, `/api/admin/nfc/security`, `/api/nfc/provisioning`.

Existing `/api/admin/nfc` reuses its batch API with new purpose/security fields. Existing contact-export route remains the authenticated download endpoint. Public desktop utility: `/taplex-secure-provision.py`.

## Publication

Deployment revision and the literal successful production URL are reported in the chat handoff. Platform deployment success does not establish physical-tag commissioning or live phone/Stripe testing.

## Files changed

- `.env.example`
- `.gitignore`
- `app/admin/nfc/security/[unitId]/page.tsx`
- `app/api/admin/nfc/security/route.ts`
- `app/api/nfc/provisioning/route.ts`
- `app/api/tags/claim/route.ts`
- `app/globals.css`
- `app/layout.tsx`
- `app/t/[slug]/page.tsx`
- `components/admin/nfc-inventory-manager.tsx`
- `components/admin/nfc-security-panel.tsx`
- `components/customer/profile-connections-list.tsx`
- `components/nfc/tag-activation.tsx`
- `components/nfc/taplex-verified.tsx`
- `db/schema.ts`
- `docs/TapLex_Secure_Completion_Report.md`
- `drizzle/0019_parallel_molly_hayes.sql`
- `drizzle/meta/0019_snapshot.json`
- `drizzle/meta/_journal.json`
- `lib/nfc-analytics.ts`
- `lib/nfc-key-provider.ts`
- `lib/nfc-secure.ts`
- `lib/nfc-security-admin.ts`
- `lib/nfc.ts`
- `lib/profile-contacts.ts`
- `lib/runtime.ts`
- `public/taplex-secure-provision.py`
- `server/secure/ndef.mjs`
- `server/secure/provider-service.mjs`
- `server/secure/sdm.mjs`
- `tests/nfc-database-flow.test.mjs`
- `tests/ntag424-sdm.test.mjs`
- `tests/rendered-html.test.mjs`
- `tools/taplex-secure/provision.py`

## Current provider and destination-editor validation (continuing v89)

- Implemented `getSdmOperations`, `beginProvisioning`, `advanceProvisioning` and `verifyProvisioningReceipt` in the protected Node adapter. AWS Secrets Manager stores versioned bundles; AES/CMAC and EV2 run inside the protected server process. This is not a non-exportable HSM.
- Added scoped site/desktop bearers, authoritative TapLex job-plan checks, all-five-key authentication, UID binding, exact NDEF/settings readback, expiring plan-bound receipt handles and a private durable commissioning journal. The journal is operational job evidence, not a competing tag registry; no AES material is stored there.
- Recovery scenarios cover interruption before and after each of eight write stages (16 scenarios). Recovery after SDM enable skips NDEF/settings writes, avoiding a hardware counter reset. Preexisting SDM without the same commissioning journal binding is refused.
- The original development UID is refused by the enrollment CLI. No sticker or production key was changed.
- Destination tab now edits the selected existing unit in place through the authenticated admin endpoint. It shows the current destination, published-page picker, HTTPS URL, Save and Cancel. Prior destination records/content are retained. Ownership, security metadata, resolver identity, claim hashes and counters are preserved. Existing schedules are displayed as possible overrides.
- No D1 migrations. No seeds, deletions or production-record edits were run during implementation/testing.
- Final checks: TypeScript passed; production Worker build passed; feature lint passed; Python utilities compiled; all **28 automated tests passed**. Provider dependency audit: **0 known vulnerabilities** at validation time. Client build scan: no protected provider module/SDK identifiers.
- AWS host, IAM, DNS, private tokens and live provider connectivity have not been configured in this session. Deployment instructions and exact credential locations are in `docs/TapLex_Secure_Provider_Setup.md`.
- A real new sticker, interrupted physical provisioning recovery, logged-out phone tap, replay handling and destination changes still require physical acceptance testing. **Not production-ready.** No live AWS call or NFC APDU was sent by these tests.
