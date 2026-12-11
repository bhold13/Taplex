# Secure 424 inventory registration

This change continues TapLex v85. It extends `nfc_units`; it does not introduce another tag registry.

## Register the existing development sticker

1. Open Admin → NFC Inventory. Choose the existing inventory row representing your sticker.
2. Click **Register Secure 424**.
3. Confirm the prefilled values:
   - Public Secure ID: `TLX000001`
   - UID: `0475105ABD2390`
   - Destination type: Music release
   - Destination: `/x/its-a-great-day-to-be-great`
   - Security state: Development
4. Click **Register Secure 424**. The destination must already exist and be published. Existing ownership and purchaser reservations are enforced. Registration activates eligible stock for its existing/destination owner; frozen and disabled states remain unchanged.
5. Tap the existing sticker with your phone. Its current `https://taplex.co/s?e=...&c=...` URL is supported without changing the chip. The compatibility route decrypts the UID, looks up the same inventory unit, verifies the MAC, and forwards internally to `/s/TLX000001` with the encrypted query. The canonical handler authenticates, handles counter freshness and calls the existing destination engine.
6. Refresh the same link. It may reopen the experience, but it must not create another physical tap. An older counter is blocked. Inventory shows verified taps, replay/stale attempts, invalid requests, the highest counter and last verification.

No production registration was automatically attached to an arbitrary inventory row. The administrator chooses the correct existing row in step 1.

## Secrets and development state

Only the server reads the existing `NTAG424_DEV_META_KEY` and `NTAG424_DEV_FILE_KEY` secrets. Both must be 32 hexadecimal characters. There are no hardcoded key fallbacks and no keys in the registration form, API responses, URLs or database metadata.

The existing NXP AN12196 encrypted-PICC / empty-MAC-input profile and tested CMAC implementation are reused with platform AES primitives. No physical keys, SDM settings or NDEF bytes are changed by registration.

Factory-key development tags are **not production secure**. Selecting Production never substitutes development keys for production keys. Production remains blocked unless the existing protected provider, UID binding and commissioned key reference are configured. An already commissioned production unit cannot be silently downgraded through development registration.

## Editing and removing

**Edit Secure 424** changes the chosen existing destination or development/production state. Public ID and physical UID stay fixed while registered. Changing security state requires serial confirmation. Destinations continue to resolve through `nfc_destinations` and the existing resolver, so normal destination edits also remain effective.

**Verify Secure Tap** checks a captured `/s`, `/s/{publicId}`, or permanent `/t` URL against this unit. It never consumes a counter or counts a physical tap.

**View Secure Analytics** opens the existing per-unit security detail screen.

**Remove Secure Metadata** requires the unit's exact serial number. It removes the Secure 424 binding and restores its pre-registration security configuration (Standard for ordinary stock). It preserves the unit, batch, owner, destination, permanent resolver, QR identity and historical analytics. Its physically written `/s` link becomes unavailable until registration is restored. It does not write to the physical chip. Counter history is retained to prevent stale URLs becoming fresh again.

The existing readback control also accepts authenticated registered `/s` URLs without requiring a rewrite to `/t`. Its diagnostic verification does not count a physical tap.

The existing QR, readback, Freeze, Disable, Replace, Transfer, resolver reset, claim reset and Retire controls remain available.

## Schema and routes

Migrations `0020_thankful_tattoo.sql` and the `0021_nifty_carnage.sql` security-snapshot migration add nine nullable/defaulted columns and two unique indexes to `nfc_units`. `unit_id` remains its existing `id`; destination remains the existing destination relationship; `highest_counter` and `last_verified_at` reuse existing verified-counter fields. The API exposes these as one per-unit `secure424` object. There are no new tables, seeds, renamed objects or destructive statements.

Added routes: `/api/admin/nfc/secure424`, `/s`, `/s/{publicId}`. The existing `/t` resolver also recognizes registered development units using the same verification domain and analytics.

## Validation

- TypeScript passed.
- Production build passed and Worker artifact validated.
- 18 automated tests passed, including all prior 17 checks and the new complete registration/resolver lifecycle.
- New feature files passed lint.
- Full repository lint still has v85's exact 102 diagnostics: 54 errors and 48 warnings. Baseline comparison confirmed identical diagnostic messages; unrelated cleanup was not mixed into this feature.
- Client-bundle scan found no development-secret identifiers, key provider/decryption functions, SDM derivation vector or NXP test key constant.
- Tests cover unchanged unit/batch/resolver/claim identities, duplicate binding rejection, admin access, development /s compatibility, canonical routing, duplicate/stale/invalid counters, verification-only diagnostics, destination editing, frozen state, Production fail-closed behavior, absent secrets, metadata removal and retained Standard routing/history.

Physical phone verification remains a commissioning step after the administrator registers the appropriate row. Automated tests use isolated SQLite data and public development fixtures; they do not change production tags or chip keys.
