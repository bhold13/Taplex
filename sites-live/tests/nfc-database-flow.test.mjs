import assert from "node:assert/strict";
import { createHmac, randomUUID, createCipheriv, createDecipheriv, createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";

import {verifySdm,cmac,truncateMac,sessionVector} from "../server/secure/sdm.mjs";

const ORIGIN = "https://taplex.co";
const context = { waitUntil() {}, passThroughOnException() {} };

test("applies the complete migration history to a clean SQLite database", () => {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys=ON");
  const journal = JSON.parse(readFileSync(new URL("../drizzle/meta/_journal.json", import.meta.url), "utf8"));
  for (const entry of journal.entries) applyMigration(sqlite, entry.tag);
  const tables = new Set(sqlite.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((row) => row.name));
  for (const name of ["nfc_batches", "nfc_units", "nfc_destinations", "nfc_music_experiences", "nfc_tap_events", "nfc_conversion_events", "nfc_leads", "nfc_transfers", "nfc_audit_logs", "event_nfc_events", "event_nfc_tags", "event_nfc_taps", "profile_contact_settings", "profile_contacts", "profile_contact_interactions", "profile_contact_consent_events", "profile_contact_events"]) {
    assert.ok(tables.has(name), `${name} should be created by migrations`);
  }
  const unitColumns = new Set(sqlite.prepare("PRAGMA table_info(nfc_units)").all().map((row) => row.name));
  for (const name of ["resolver_token", "claim_token_hash", "destination_id", "programming_status", "verified_at", "locked_at", "metadata_json"]) assert.ok(unitColumns.has(name));
  sqlite.close();
});

test("upgrades the legacy production NFC shape without changing customer identities or analytics", () => {
  const sqlite = legacyNfcDatabase();
  applyMigration(sqlite, "0011_grey_spyke");
  const unit = sqlite.prepare("SELECT serial_number,slug_hash,status,owner_user_id,profile_id,tap_count,resolver_token FROM nfc_units WHERE id='legacy-unit'").get();
  assert.deepEqual({ serial: unit.serial_number, hash: unit.slug_hash, status: unit.status, owner: unit.owner_user_id, profile: unit.profile_id, taps: unit.tap_count }, {
    serial: "TLX-LEGACY-0001", hash: "legacy-public-hash", status: "active", owner: "legacy-user", profile: "legacy-profile", taps: 7,
  });
  assert.equal(unit.resolver_token, null, "a one-way legacy resolver must not be fabricated or rotated");
  assert.equal(sqlite.prepare("SELECT COUNT(*) total FROM nfc_tap_events").get().total, 1);
  assert.equal(sqlite.prepare("SELECT primary_dedupe_key FROM nfc_tap_events WHERE id='legacy-tap'").get().primary_dedupe_key, "legacy:legacy-tap");
  assert.equal(sqlite.prepare("SELECT primary_dedupe_key FROM event_nfc_taps WHERE id='legacy-event-tap'").get().primary_dedupe_key, "legacy:legacy-event-tap");
  sqlite.close();
});

test("completes the real database-backed TLX-TEST-0001 NFC, event, music, security, and analytics lifecycle", async () => {
  const worker = await loadWorker();
  const { database, sqlite } = createD1Database();
  const env = {
    ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) },
    DB: database,
    ADMIN_EMAIL: "admin@taplex.co",
    TAP_ANALYTICS_SALT: "nfc-integration-test-salt-with-sufficient-entropy",
    NFC_ALLOWED_DESTINATION_HOSTS: "example.com,shop.example.com",
    NFC_MEDIA_ALLOWED_HOSTS: "media.example.com",
    EVENT_NFC_ALLOWED_DESTINATION_HOSTS: "events.example.com",
    STRIPE_SECRET_KEY: "sk_test_taplex_nfc_integration",
    STRIPE_WEBHOOK_SECRET: "whsec_taplex_nfc_integration",
  };
  const adminHeaders = authHeaders("admin@taplex.co", "TapLex Admin");
  const ownerHeaders = authHeaders("first@example.com", "First Owner");
  const secondHeaders = authHeaders("second@example.com", "Second Owner");
  const attackerHeaders = authHeaders("attacker@example.com", "Attacker");

  const noAdmin = await request(worker, env, "/api/admin/nfc");
  assert.equal(noAdmin.status, 401);
  const wrongAdmin = await request(worker, env, "/api/admin/nfc", { headers: attackerHeaders });
  assert.equal(wrongAdmin.status, 403);

  const batchResponse = await request(worker, env, "/api/admin/nfc", {
    method: "POST", headers: adminHeaders, body: {
      productType: "NFC Tag", formFactor: "tag", chipType: "NTAG213", color: "Test Gold", sku: "TLX",
      batchNumber: "TEST", quantity: 1, status: "unclaimed", supplier: "TapLex QA", purchaseDate: "2026-08-20",
      notes: "Automated production-readiness lifecycle test",
    },
  });
  assert.equal(batchResponse.status, 201, await responseError(batchResponse));
  const created = await batchResponse.json();
  assert.equal(created.units.length, 1);
  const product = created.units[0];
  assert.equal(product.serialNumber, "TLX-TEST-0001");
  assert.match(product.url, /^https:\/\/taplex\.co\/t\/[A-Za-z0-9_-]{32}$/);
  assert.equal(product.claimCode, "", "new batches must not issue activation codes");
  const resolverToken = new URL(product.url).pathname.split("/").pop();
  assert.notEqual(resolverToken, product.claimCode.replaceAll("-", ""), "the public resolver and private claim credential must be separate");
  const storedBeforeClaim = sqlite.prepare("SELECT * FROM nfc_units WHERE serial_number='TLX-TEST-0001'").get();
  assert.equal(storedBeforeClaim.resolver_token, resolverToken, "the public identity remains recoverable for matching QR regeneration");
  assert.notEqual(storedBeforeClaim.slug_hash, resolverToken);
  assert.equal(storedBeforeClaim.claim_token_hash, null);
  assert.equal(storedBeforeClaim.owner_user_id, null);

  const assignmentResponse = await request(worker, env, "/api/admin/nfc", { method: "PATCH", headers: adminHeaders, body: {
    action: "assign", unitId: product.id, purchaserEmail: "first@example.com", orderId: "ORDER-TLX-TEST-0001",
  } });
  assert.equal(assignmentResponse.status, 200, await responseError(assignmentResponse));
  const assignment = await assignmentResponse.json();
  assert.match(assignment.claimCode, /^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  assert.notEqual(assignment.claimCode, product.claimCode, "an authorized assignment must replace any undistributed activation code");

  const preview = await request(worker, env, `${new URL(product.url).pathname}?preview=1`, { headers: { accept: "text/html", "user-agent": "TapLex NFC QA" } });
  assert.equal(preview.status, 200);
  assert.match(await preview.text(), /Safe test mode/i);
  assert.equal(sqlite.prepare("SELECT COUNT(*) total FROM nfc_tap_events").get().total, 0, "preview mode must not count as a tap");

  const reservedAccountAttempt = await request(worker, env, "/api/tags/claim", { method: "POST", headers: secondHeaders, body: { slug: resolverToken } });
  assert.equal(reservedAccountAttempt.status, 409);
  assert.match((await reservedAccountAttempt.json()).error, /reserved for/i);

  const ownerProfile = await createProfile(worker, env, ownerHeaders, sqlite);
  await createProfile(worker, env, adminHeaders, sqlite);
  const secondProfile = await createProfile(worker, env, secondHeaders, sqlite);
  await createProfile(worker, env, attackerHeaders, sqlite);

  const exchangeResponse = await request(worker, env, "/api/connections", {
    method: "POST", headers: ownerHeaders, body: { handle: secondProfile.handle },
  });
  assert.equal(exchangeResponse.status, 200, await responseError(exchangeResponse));
  assert.equal((await exchangeResponse.json()).sharedBack, true, "a deliberate exchange should send the visitor's published profile back");
  const exchanged = sqlite.prepare(`SELECT COUNT(*) total FROM connections c JOIN taplex_users u ON u.id=c.owner_user_id
    WHERE (u.email='first@example.com' AND c.connected_profile_id=?)
       OR (u.email='second@example.com' AND c.connected_profile_id=?)`).get(secondProfile.id, ownerProfile.id);
  assert.equal(exchanged.total, 2, "both people should receive the other's profile without exposing admin tools");

  const guestExchange = await request(worker, env, "/api/public/profile-connections", {
    method: "POST", headers: publicWriteHeaders("203.0.113.29"), body: {
      action: "exchange", profileId: secondProfile.id, firstName: "Guest Visitor", phone: "(555) 333-1212",
      email: "guest@example.com", socialPlatform: "instagram", socialHandle: "@guest.creator", howWeMet: "Community event", source: "nfc",
    },
  });
  assert.equal(guestExchange.status, 201, await responseError(guestExchange));
  assert.deepEqual({ ...sqlite.prepare("SELECT social_platform,social_handle,how_we_met FROM profile_contacts WHERE profile_id=? AND normalized_email='guest@example.com'").get(secondProfile.id) }, {
    social_platform: "instagram", social_handle: "@guest.creator", how_we_met: "Community event",
  }, "a guest should exchange one recognizable social handle without creating a TapLex account");

  const recoveryBatchResponse = await request(worker, env, "/api/admin/nfc", {
    method: "POST", headers: adminHeaders, body: {
      productType: "NFC Tag", formFactor: "tag", chipType: "NTAG213", color: "Black", sku: "TLX",
      batchNumber: "RECOVERY", quantity: 1, status: "unclaimed",
    },
  });
  assert.equal(recoveryBatchResponse.status, 201, await responseError(recoveryBatchResponse));
  const recoveryProduct = (await recoveryBatchResponse.json()).units[0];
  const recoveryToken = new URL(recoveryProduct.url).pathname.split("/").pop();
  const recoveryPage = await request(worker, env, new URL(recoveryProduct.url).pathname, { headers: adminHeaders });
  assert.equal(recoveryPage.status, 200);
  assert.match(await recoveryPage.text(), /Continue to profile setup/i);
  const creatorRecovery = await request(worker, env, "/api/tags/claim", { method: "POST", headers: adminHeaders, body: { slug: recoveryToken } });
  assert.equal(creatorRecovery.status, 200, await responseError(creatorRecovery));
  const blockedRecovery = await request(worker, env, "/api/tags/claim", { method: "POST", headers: attackerHeaders, body: { slug: recoveryToken } });
  assert.equal(blockedRecovery.status, 409, "another account must not take over an already claimed tag");


  const physicalBatchResponse = await request(worker, env, "/api/admin/nfc", {
    method: "POST", headers: adminHeaders, body: {
      productType: "NFC Wristband", formFactor: "wristband", chipType: "NTAG213", color: "Mix", sku: "TLX-MIX",
      batchNumber: "PHYSICAL", quantity: 1, status: "unclaimed",
    },
  });
  assert.equal(physicalBatchResponse.status, 201, await responseError(physicalBatchResponse));
  const physicalProduct = (await physicalBatchResponse.json()).units[0];
  const physicalToken = new URL(physicalProduct.url).pathname.split("/").pop();
  const physicalPage = await request(worker, env, new URL(physicalProduct.url).pathname, { headers: secondHeaders });
  assert.equal(physicalPage.status, 200);
  const physicalHtml = await physicalPage.text();
  assert.match(physicalHtml, /Continue to profile setup/i);
  assert.doesNotMatch(physicalHtml, /One-time activation code|XXXX-XXXX-XXXX/i);
  const physicalClaim = await request(worker, env, "/api/tags/claim", { method: "POST", headers: secondHeaders, body: { slug: physicalToken } });
  assert.equal(physicalClaim.status, 200, await responseError(physicalClaim));
  assert.equal(sqlite.prepare("SELECT email FROM taplex_users WHERE id=(SELECT owner_user_id FROM nfc_units WHERE id=?)").get(physicalProduct.id).email, "second@example.com");

  const claimResponse = await request(worker, env, "/api/tags/claim", { method: "POST", headers: ownerHeaders, body: { slug: resolverToken } });
  assert.equal(claimResponse.status, 200, await responseError(claimResponse));
  const claim = await claimResponse.json();
  assert.match(claim.setupUrl, /^\/claim\/setup\?unit=/);
  const usedClaim = sqlite.prepare("SELECT owner_user_id,status,claim_token_used_at FROM nfc_units WHERE id=?").get(product.id);
  assert.equal(usedClaim.status, "active");
  assert.ok(usedClaim.owner_user_id);
  assert.ok(usedClaim.claim_token_used_at);

  const losingClaim = await request(worker, env, "/api/tags/claim", { method: "POST", headers: secondHeaders, body: { slug: resolverToken } });
  assert.equal(losingClaim.status, 409);
  assert.equal(sqlite.prepare("SELECT email FROM taplex_users WHERE id=(SELECT owner_user_id FROM nfc_units WHERE id=?)").get(product.id).email, "first@example.com");

  const ownedResponse = await request(worker, env, "/api/profile/tags", { headers: ownerHeaders });
  assert.equal(ownedResponse.status, 200);
  const owned = await ownedResponse.json();
  assert.equal(owned.products.length, 1);
  assert.equal(owned.products[0].permanent_url, product.url, "owner QR and physical NFC must retain the same permanent URL");
  assert.equal(owned.products[0].serial_number, "TLX-TEST-0001");

  const firstTap = await tap(worker, env, product.url, "203.0.113.10");
  assert.ok([303, 307, 308].includes(firstTap.status));
  const initialDestination = new URL(firstTap.headers.get("location"), ORIGIN).pathname;
  assert.match(initialDestination, /^\/p\//);
  assert.match(firstTap.headers.get("cache-control") ?? "", /no-store/i);
  const originalHandle = ownerProfile.handle;
  sqlite.prepare("UPDATE profiles SET handle='renamed-owner',published=1 WHERE id=?").run(ownerProfile.id);
  const renamedTap = await tap(worker, env, product.url, "203.0.113.16");
  assert.equal(new URL(renamedTap.headers.get("location"), ORIGIN).pathname, "/p/renamed-owner", "a claimed product must follow the profile's current handle");
  const legacyProfileLink = await request(worker, env, `/p/${originalHandle}`, { headers: { accept: "text/html" } });
  assert.equal(legacyProfileLink.status, 200, "a previously shared profile URL must remain a working alias");
  const duplicateTap = await tap(worker, env, product.url, "203.0.113.10");
  assert.ok([303, 307, 308].includes(duplicateTap.status));
  assert.equal(sqlite.prepare("SELECT tap_count FROM nfc_units WHERE id=?").get(product.id).tap_count, 2);
  assert.deepEqual(sqlite.prepare("SELECT deduplicated,COUNT(*) total FROM nfc_tap_events WHERE unit_id=? GROUP BY deduplicated ORDER BY deduplicated").all(product.id).map((row) => [row.deduplicated, row.total]), [[0, 2], [1, 1]]);
  assert.equal(sqlite.prepare("SELECT COUNT(*) total FROM nfc_tap_events WHERE ip_hash IN ('203.0.113.10','')").get().total, 0, "raw IP addresses must not be stored");

  const destinationOne = await request(worker, env, "/api/profile/tags", { method: "POST", headers: ownerHeaders, body: {
    action: "set_destination", unitId: product.id, experienceType: "internal_page", name: "QA Launch", destination: "/launch", campaignId: "TLX-TEST",
  } });
  assert.equal(destinationOne.status, 200, await responseError(destinationOne));
  const secondTap = await tap(worker, env, product.url, "203.0.113.11");
  assert.equal(new URL(secondTap.headers.get("location"), ORIGIN).pathname, "/launch");
  assert.equal(product.url, `${ORIGIN}/t/${resolverToken}`, "destination updates must not rewrite the NFC URL");

  const attackerMutation = await request(worker, env, "/api/profile/tags", { method: "POST", headers: attackerHeaders, body: {
    action: "set_destination", unitId: product.id, experienceType: "internal_page", name: "Hijack", destination: "/order",
  } });
  assert.equal(attackerMutation.status, 403);
  const unsafeExternal = await request(worker, env, "/api/profile/tags", { method: "POST", headers: ownerHeaders, body: {
    action: "set_destination", unitId: product.id, experienceType: "external_url", name: "Unsafe", destination: "https://10.0.0.1/private",
  } });
  assert.equal(unsafeExternal.status, 400);
  const insecureExternal = await request(worker, env, "/api/profile/tags", { method: "POST", headers: ownerHeaders, body: {
    action: "set_destination", unitId: product.id, experienceType: "external_url", name: "Insecure", destination: "http://example.com/plaintext",
  } });
  assert.equal(insecureExternal.status, 400);
  const loopAttempt = await request(worker, env, "/api/profile/tags", { method: "POST", headers: ownerHeaders, body: {
    action: "set_destination", unitId: product.id, experienceType: "internal_page", name: "Loop", destination: `/t/${resolverToken}`,
  } });
  assert.equal(loopAttempt.status, 400);
  const approvedExternal = await request(worker, env, "/api/profile/tags", { method: "POST", headers: ownerHeaders, body: {
    action: "set_destination", unitId: product.id, experienceType: "external_url", name: "Approved", destination: "https://example.com/taplex",
  } });
  assert.equal(approvedExternal.status, 200, await responseError(approvedExternal));
  const externalTap = await tap(worker, env, product.url, "203.0.113.12");
  assert.equal(externalTap.headers.get("location"), "https://example.com/taplex");

  const musicDestination = await request(worker, env, "/api/profile/tags", { method: "POST", headers: ownerHeaders, body: {
    action: "set_destination", unitId: product.id, experienceType: "music", name: "TapLex Test Release", campaignId: "TEST-RELEASE",
    music: {
      artistName: "TapLex QA", songTitle: "Permanent Signal", coverArtworkUrl: "https://media.example.com/cover.webp",
      audioUrl: "https://media.example.com/song.mp3", spotifyUrl: "https://open.spotify.com/track/test",
      appleMusicUrl: "https://music.apple.com/us/album/test", youtubeUrl: "https://www.youtube.com/watch?v=test",
      soundcloudUrl: "https://soundcloud.com/taplex/test", downloadUrl: "https://media.example.com/song.mp3",
      downloadAllowed: true, fanCaptureMode: "both", tipUrl: "https://cash.app/$taplex",
      merchandiseUrl: "https://example.com/merch", bookingUrl: "https://example.com/book", releaseStatus: "published",
    },
  } });
  assert.equal(musicDestination.status, 200, await responseError(musicDestination));
  const musicTap = await tap(worker, env, product.url, "203.0.113.13");
  const musicLocation = new URL(musicTap.headers.get("location"), ORIGIN);
  assert.match(musicLocation.pathname, /^\/x\/[A-Za-z0-9_-]{32}$/);
  assert.equal(musicLocation.searchParams.get("tap"), resolverToken);
  const musicPage = await request(worker, env, `${musicLocation.pathname}${musicLocation.search}`, { headers: { accept: "text/html" } });
  assert.equal(musicPage.status, 200);
  const musicHtml = await musicPage.text();
  assert.match(musicHtml, /Permanent Signal/);
  assert.match(musicHtml, />Play</);
  assert.match(musicHtml, /Spotify/);
  assert.match(musicHtml, /Join the list/);

  for (const eventType of ["music_play", "music_play", "stream_click", "download", "tip_click", "product_click", "booking_click"]) {
    const conversion = await request(worker, env, "/api/nfc/events", { method: "POST", headers: publicWriteHeaders("203.0.113.13"), body: {
      resolverToken, eventType, metadata: { platform: eventType === "stream_click" ? "spotify" : "", source: "nfc_database_test" },
    } });
    assert.equal(conversion.status, 201, `${eventType}: ${await responseError(conversion)}`);
  }
  const publicPurchase = await request(worker, env, "/api/nfc/events", { method: "POST", headers: publicWriteHeaders("203.0.113.13"), body: { resolverToken, eventType: "purchase" } });
  assert.equal(publicPurchase.status, 400, "a browser must not self-report purchases");
  const lead = await request(worker, env, "/api/nfc/leads", { method: "POST", headers: publicWriteHeaders("203.0.113.13"), body: {
    resolverToken, channel: "email", contact: "fan@example.com", consent: true,
  } });
  assert.equal(lead.status, 201, await responseError(lead));
  const crossSiteLead = await request(worker, env, "/api/nfc/leads", { method: "POST", headers: { ...publicWriteHeaders("203.0.113.14"), origin: "https://attacker.example", "sec-fetch-site": "cross-site" }, body: {
    resolverToken, channel: "email", contact: "stolen@example.com", consent: true,
  } });
  assert.equal(crossSiteLead.status, 403);

  const storeProductId = "7e121426-7299-4000-8000-000000000001";
  sqlite.prepare(`INSERT INTO products (id,name,slug,description,price_cents,currency,inventory,track_inventory,active,category,product_type,variants_json,requires_shipping,pickup_available,taxable,nfc_reserve_required,archived,sort_order)
    VALUES (?,?,?,?,5000,'usd',5,1,1,'Test','physical','[]',1,0,1,0,0,0)`).run(storeProductId, "NFC attributed test item", "nfc-attributed-test-item", "Test-only webhook item");
  const stripePayload = JSON.stringify({
    id: "evt_nfc_test_purchase", object: "event", type: "checkout.session.completed",
    data: { object: { id: "cs_nfc_test_purchase", object: "checkout.session", payment_status: "paid", amount_total: 5000, currency: "usd",
      customer_details: { email: "buyer@example.com" }, metadata: { source: "taplex-store", cart: JSON.stringify([{ id: storeProductId, quantity: 1, variant: "" }]), nfcResolverToken: resolverToken } } },
  });
  const stripeTimestamp = Math.floor(Date.now() / 1000);
  const stripeSignature = createHmac("sha256", env.STRIPE_WEBHOOK_SECRET).update(`${stripeTimestamp}.${stripePayload}`).digest("hex");
  const paidWebhook = await worker.fetch(new Request(`${ORIGIN}/api/stripe/webhook`, { method: "POST", headers: { "stripe-signature": `t=${stripeTimestamp},v1=${stripeSignature}` }, body: stripePayload }), env, context);
  assert.equal(paidWebhook.status, 200, await paidWebhook.text());
  assert.equal(sqlite.prepare("SELECT COUNT(*) total FROM nfc_conversion_events WHERE unit_id=? AND event_type='purchase' AND result_status='verified'").get(product.id).total, 1);

  const analytics = await request(worker, env, `/api/profile/tags?unitId=${product.id}&analytics=1`, { headers: ownerHeaders });
  assert.equal(analytics.status, 200);
  const analyticsBody = (await analytics.json()).analytics;
  assert.ok(Number(analyticsBody.taps.primary_taps) >= 4);
  const conversionCounts = new Map(analyticsBody.conversions.map((row) => [row.event_type, Number(row.total)]));
  assert.equal(conversionCounts.get("music_play"), 2, "CTA conversions must remain independent of tap deduplication");
  assert.equal(conversionCounts.get("email_signup"), 1);
  assert.equal(conversionCounts.get("purchase"), 1);
  const csv = await request(worker, env, `/api/profile/tags?unitId=${product.id}&analytics=1&export=csv`, { headers: ownerHeaders });
  assert.equal(csv.status, 200);
  assert.match(csv.headers.get("content-type") ?? "", /^text\/csv/i);
  assert.match(await csv.text(), /music_play/);
  const unauthorizedAnalytics = await request(worker, env, `/api/profile/tags?unitId=${product.id}&analytics=1`, { headers: attackerHeaders });
  assert.equal(unauthorizedAnalytics.status, 403);
  assert.doesNotMatch(await unauthorizedAnalytics.text(), /fan@example\.com/);

  for (const programmingStatus of ["programmed", "verified", "installed"]) {
    const programming = await request(worker, env, "/api/admin/nfc", { method: "PATCH", headers: adminHeaders, body: {
      action: "mark_programming", unitId: product.id, programmingStatus,
      readbackUrl: programmingStatus === "verified" ? product.url : undefined,
    } });
    assert.equal(programming.status, 200, `${programmingStatus}: ${await responseError(programming)}`);
  }
  const programmed = sqlite.prepare("SELECT programming_status,verified_at,installed_at,writable_status,locked_at FROM nfc_units WHERE id=?").get(product.id);
  assert.equal(programmed.programming_status, "installed");
  assert.ok(programmed.verified_at);
  assert.ok(programmed.installed_at);
  assert.equal(programmed.writable_status, "writable", "the first validated batch must remain writable");
  assert.equal(programmed.locked_at, null);

  const freeze = await request(worker, env, "/api/profile/tags", { method: "POST", headers: ownerHeaders, body: { action: "freeze", unitId: product.id } });
  assert.equal(freeze.status, 200);
  const frozenTap = await tap(worker, env, product.url, "203.0.113.15");
  assert.equal(frozenTap.status, 200);
  assert.match(await frozenTap.text(), /temporarily frozen/i);
  const reactivate = await request(worker, env, "/api/profile/tags", { method: "POST", headers: ownerHeaders, body: { action: "activate", unitId: product.id } });
  assert.equal(reactivate.status, 200, await responseError(reactivate));
  const reactivatedTap = await tap(worker, env, product.url, "203.0.113.16");
  assert.ok([303, 307, 308].includes(reactivatedTap.status));
  assert.equal(new URL(reactivatedTap.headers.get("location"), ORIGIN).pathname, musicLocation.pathname);

  const eventCreate = await request(worker, env, "/api/admin/event-nfc", { method: "POST", headers: adminHeaders, body: {
    action: "create_event", eventCode: "DEMO26", eventName: "TapLex NFC QA Event", clientName: "TapLex QA", status: "active",
    startDate: new Date(Date.now() - 60_000).toISOString(), endDate: new Date(Date.now() + 86_400_000).toISOString(), defaultDestination: "/launch",
  } });
  assert.equal(eventCreate.status, 201, await responseError(eventCreate));
  const eventTag = await request(worker, env, "/api/admin/event-nfc", { method: "POST", headers: adminHeaders, body: {
    action: "create_tag", eventCode: "DEMO26", tagId: "A001", tagType: "vip", status: "active", destinationUrl: "/events/DEMO26/vip", nfcUid: "QA-INVENTORY-ONLY",
  } });
  assert.equal(eventTag.status, 201, await responseError(eventTag));
  const eventUrl = `${ORIGIN}/e/DEMO26/A001`;
  const eventTapOne = await tap(worker, env, eventUrl, "198.51.100.20");
  assert.equal(new URL(eventTapOne.headers.get("location"), ORIGIN).pathname, "/events/DEMO26/vip");
  await tap(worker, env, eventUrl, "198.51.100.20");
  assert.equal(sqlite.prepare("SELECT tap_count FROM event_nfc_tags WHERE event_code='DEMO26' AND tag_id='A001'").get().tap_count, 1);
  assert.equal(sqlite.prepare("SELECT COUNT(*) total FROM event_nfc_taps WHERE event_code='DEMO26' AND tag_id='A001'").get().total, 2);
  const eventPreview = await tap(worker, env, `${eventUrl}/preview`, "198.51.100.23");
  assert.equal(eventPreview.status, 200, `safe preview redirected to ${eventPreview.headers.get("location") || "unknown"}`);
  const eventPreviewHtml = await eventPreview.text();
  assert.match(eventPreviewHtml, /SAFE PREVIEW/i);
  assert.match(eventPreviewHtml, /without redirecting the browser or recording a tap/i);
  assert.equal(sqlite.prepare("SELECT tap_count FROM event_nfc_tags WHERE event_code='DEMO26' AND tag_id='A001'").get().tap_count, 1, "safe preview must not increment the primary tap count");
  assert.equal(sqlite.prepare("SELECT COUNT(*) total FROM event_nfc_taps WHERE event_code='DEMO26' AND tag_id='A001'").get().total, 2, "safe preview must not write an analytics event");
  const eventUpdate = await request(worker, env, "/api/admin/event-nfc", { method: "PATCH", headers: adminHeaders, body: { eventCode: "DEMO26", tagId: "A001", destinationUrl: "/order" } });
  assert.equal(eventUpdate.status, 200, await responseError(eventUpdate));
  const eventTapTwo = await tap(worker, env, eventUrl, "198.51.100.21");
  assert.equal(new URL(eventTapTwo.headers.get("location"), ORIGIN).pathname, "/order");
  assert.equal(eventUrl, `${ORIGIN}/e/DEMO26/A001`);
  const eventUnsafe = await request(worker, env, "/api/admin/event-nfc", { method: "PATCH", headers: adminHeaders, body: { eventCode: "DEMO26", tagId: "A001", destinationUrl: "https://192.168.1.10/private" } });
  assert.equal(eventUnsafe.status, 400);
  env.NFC_ALLOWED_DESTINATION_HOSTS = "booksy.com";
  const approvedBusinessLink = await request(worker, env, "/api/admin/event-nfc", { method: "PATCH", headers: adminHeaders, body: { eventCode: "DEMO26", tagId: "A001", destinationUrl: "https://booksy.com/en-us/" } });
  assert.equal(approvedBusinessLink.status, 200, await responseError(approvedBusinessLink));
  const approvedBusinessTap = await tap(worker, env, eventUrl, "198.51.100.24");
  assert.equal(new URL(approvedBusinessTap.headers.get("location"), ORIGIN).hostname, "booksy.com");
  const eventInactive = await request(worker, env, "/api/admin/event-nfc", { method: "PATCH", headers: adminHeaders, body: { eventCode: "DEMO26", tagId: "A001", status: "inactive" } });
  assert.equal(eventInactive.status, 200, await responseError(eventInactive));
  const unavailableEvent = await tap(worker, env, eventUrl, "198.51.100.22");
  assert.equal(unavailableEvent.status, 200);
  assert.match(await unavailableEvent.text(), /NFC Experience Unavailable/i);

  const malformed = await request(worker, env, "/t/not-a-valid-token", { headers: { accept: "text/html" } });
  assert.equal(malformed.status, 200);
  assert.match(await malformed.text(), /NFC Experience Unavailable/i);
  const healthUnauthorized = await request(worker, env, "/api/health/nfc");
  assert.equal(healthUnauthorized.status, 401);
  const health = await request(worker, env, "/api/health/nfc", { headers: adminHeaders });
  assert.equal(health.status, 200, await responseError(health));
  const healthBody = await health.json();
  assert.equal(healthBody.status, "ok");
  assert.deepEqual(healthBody.schema.missingTables, []);
  assert.deepEqual(healthBody.schema.missingColumns, []);

  const disable = await request(worker, env, "/api/profile/tags", { method: "POST", headers: ownerHeaders, body: { action: "disable", unitId: product.id } });
  assert.equal(disable.status, 200);
  const disabledTap = await tap(worker, env, product.url, "203.0.113.17");
  assert.equal(disabledTap.status, 200);
  assert.match(await disabledTap.text(), /disabled by its owner/i);
  const activateAfterDisable = await request(worker, env, "/api/profile/tags", { method: "POST", headers: ownerHeaders, body: { action: "activate", unitId: product.id } });
  assert.equal(activateAfterDisable.status, 200);
  const retire = await request(worker, env, "/api/admin/nfc", { method: "PATCH", headers: adminHeaders, body: { action: "set_status", unitId: product.id, status: "retired", confirmRetire: true } });
  assert.equal(retire.status, 200, await responseError(retire));
  const retiredTap = await tap(worker, env, product.url, "203.0.113.18");
  assert.equal(retiredTap.status, 200);
  assert.match(await retiredTap.text(), /has been retired/i);
  const reviveRetired = await request(worker, env, "/api/profile/tags", { method: "POST", headers: ownerHeaders, body: { action: "activate", unitId: product.id } });
  assert.equal(reviveRetired.status, 400);
  assert.equal(sqlite.prepare("SELECT status FROM nfc_units WHERE id=?").get(product.id).status, "retired");

  const ownerUserId = sqlite.prepare("SELECT id FROM taplex_users WHERE email='first@example.com'").get().id;
  sqlite.prepare(`INSERT INTO profile_contact_settings
    (profile_id,owner_user_id,enabled,title,description,show_last_name,show_how_we_met,show_message,show_email_consent,show_sms_consent,digest_frequency,consent_language_version)
    VALUES (?,?,1,'Stay Connected','Share your details securely.',1,1,1,1,1,'off','2026-08-28-v1')`).run(ownerProfile.id, ownerUserId);

  const contactHandle=sqlite.prepare("SELECT handle FROM profiles WHERE id=?").get(ownerProfile.id).handle;
  for (const headers of [{}, ownerHeaders, secondHeaders]) {
    const rendered=await request(worker,env,`/p/${contactHandle}`,{headers});assert.equal(rendered.status,200);
    const html=await rendered.text();assert.match(html,/Exchange contacts/);assert.match(html,/Save .* to phone/);assert.match(html,/public-join-list/);assert.match(html,/Join the list/);
  }
  const vcard=await request(worker,env,`/p/${contactHandle}/contact`);assert.equal(vcard.status,200);assert.match(vcard.headers.get("content-type"),/text\/vcard/);assert.match(await vcard.text(),/BEGIN:VCARD/);
  const contactView = await request(worker, env, "/api/public/profile-connections", { method: "POST", headers: publicWriteHeaders("203.0.113.30"), body: { action: "view", profileId: ownerProfile.id, source: "nfc" } });
  assert.equal(contactView.status, 200, await responseError(contactView));
  const missingMethod = await request(worker, env, "/api/public/profile-connections", { method: "POST", headers: publicWriteHeaders("203.0.113.31"), body: { action: "submit", profileId: ownerProfile.id, firstName: "No Method", source: "direct_profile" } });
  assert.equal(missingMethod.status, 400);
  const invalidEmail = await request(worker, env, "/api/public/profile-connections", { method: "POST", headers: publicWriteHeaders("203.0.113.32"), body: { action: "submit", profileId: ownerProfile.id, firstName: "Bad Email", email: "not-an-email", source: "social" } });
  assert.equal(invalidEmail.status, 400);

  const emailOnly = await request(worker, env, "/api/public/profile-connections", { method: "POST", headers: publicWriteHeaders("203.0.113.33"), body: { action: "submit", profileId: ownerProfile.id, firstName: "Email", lastName: "Only", email: "EMAIL.ONLY@Example.com", emailConsent: true, source: "nfc", howWeMet: "TapLex QA" } });
  assert.equal(emailOnly.status, 201, await responseError(emailOnly));
  const emailContact = await emailOnly.json();
  const phoneOnly = await request(worker, env, "/api/public/profile-connections", { method: "POST", headers: publicWriteHeaders("203.0.113.34"), body: { action: "submit", profileId: ownerProfile.id, firstName: "Phone", phone: "(555) 777-1212", smsConsent: true, source: "qr" } });
  assert.equal(phoneOnly.status, 201, await responseError(phoneOnly));
  assert.equal(sqlite.prepare("SELECT COUNT(*) total FROM profile_contacts WHERE profile_id=?").get(ownerProfile.id).total, 2);
  assert.deepEqual({ ...sqlite.prepare("SELECT normalized_email,email_consent FROM profile_contacts WHERE id=?").get(emailContact.contactId) }, { normalized_email: "email.only@example.com", email_consent: 1 });
  assert.equal(sqlite.prepare("SELECT source FROM profile_contacts WHERE normalized_phone='+15557771212'").get().source, "qr");

  const duplicate = await request(worker, env, "/api/public/profile-connections", { method: "POST", headers: publicWriteHeaders("203.0.113.35"), body: { action: "submit", profileId: ownerProfile.id, firstName: "Email", email: "email.only@example.com", phone: "555-100-2000", smsConsent: true, source: "social", message: "Second interaction" } });
  assert.equal(duplicate.status, 201, await responseError(duplicate));
  assert.equal((await duplicate.json()).duplicate, true);
  assert.equal(sqlite.prepare("SELECT COUNT(*) total FROM profile_contacts WHERE profile_id=?").get(ownerProfile.id).total, 2, "duplicate submission must not create another contact");
  assert.equal(sqlite.prepare("SELECT COUNT(*) total FROM profile_contact_interactions WHERE contact_id=?").get(emailContact.contactId).total, 2);

  const unsubscribe = await request(worker, env, "/api/profile-connections", { method: "PATCH", headers: ownerHeaders, body: { profileId: ownerProfile.id, id: emailContact.contactId, action: "unsubscribe_email" } });
  assert.equal(unsubscribe.status, 200, await responseError(unsubscribe));
  const resubmitWithoutConsent = await request(worker, env, "/api/public/profile-connections", { method: "POST", headers: publicWriteHeaders("203.0.113.36"), body: { action: "submit", profileId: ownerProfile.id, firstName: "Email", email: "email.only@example.com", emailConsent: false, source: "direct_profile" } });
  assert.equal(resubmitWithoutConsent.status, 201, await responseError(resubmitWithoutConsent));
  assert.equal(sqlite.prepare("SELECT email_consent FROM profile_contacts WHERE id=?").get(emailContact.contactId).email_consent, 0, "unchecked resubmission must preserve opt-out");
  const explicitResubscribe = await request(worker, env, "/api/public/profile-connections", { method: "POST", headers: publicWriteHeaders("203.0.113.37"), body: { action: "submit", profileId: ownerProfile.id, firstName: "Email", email: "email.only@example.com", emailConsent: true, source: "custom_link" } });
  assert.equal(explicitResubscribe.status, 201, await responseError(explicitResubscribe));
  assert.deepEqual({ ...sqlite.prepare("SELECT email_consent,email_unsubscribed_at FROM profile_contacts WHERE id=?").get(emailContact.contactId) }, { email_consent: 1, email_unsubscribed_at: null });
  assert.ok(sqlite.prepare("SELECT COUNT(*) total FROM profile_contact_consent_events WHERE contact_id=? AND channel='email'").get(emailContact.contactId).total >= 3);

  const ownerDashboard = await request(worker, env, `/api/profile-connections?profileId=${ownerProfile.id}`, { headers: ownerHeaders });
  assert.equal(ownerDashboard.status, 200, await responseError(ownerDashboard));
  assert.equal((await ownerDashboard.json()).contacts.length, 2);
  const crossProfile = await request(worker, env, `/api/profile-connections?profileId=${ownerProfile.id}`, { headers: attackerHeaders });
  assert.equal(crossProfile.status, 403);
  const adminDashboard = await request(worker, env, `/api/profile-connections?profileId=${ownerProfile.id}`, { headers: adminHeaders });
  assert.equal(adminDashboard.status, 200, await responseError(adminDashboard));
  const contactPage = await request(worker, env, `/my-connections?profileId=${ownerProfile.id}`, {headers:ownerHeaders});
  assert.equal(contactPage.status,200);assert.match(await contactPage.text(),/Download all contacts/);
  const exportResponse = await request(worker, env, `/api/profile-connections/export?profileId=${ownerProfile.id}&source=qr`, { headers: ownerHeaders });
  assert.equal(exportResponse.status, 200, await responseError(exportResponse));
  assert.match(exportResponse.headers.get("content-disposition")||"",/attachment/);
  assert.match(exportResponse.headers.get("content-type") ?? "", /^text\/csv/);
  const contactCsv = await exportResponse.text();
  assert.match(contactCsv, /"first name","last name","email","phone"/i);
  assert.match(contactCsv, /"Phone"/);
  assert.doesNotMatch(contactCsv, /email\.only@example\.com/);

  const spamBefore = sqlite.prepare("SELECT COUNT(*) total FROM profile_contacts WHERE profile_id=?").get(ownerProfile.id).total;
  const honeypot = await request(worker, env, "/api/public/profile-connections", { method: "POST", headers: publicWriteHeaders("203.0.113.38"), body: { action: "submit", profileId: ownerProfile.id, firstName: "Robot", email: "robot@example.com", website: "https://spam.invalid", source: "unknown" } });
  assert.equal(honeypot.status, 201);
  assert.equal(sqlite.prepare("SELECT COUNT(*) total FROM profile_contacts WHERE profile_id=?").get(ownerProfile.id).total, spamBefore);

  let limited;
  for (let attempt = 0; attempt < 9; attempt += 1) {
    limited = await request(worker, env, "/api/public/profile-connections", { method: "POST", headers: publicWriteHeaders("203.0.113.39"), body: { action: "submit", profileId: ownerProfile.id, firstName: "Rate Limit", source: "unknown" } });
  }
  assert.equal(limited.status, 429);

  sqlite.prepare("UPDATE profile_contact_settings SET digest_frequency='daily',last_digest_at='2026-08-01T00:00:00.000Z' WHERE profile_id=?").run(ownerProfile.id);
  env.RESEND_API_KEY = "re_test_profile_digest";
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => String(input).startsWith("https://api.resend.com/") ? new Response("provider unavailable", { status: 503 }) : originalFetch(input, init);
  try {
    const deliveryFailure = await request(worker, env, "/api/public/profile-connections", { method: "POST", headers: publicWriteHeaders("203.0.113.40"), body: { action: "submit", profileId: ownerProfile.id, firstName: "Digest", email: "digest@example.com", source: "nfc" } });
    assert.equal(deliveryFailure.status, 201, await responseError(deliveryFailure));
    assert.equal(sqlite.prepare("SELECT COUNT(*) total FROM profile_contacts WHERE normalized_email='digest@example.com'").get().total, 1, "email delivery failure must not block contact storage");
  } finally {
    globalThis.fetch = originalFetch;
    delete env.RESEND_API_KEY;
  }

  assert.ok(sqlite.prepare("SELECT COUNT(*) total FROM nfc_audit_logs WHERE unit_id=?").get(product.id).total >= 8);
  assert.equal(sqlite.prepare("SELECT COUNT(*) total FROM nfc_units WHERE serial_number='TLX-TEST-0001'").get().total, 1);
  {
  // Recovered membership commerce and unified Experiences exercise real Worker routes.
  // Current migration history is applied once by createD1Database.
  const postWorkspace=async(body)=>{const r=await request(worker,env,"/api/admin/experiences",{method:"POST",headers:adminHeaders,body});assert.equal(r.status,200,await responseError(r));return r.json()};
  const created=await postWorkspace({action:"save",profileId:ownerProfile.id,title:"Connected QA",subtitle:"Test client",experienceType:"event",content:{sections:[{id:"story",type:"about",title:"About",body:"Preserved content",url:"",enabled:true}]},status:"draft"});
  const xid=created.id,slug=created.experience.slug;
  assert.equal(sqlite.prepare("SELECT COUNT(*) n FROM experiences WHERE id=?").get(xid).n,1);
  const redirectExperience=await postWorkspace({action:"save",title:"Destination QA",experienceType:"link",status:"published",content:{destinationMode:"page",primaryCtaUrl:"",website:"",sections:[]}});
  const redirectId=redirectExperience.id,redirectSlug=redirectExperience.experience.slug;
  assert.equal((await request(worker,env,"/x/"+redirectSlug)).status,200);
  for(const destinationUrl of ["https://example.com/first","https://example.com/updated"]){
    await postWorkspace({action:"save",...redirectExperience.experience,id:redirectId,status:"published",content:{destinationMode:"external",destinationUrl}});
    const response=await request(worker,env,"/x/"+redirectSlug);assert.equal(response.status,307);assert.equal(response.headers.get("location"),destinationUrl);
  }
  const invalidLink=await request(worker,env,"/api/admin/experiences",{method:"POST",headers:adminHeaders,body:{action:"save",...redirectExperience.experience,id:redirectId,content:{website:"not a link"}}});
  assert.equal(invalidLink.status,400);assert.match((await invalidLink.json()).error,/Website URL/);
  assert.equal(JSON.parse(sqlite.prepare("SELECT content_json FROM experiences WHERE id=?").get(redirectId).content_json).destinationUrl,"https://example.com/updated");
  assert.equal(sqlite.prepare("SELECT COUNT(*) n FROM experiences WHERE id=?").get(redirectId).n,1);
  const founderEditor=await request(worker,env,"/dashboard/experiences",{headers:adminHeaders});assert.equal(founderEditor.status,307);assert.equal(new URL(founderEditor.headers.get("location"),"https://taplex.co").pathname,"/admin/experiences");
  const deniedEdit=await request(worker,env,"/api/experiences",{method:"POST",headers:attackerHeaders,body:{id:xid,title:"Hacked"}});assert.equal(deniedEdit.status,400);
  const autoEvent=await postWorkspace({action:"create_event",id:redirectId});assert.match(autoEvent.eventCode,/^DESTINATIONQA[0-9]{2}$/);
  const eventCreated=await postWorkspace({action:"create_event",id:xid,eventCode:"UNIFIED26"});
  assert.equal(eventCreated.eventCode,"UNIFIED26");
  const batchForExperience=await request(worker,env,"/api/admin/nfc",{method:"POST",headers:adminHeaders,body:{experienceId:xid,eventCode:"UNIFIED26",productType:"NFC Wristband",sku:"QA",batchNumber:"EXPERIENCE",quantity:2,status:"unclaimed"}});
  assert.equal(batchForExperience.status,201,await responseError(batchForExperience));const linkedBatch=await batchForExperience.json();
  assert.equal(sqlite.prepare("SELECT COUNT(*) n FROM experience_connections WHERE experience_id=? AND unit_id IS NOT NULL AND event_id IS NOT NULL").get(xid).n,2);
  const scopedInventory=await request(worker,env,"/api/admin/nfc?experienceId="+xid,{headers:adminHeaders});assert.equal((await scopedInventory.json()).units.length,2);
  const linkedUnit=linkedBatch.units[0],linkedToken=new URL(linkedUnit.url).pathname.split("/").pop();
  assert.equal(linkedUnit.claimCode,"");
  const linkedTap=await request(worker,env,"/t/"+linkedToken);assert.equal(linkedTap.status,307);assert.equal(new URL(linkedTap.headers.get("location"),"https://taplex.co").pathname,"/x/"+slug);
  const linkedState=sqlite.prepare("SELECT u.status,u.owner_user_id,d.internal_path,d.experience_type FROM nfc_units u JOIN nfc_destinations d ON d.id=u.destination_id WHERE u.id=?").get(linkedUnit.id);
  assert.equal(linkedState.status,"active");assert.equal(linkedState.owner_user_id,ownerUserId);assert.equal(linkedState.internal_path,"/x/"+slug);assert.equal(linkedState.experience_type,"experience");
  const repeatBatch=await request(worker,env,"/api/admin/nfc",{method:"POST",headers:adminHeaders,body:{experienceId:xid,eventCode:"UNIFIED26",productType:"NFC Wristband",sku:"QA",batchNumber:"EXPERIENCE",quantity:2}});assert.equal(repeatBatch.status,400);
  assert.equal(sqlite.prepare("SELECT COUNT(*) n FROM experience_connections WHERE experience_id=? AND unit_id IS NOT NULL").get(xid).n,2);
  const membershipCreated=await postWorkspace({action:"create_membership",id:xid});
  const programId=membershipCreated.programId;
  const setup=async(body)=>{const r=await request(worker,env,"/api/admin/membership-setup",{method:"POST",headers:adminHeaders,body:{programId,...body}});assert.equal(r.status,200,await responseError(r));return r.json()};
  const tier=await setup({action:"save_tier",name:"Gold",price:50,billingType:"one_time",physicalProduct:"digital",perks:"Event entry"});
  const tierRow=sqlite.prepare("SELECT product_id FROM membership_tiers WHERE id=?").get(tier.id);assert.ok(tierRow.product_id);
  assert.equal(sqlite.prepare("SELECT profile_id FROM products WHERE id=?").get(tierRow.product_id).profile_id,ownerProfile.id);
  await setup({action:"save_tier",tierId:tier.id,name:"Gold",price:75,billingType:"monthly",physicalProduct:"digital",perks:"Event entry",status:"available"});
  assert.equal(sqlite.prepare("SELECT product_id FROM membership_tiers WHERE id=?").get(tier.id).product_id,tierRow.product_id);
  assert.equal(sqlite.prepare("SELECT price_cents FROM products WHERE id=?").get(tierRow.product_id).price_cents,7500);
  const membershipSlug=sqlite.prepare("SELECT slug FROM membership_programs WHERE id=?").get(programId).slug;
  const membershipDetails={action:"save_program",name:"Connected QA Membership",brandName:"Test client",sellerProfileId:ownerProfile.id,status:"active",visibility:"private"};
  await setup(membershipDetails);
  assert.equal((await request(worker,env,"/m/"+membershipSlug)).status,404);
  assert.equal((await request(worker,env,"/m/"+membershipSlug+"?preview=1",{headers:adminHeaders})).status,200);
  await setup({...membershipDetails,visibility:"public"});
  assert.equal((await request(worker,env,"/m/"+membershipSlug)).status,200);
  assert.equal(sqlite.prepare("SELECT COUNT(*) n FROM membership_programs WHERE id=?").get(programId).n,1);
  const createRoute=await request(worker,env,"/admin/create",{headers:adminHeaders});assert.equal(createRoute.status,307);assert.equal(new URL(createRoute.headers.get("location"),"https://taplex.co").searchParams.get("create"),"1");
  const unauthorisedPreview=await request(worker,env,"/m/"+membershipSlug+"?preview=1",{headers:attackerHeaders});assert.doesNotMatch(await unauthorisedPreview.text(),/OWNER PREVIEW/);
  const membershipDirectory=await request(worker,env,"/api/admin/experiences",{headers:adminHeaders});const directory=await membershipDirectory.json();assert.ok(directory.batches.some(b=>b.batch_number==="EXPERIENCE"));assert.ok(directory.programs.some(p=>p.id===programId));assert.ok(directory.membershipConnections.some(c=>c.program_id===programId&&c.experience_id===xid));
  const oldMembershipLink=await request(worker,env,"/admin/memberships?program="+programId,{headers:adminHeaders});assert.equal(oldMembershipLink.status,307);assert.equal(new URL(oldMembershipLink.headers.get("location"),"https://taplex.co").searchParams.get("membership"),programId);
  const eventId=sqlite.prepare("SELECT id FROM event_nfc_events WHERE event_code='UNIFIED26'").get().id;
  await setup({action:"link_event",tierId:tier.id,eventId,entryType:"vip"});
  await setup({action:"link_event",tierId:tier.id,eventId,entryType:"vip"});
  assert.equal(sqlite.prepare("SELECT COUNT(*) n FROM membership_event_access WHERE program_id=?").get(programId).n,1);
  await postWorkspace({action:"status",id:xid,status:"published"});
  await postWorkspace({action:"event_status",id:xid,eventId,status:"active"});
  const tagged=await postWorkspace({action:"save_tag",id:xid,eventCode:"UNIFIED26",tagId:"GOLD1"});
  assert.equal(tagged.resolverUrl,"https://taplex.co/e/UNIFIED26/GOLD1");
  const savedTag=sqlite.prepare("SELECT id FROM event_nfc_tags WHERE event_code='UNIFIED26' AND tag_id='GOLD1'").get().id;
  const retagged=await postWorkspace({action:"save_tag",id:xid,eventCode:"UNIFIED26",tagId:"GOLD1",destinationUrl:"/launch"});
  assert.equal(retagged.resolverUrl,tagged.resolverUrl);assert.equal(sqlite.prepare("SELECT id FROM event_nfc_tags WHERE event_code='UNIFIED26' AND tag_id='GOLD1'").get().id,savedTag);
  const redirectResponse=await request(worker,env,"/e/UNIFIED26/GOLD1",{headers:publicWriteHeaders("203.0.113.99")});assert.ok([200,307].includes(redirectResponse.status));assert.match(redirectResponse.headers.get("location")||await redirectResponse.text(),/launch/);
  const page=await request(worker,env,"/x/"+slug);assert.equal(page.status,200);assert.match(await page.text(),/Preserved content/);
  const workspace=await request(worker,env,"/api/admin/experiences?id="+xid,{headers:adminHeaders});assert.equal(workspace.status,200);assert.ok((await workspace.json()).connections.length>=3);
  const cloned=await postWorkspace({action:"duplicate",id:xid});assert.notEqual(cloned.id,xid);assert.equal(sqlite.prepare("SELECT COUNT(*) n FROM experience_connections WHERE experience_id=? AND tag_id IS NOT NULL").get(cloned.id).n,0);
  await postWorkspace({action:"save",...created.experience,id:xid,visibility:"private",status:"published"});
  const hiddenPage=await request(worker,env,"/x/"+slug);assert.equal(hiddenPage.status,404);
  const ownerPreview=await request(worker,env,"/x/"+slug+"?preview=1",{headers:adminHeaders});assert.equal(ownerPreview.status,200);
  const noAdminExperiences=await request(worker,env,"/api/admin/experiences",{headers:attackerHeaders});assert.equal(noAdminExperiences.status,403);
  await setup({action:"save_program",name:"QA Membership",brandName:"QA Client",sellerProfileId:ownerProfile.id,status:"active"});
  const memberId=randomUUID();sqlite.prepare("INSERT INTO memberships(id,program_id,tier_id,member_name,email,status) VALUES(?,?,?,?,?,'active')").run(memberId,programId,tier.id,"Test member","member@example.com");
  await setup({action:"assign_member_tag",memberId,eventCode:"UNIFIED26",tagId:"GOLD1"});
  const entry=await setup({action:"check_entry",eventCode:"UNIFIED26",tagId:"GOLD1"});assert.match(entry.message,/Entry granted/);
  const repeatEntry=await request(worker,env,"/api/admin/membership-setup",{method:"POST",headers:adminHeaders,body:{action:"check_entry",programId,eventCode:"UNIFIED26",tagId:"GOLD1"}});assert.equal(repeatEntry.status,400);
  await setup({action:"link_content",experienceId:xid,tierId:tier.id});
  const entitled=await request(worker,env,"/x/"+slug,{headers:authHeaders("member@example.com","Member")});assert.equal(entitled.status,200);
  sqlite.prepare("UPDATE memberships SET status='suspended' WHERE id=?").run(memberId);
  const suspended=await request(worker,env,"/x/"+slug,{headers:authHeaders("member@example.com","Member")});assert.equal(suspended.status,404);
  await postWorkspace({action:"connect_contact",id:xid});assert.equal(sqlite.prepare("SELECT enabled FROM profile_contact_settings WHERE profile_id=?").get(ownerProfile.id).enabled,1);
  const assetCreated=await postWorkspace({action:"create_booking",id:xid,hourlyRate:20,timezone:"America/Los_Angeles",startTime:"09:00",endTime:"17:00"});assert.equal(assetCreated.id,xid);
  const asset=sqlite.prepare("SELECT slug FROM bookable_assets WHERE experience_id=?").get(xid);
  const draftAvailability=await request(worker,env,"/api/public/assets/"+asset.slug+"/availability?date=2030-01-07");assert.equal(draftAvailability.status,404);
  await postWorkspace({action:"status",id:xid,status:"published"});
  const availability=await request(worker,env,"/api/public/assets/"+asset.slug+"/availability?date=2030-01-07");assert.equal(availability.status,200,await responseError(availability));
  const available=await availability.json();assert.ok(available.slots.includes("2030-01-07T17:00:00.000Z"),"9 AM LA becomes 17:00 UTC in winter");
  // Stripe is mocked only at the network edge, while checkout and signed webhook handlers run normally.
  sqlite.prepare("UPDATE profiles SET published=1,stripe_connected_account_id='acct_test_seller',stripe_payouts_status='active' WHERE id=?").run(ownerProfile.id);
  let stripeRequest="";const savedFetch=globalThis.fetch;
  globalThis.fetch=async(input,init)=>{if(String(input).includes("api.stripe.com/v1/checkout/sessions")){stripeRequest=String(init.body);return Response.json({id:"cs_test_membership",object:"checkout.session",url:"https://checkout.stripe.com/c/pay/cs_test_membership"})}if(String(input).includes("api.stripe.com/v1/subscriptions/"))return Response.json({id:"sub_test_membership",status:"active",items:{data:[{current_period_end:Math.floor(Date.now()/1000)+86400}]}});return savedFetch(input,init)};
  try{
   const checkout=await request(worker,env,"/api/memberships/checkout",{method:"POST",headers:authHeaders("buyer@example.com","Buyer"),body:{tierId:tier.id,acceptTerms:true}});assert.equal(checkout.status,200,await responseError(checkout));
   assert.match(stripeRequest,/mode=subscription/);assert.match(stripeRequest,/unit_amount.*7500/);
   const sale=sqlite.prepare("SELECT id FROM membership_sales WHERE session_id='cs_test_membership'").get();assert.ok(sale);
   const payload=JSON.stringify({id:"evt_membership_paid",object:"event",type:"checkout.session.completed",data:{object:{id:"cs_test_membership",object:"checkout.session",payment_status:"paid",amount_total:7500,customer:"cus_test_member",subscription:"sub_test_membership",metadata:{source:"taplex-membership",membershipSaleId:sale.id,programId,tierId:tier.id}}}});
   const timestamp=Math.floor(Date.now()/1000),signature=createHmac("sha256",env.STRIPE_WEBHOOK_SECRET).update(timestamp+"."+payload).digest("hex");
   for(let i=0;i<2;i++){const r=await worker.fetch(new Request(ORIGIN+"/api/stripe/webhook",{method:"POST",headers:{"stripe-signature":`t=${timestamp},v1=${signature}`},body:payload}),env,context);assert.equal(r.status,200,await responseError(r));}
   assert.equal(sqlite.prepare("SELECT COUNT(*) n FROM memberships WHERE id=? AND status='active'").get(sale.id).n,1);
  }finally{globalThis.fetch=savedFetch}
  // Query-level isolation: known official bands remain; unknown and client products are excluded.
  assert.equal(sqlite.prepare("SELECT COUNT(*) n FROM products WHERE active=1 AND (store_scope='taplex' OR id IN ('7d5177a8-6f10-4aa9-8c25-5f4f4c1a0101','7d5177a8-6f10-4aa9-8c25-5f4f4c1a0102','7d5177a8-6f10-4aa9-8c25-5f4f4c1a0103','7d5177a8-6f10-4aa9-8c25-5f4f4c1a0104','7d5177a8-6f10-4aa9-8c25-5f4f4c1a0105'))").get().n,5);
  }
  sqlite.close();
});

test("unified projects retain identities, isolate stores, stage publishing, and guard lifecycle actions", async () => {
 const worker=await loadWorker(),{database,sqlite}=createD1Database();
 const env={DB:database,ADMIN_EMAIL:"admin@taplex.co",ASSETS:{fetch:async()=>new Response("",{status:404})}};
 const headers=authHeaders("admin@taplex.co","Admin");
 const call=body=>request(worker,env,"/api/admin/experiences",{method:"POST",headers,body});
 assert.equal((await request(worker,env,"/api/admin/experiences")).status,401);
 assert.equal((await request(worker,env,"/api/admin/experiences",{headers:authHeaders("other@example.com","Other")})).status,403);
 const creationKey=randomUUID(),body={action:"save",creationKey,title:"Unified QA",subtitle:"Client A",ownerEmail:"client-a@example.com",status:"draft",content:{destinationMode:"page",sections:[]}};
 const first=await call(body);assert.equal(first.status,200,await responseError(first));const {id,experience}=await first.json();
 const retry=await call(body);assert.equal(retry.status,200,await responseError(retry));assert.equal((await retry.json()).id,id);
 assert.equal(sqlite.prepare("SELECT COUNT(*) n FROM experiences WHERE title='Unified QA'").get().n,1);
 assert.equal((await call({id,action:"create_store"})).status,200);
 const createdProduct=await call({id,action:"create_product",name:"Client A item",price:"40"});assert.equal(createdProduct.status,200,await responseError(createdProduct));
 const product=sqlite.prepare("SELECT * FROM products WHERE name='Client A item'").get();assert.equal(product.active,0);assert.equal(product.store_scope,"client");
 const other=await call({...body,creationKey:randomUUID(),title:"Client B",ownerEmail:"client-b@example.com"});const second=await other.json();
 const cross=await call({id:second.id,action:"connect",kind:"product",targetId:product.id});assert.equal(cross.status,400);
 const publish=await call({...experience,id,action:"save",status:"published"});assert.equal(publish.status,200,await responseError(publish));
 const publishedAt=sqlite.prepare("SELECT published_at FROM experiences WHERE id=?").get(id).published_at;
 assert.equal(sqlite.prepare("SELECT active FROM products WHERE id=?").get(product.id).active,1);
 assert.equal((await call({...experience,id,action:"save",status:"published",title:"Updated QA"})).status,200);
 assert.equal(sqlite.prepare("SELECT slug FROM experiences WHERE id=?").get(id).slug,experience.slug);
 assert.equal(sqlite.prepare("SELECT published_at FROM experiences WHERE id=?").get(id).published_at,publishedAt);
 const overlap=await call({...experience,id,action:"save",content:{destinationMode:"page",projectSchedules:[{id:"one",startAt:"2030-01-01T00:00:00Z",endAt:"2030-01-03T00:00:00Z",destination:"/order"},{id:"two",startAt:"2030-01-02T00:00:00Z",endAt:"2030-01-04T00:00:00Z",destination:"/launch"}]}});assert.equal(overlap.status,400);
 const activeSchedule={id:"now",name:"Live window",startAt:new Date(Date.now()-60000).toISOString(),endAt:new Date(Date.now()+60000).toISOString(),destination:"/order",enabled:true};
 assert.equal((await call({...experience,id,action:"save",status:"published",content:{destinationMode:"page",projectSchedules:[activeSchedule]}})).status,200);
 const resolved=await request(worker,env,"/x/"+experience.slug);assert.equal(resolved.status,307);assert.equal(new URL(resolved.headers.get("location"),ORIGIN).pathname,"/order");
 assert.equal((await call({id,action:"status",status:"archived"})).status,200);
 assert.equal((await call({id,action:"delete",confirmation:experience.title})).status,400);
 const review=await request(worker,env,"/api/admin/experiences?id="+id,{headers});assert.equal(review.status,200,await responseError(review));assert.ok((await review.json()).review.dependencies.length);
 assert.equal((await call({id,action:"status",status:"draft"})).status,200);
 assert.equal((await call({id,action:"resource",kind:"product",resourceId:product.id,operation:"archive"})).status,200);
 assert.equal(sqlite.prepare("SELECT archived FROM products WHERE id=?").get(product.id).archived,1);
 assert.equal((await call({id,action:"resource",kind:"product",resourceId:product.id,operation:"restore"})).status,200);
 assert.equal(sqlite.prepare("SELECT active FROM products WHERE id=?").get(product.id).active,0);
 assert.equal((await call({id,action:"resource",kind:"product",resourceId:product.id,operation:"archive"})).status,200);
 const removed=await call({id,action:"resource",kind:"product",resourceId:product.id,operation:"delete",confirmation:product.name});assert.equal(removed.status,200,await responseError(removed));
 assert.equal(sqlite.prepare("SELECT id FROM products WHERE id=?").get(product.id),undefined);
 const archived=await call({id:second.id,action:"status",status:"archived"});assert.equal(archived.status,200);
 assert.equal((await call({id:second.id,action:"delete",confirmation:"Client B"})).status,200);
 const booking=await call({id,action:"create_booking",hourlyRate:"40"});assert.equal(booking.status,200,await responseError(booking));
 const asset=sqlite.prepare("SELECT * FROM bookable_assets WHERE experience_id=?").get(id);assert.equal(asset.status,"draft");
 const copied=await call({id,action:"resource",kind:"booking",resourceId:asset.id,operation:"duplicate"});assert.equal(copied.status,200,await responseError(copied));
 assert.equal(sqlite.prepare("SELECT COUNT(*) n FROM bookable_assets WHERE experience_id=? AND status='draft'").get(id).n,2);
 assert.equal((await call({id,action:"status",status:"published"})).status,200);
 assert.equal(sqlite.prepare("SELECT COUNT(*) n FROM bookable_assets WHERE experience_id=? AND status='available'").get(id).n,2);
 assert.equal((await call({id,action:"create_event",eventCode:"UNIFIEDQA"})).status,200);
 const event=sqlite.prepare("SELECT * FROM event_nfc_events WHERE event_code='UNIFIEDQA'").get();
 const eventCopy=await call({id,action:"resource",kind:"event",resourceId:event.id,operation:"duplicate"});assert.equal(eventCopy.status,200,await responseError(eventCopy));
 assert.equal(sqlite.prepare("SELECT event_code FROM event_nfc_events WHERE id=?").get(event.id).event_code,"UNIFIEDQA");
 assert.equal(sqlite.prepare("SELECT COUNT(*) n FROM event_nfc_tags WHERE event_id=?").get(event.id).n,0);
 const cleanupId=randomUUID();sqlite.prepare("INSERT INTO membership_programs(id,slug,name,brand_name) VALUES(?,?,?,?)").run(cleanupId,'cleanup-'+cleanupId,'Cleanup membership','QA');
 const cleanup={action:'manage_resource',kind:'membership',resourceId:cleanupId};
 assert.equal((await request(worker,env,'/api/admin/experiences',{method:'POST',headers:authHeaders('other@example.com','Other'),body:{...cleanup,operation:'archive'}})).status,403);
 assert.equal((await call({...cleanup,operation:'delete',confirmation:'Cleanup membership'})).status,400);
 assert.equal((await call({...cleanup,operation:'archive'})).status,200);
 assert.equal(sqlite.prepare('SELECT status FROM membership_programs WHERE id=?').get(cleanupId).status,'inactive');
 assert.equal((await call({...cleanup,operation:'restore'})).status,200);
 assert.equal((await call({...cleanup,operation:'archive'})).status,200);
 const inspection=await call({...cleanup,operation:'inspect'});assert.deepEqual((await inspection.json()).resourceDependencies,[]);
 assert.equal((await call({...cleanup,operation:'delete',confirmation:'wrong name'})).status,400);
 assert.equal((await call({...cleanup,operation:'delete',confirmation:'Cleanup membership'})).status,200);
 assert.equal(sqlite.prepare('SELECT id FROM membership_programs WHERE id=?').get(cleanupId),undefined);
 const cleanupPage=await request(worker,env,'/admin/manage',{headers});assert.equal(cleanupPage.status,200);assert.match(await cleanupPage.text(),/Edit &amp; clean up/);

 sqlite.close();
});

async function loadWorker() {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("nfc-test", randomUUID());
  return (await import(workerUrl.href)).default;
}

function createD1Database() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys=ON");
  const journal = JSON.parse(readFileSync(new URL("../drizzle/meta/_journal.json", import.meta.url), "utf8"));
  for (const entry of journal.entries) applyMigration(sqlite, entry.tag);
  class Prepared {
    constructor(sql, values = []) { this.sql = sql; this.values = values; }
    bind(...values) { return new Prepared(this.sql, values.map(sqliteValue)); }
    async first() { return this.firstSync(); }
    firstSync() { return sqlite.prepare(this.sql).get(...this.values) ?? null; }
    async all() { return { success: true, results: sqlite.prepare(this.sql).all(...this.values), meta: {} }; }
    async run() { return this.runSync(); }
    runSync() {
      const result = sqlite.prepare(this.sql).run(...this.values);
      return { success: true, meta: { changes: Number(result.changes), last_row_id: Number(result.lastInsertRowid), duration: 0 } };
    }
  }
  const database = {
    prepare(sql) { return new Prepared(sql); },
    async batch(statements) {
      sqlite.exec("BEGIN IMMEDIATE");
      try {
        const results = statements.map((statement) => statement.runSync());
        sqlite.exec("COMMIT");
        return results;
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    },
  };
  return { database, sqlite };
}

function sqliteValue(value) {
  if (value === undefined || value === null) return null;
  if (typeof value === "boolean") return value ? 1 : 0;
  return value;
}

async function request(worker, env, path, options = {}) {
  const headers = new Headers(options.headers || {});
  let body;
  if (options.body !== undefined) {
    headers.set("content-type", "application/json");
    body = JSON.stringify(options.body);
  }
  const background = [];
  const response = await worker.fetch(new Request(new URL(path, ORIGIN), { method: options.method || "GET", headers, body }), env,
    { ...context, waitUntil(task) { background.push(task); } });
  // Model Workers completing waitUntil tasks before checking persisted analytics.
  await Promise.all(background);
  return response;
}

function authHeaders(email, name) {
  return {
    accept: "application/json",
    origin: ORIGIN,
    "sec-fetch-site": "same-origin",
    "oai-authenticated-user-email": email,
    "oai-authenticated-user-full-name": encodeURIComponent(name),
    "oai-authenticated-user-full-name-encoding": "percent-encoded-utf-8",
  };
}

function publicWriteHeaders(ip) {
  return { accept: "application/json", origin: ORIGIN, "sec-fetch-site": "same-origin", "user-agent": "Mozilla/5.0 (iPhone) AppleWebKit/605.1.15 Safari/605.1.15", "cf-connecting-ip": ip };
}

async function createProfile(worker, env, headers, sqlite) {
  const response = await request(worker, env, "/api/profile", { headers });
  assert.equal(response.status, 200, await responseError(response));
  const data = await response.json();
  sqlite.prepare("UPDATE profiles SET published=1 WHERE id=?").run(data.profile.id);
  return data.profile;
}

function tap(worker, env, url, ip) {
  return request(worker, env, new URL(url).pathname + new URL(url).search, { headers: {
    accept: "text/html", "user-agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile Safari/604.1",
    "cf-connecting-ip": ip, referer: "https://taplex.co/launch",
  } });
}

async function responseError(response) {
  if (response.ok) return "";
  try { return JSON.stringify(await response.clone().json()); } catch { return await response.clone().text(); }
}

function applyMigration(sqlite, tag) {
  const sql = readFileSync(new URL(`../drizzle/${tag}.sql`, import.meta.url), "utf8");
  const statements = sql.split("--> statement-breakpoint").map((statement) => statement.trim()).filter(Boolean);
  sqlite.exec("BEGIN");
  try {
    for (const statement of statements) sqlite.exec(statement);
    sqlite.exec("COMMIT");
  } catch (error) {
    sqlite.exec("ROLLBACK");
    throw new Error(`${tag}: ${error.message}`, { cause: error });
  }
}

function legacyNfcDatabase() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(`
    PRAGMA foreign_keys=OFF;
    CREATE TABLE taplex_users (id TEXT PRIMARY KEY,email TEXT NOT NULL,display_name TEXT NOT NULL);
    CREATE TABLE profiles (id TEXT PRIMARY KEY,owner_email TEXT NOT NULL,handle TEXT NOT NULL,published INTEGER NOT NULL);
    INSERT INTO taplex_users VALUES ('legacy-user','legacy@example.com','Legacy Owner');
    INSERT INTO profiles VALUES ('legacy-profile','legacy@example.com','legacy-owner',1);
    CREATE TABLE nfc_batches (id TEXT PRIMARY KEY,batch_number TEXT NOT NULL,product_type TEXT NOT NULL,color TEXT DEFAULT '' NOT NULL,sku TEXT NOT NULL,quantity INTEGER NOT NULL,created_by_email TEXT NOT NULL,created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL);
    CREATE UNIQUE INDEX nfc_batches_number_unique ON nfc_batches(batch_number);
    INSERT INTO nfc_batches VALUES ('legacy-batch','LEGACY','NFC Card','Black','TLX',1,'admin@taplex.co','2026-01-01T00:00:00.000Z');
    CREATE TABLE nfc_units (id TEXT PRIMARY KEY,batch_id TEXT NOT NULL,serial_number TEXT NOT NULL,slug_hash TEXT NOT NULL,status TEXT DEFAULT 'unclaimed' NOT NULL,status_before_freeze TEXT,owner_user_id TEXT,profile_id TEXT,order_id TEXT,purchaser_email TEXT,replacement_for_id TEXT,replaced_by_id TEXT,claimed_at TEXT,activated_at TEXT,last_tapped_at TEXT,tap_count INTEGER DEFAULT 0 NOT NULL,created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,updated_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL);
    CREATE UNIQUE INDEX nfc_units_serial_unique ON nfc_units(serial_number);
    CREATE UNIQUE INDEX nfc_units_slug_hash_unique ON nfc_units(slug_hash);
    INSERT INTO nfc_units VALUES ('legacy-unit','legacy-batch','TLX-LEGACY-0001','legacy-public-hash','active',NULL,'legacy-user','legacy-profile',NULL,NULL,NULL,NULL,'2026-01-02T00:00:00.000Z','2026-01-02T00:00:00.000Z','2026-01-03T00:00:00.000Z',7,'2026-01-01T00:00:00.000Z','2026-01-03T00:00:00.000Z');
    CREATE TABLE nfc_tap_events (id TEXT PRIMARY KEY,unit_id TEXT NOT NULL,event_minute TEXT NOT NULL,visitor_hash TEXT NOT NULL,referrer_host TEXT DEFAULT '' NOT NULL,device_class TEXT DEFAULT 'other' NOT NULL,created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL);
    CREATE UNIQUE INDEX nfc_tap_events_dedupe_unique ON nfc_tap_events(unit_id,event_minute,visitor_hash);
    INSERT INTO nfc_tap_events VALUES ('legacy-tap','legacy-unit','2026-01-03T00:00','visitor-hash','','mobile','2026-01-03T00:00:01.000Z');
    CREATE TABLE nfc_transfers (id TEXT PRIMARY KEY,unit_id TEXT NOT NULL,initiated_by_email TEXT NOT NULL,recipient_email TEXT NOT NULL,token_hash TEXT NOT NULL,status TEXT DEFAULT 'pending' NOT NULL,expires_at TEXT NOT NULL,accepted_at TEXT,created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL);
    CREATE TABLE nfc_audit_logs (id TEXT PRIMARY KEY,unit_id TEXT,batch_id TEXT,actor_email TEXT NOT NULL,action TEXT NOT NULL,metadata_json TEXT DEFAULT '{}' NOT NULL,request_hash TEXT DEFAULT '' NOT NULL,created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL);
    CREATE TABLE event_nfc_events (id TEXT PRIMARY KEY,event_code TEXT NOT NULL,event_name TEXT NOT NULL,client_name TEXT NOT NULL,status TEXT DEFAULT 'active' NOT NULL,start_date TEXT,end_date TEXT,default_destination TEXT NOT NULL,created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,updated_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL);
    CREATE UNIQUE INDEX event_nfc_events_code_unique ON event_nfc_events(event_code);
    CREATE TABLE event_nfc_tags (id TEXT PRIMARY KEY,event_id TEXT NOT NULL,event_code TEXT NOT NULL,tag_id TEXT NOT NULL,tag_type TEXT DEFAULT 'attendee' NOT NULL,status TEXT DEFAULT 'active' NOT NULL,destination_url TEXT,nfc_uid TEXT,tap_count INTEGER DEFAULT 0 NOT NULL,last_tapped_at TEXT,created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,updated_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL);
    CREATE UNIQUE INDEX event_nfc_tags_event_tag_unique ON event_nfc_tags(event_code,tag_id);
    CREATE TABLE event_nfc_taps (id TEXT PRIMARY KEY,event_id TEXT NOT NULL,event_code TEXT NOT NULL,tag_id TEXT NOT NULL,tag_type TEXT NOT NULL,timestamp TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,destination TEXT NOT NULL,user_agent_category TEXT DEFAULT 'other' NOT NULL,referrer TEXT DEFAULT '' NOT NULL,visitor_hash TEXT NOT NULL,dedupe_minute TEXT NOT NULL);
    CREATE UNIQUE INDEX event_nfc_taps_dedupe_unique ON event_nfc_taps(event_code,tag_id,visitor_hash,dedupe_minute);
    INSERT INTO event_nfc_events VALUES ('legacy-event','LEGACY26','Legacy Event','Legacy Client','active',NULL,NULL,'/launch','2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z');
    INSERT INTO event_nfc_tags VALUES ('legacy-event-tag','legacy-event','LEGACY26','A001','vip','active','/launch',NULL,3,'2026-01-03T00:00:00.000Z','2026-01-01T00:00:00.000Z','2026-01-03T00:00:00.000Z');
    INSERT INTO event_nfc_taps VALUES ('legacy-event-tap','legacy-event','LEGACY26','A001','vip','2026-01-03T00:00:00.000Z','/launch','mobile','','event-visitor','2026-01-03T00:00');
  `);
  return sqlite;
}


test("TapLex Secure uses NXP SDM, atomic freshness, existing resolver and protected admin", async () => {
 const worker=await loadWorker(),{database,sqlite}=createD1Database();
 const env={ASSETS:{fetch:async()=>new Response("Not found",{status:404})},DB:database,ADMIN_EMAIL:"admin@taplex.co",TAP_ANALYTICS_SALT:"secure-test-salt-with-sufficient-entropy",NFC_ALLOWED_DESTINATION_HOSTS:"example.com",NFC_MEDIA_ALLOWED_HOSTS:"media.example.com",TAPLEX_SECURE_PROVIDER_URL:"https://provider.test/",TAPLEX_SECURE_PROVIDER_TOKEN:"provider-test-authorization-reference-only"};
 const admin=authHeaders("admin@taplex.co","Admin"),owner=authHeaders("secure-owner@example.com","Secure Owner");
 const zero=Buffer.alloc(16),uid=Buffer.from("04DE5F1EACC040","hex"),uidHash=createHash("sha256").update(uid).digest("hex");
 function encrypt(key,block){const c=createCipheriv("aes-128-ecb",key,null);c.setAutoPadding(false);return Buffer.concat([c.update(block),c.final()]);}
 const aes={encryptRead:b=>encrypt(zero,b),encryptSession:(k,b)=>encrypt(k,b),decryptMeta:b=>{const c=createDecipheriv("aes-128-cbc",zero,zero);c.setAutoPadding(false);return Buffer.concat([c.update(b),c.final()]);}};
 async function values(counter,version=1){const ctr=Buffer.from([counter&255,counter>>8&255,counter>>16&255]),clear=Buffer.concat([Buffer.from([0xC7]),uid,ctr,Buffer.alloc(5)]);const cipher=createCipheriv("aes-128-cbc",zero,zero);cipher.setAutoPadding(false);const e=Buffer.concat([cipher.update(clear),cipher.final()]).toString("hex");const session=await cmac(b=>encrypt(version===2?Buffer.alloc(16,1):zero,b),sessionVector(uid,ctr));const c=Buffer.from(truncateMac(await cmac(b=>encrypt(session,b),Buffer.alloc(0)))).toString("hex");return {e,c};}
 const originalFetch=globalThis.fetch;
 globalThis.fetch=async(url,options)=>{
  assert.equal(new URL(url).origin,"https://provider.test");assert.equal(options.headers.Authorization,`Bearer ${env.TAPLEX_SECURE_PROVIDER_TOKEN}`);
  const input=JSON.parse(options.body);
  if(new URL(url).pathname==="/provision/attest")return Response.json({verified:input.receipt==="test-provider-attestation"});
  assert.match(input.keyReference,/^kms:/);assert.ok([1,2].includes(input.keyVersion));
  const result=await verifySdm(input,{...aes,encryptRead:b=>encrypt(input.keyVersion===2?Buffer.alloc(16,1):zero,b)});return Response.json(result.authResult==="VERIFIED"?{authResult:result.authResult,counter:result.counter,uidHash:createHash("sha256").update(result.uid).digest("hex")}:{authResult:result.authResult});
 };
 try {
  assert.equal((await request(worker,env,"/api/admin/nfc/security?unitId=missing")).status,401);
  assert.equal((await request(worker,env,"/api/admin/nfc/security?unitId=missing",{headers:owner})).status,403);
  const batch=await request(worker,env,"/api/admin/nfc",{method:"POST",headers:admin,body:{productType:"NFC Sticker",sku:"SEC",batchNumber:"SECURITY",quantity:1,status:"unclaimed",securityMode:"NTAG424DNA",batchPurpose:"profile"}});assert.equal(batch.status,201,await responseError(batch));const tag=(await batch.json()).units[0],slug=new URL(tag.url).pathname.split("/").pop();
  const state=sqlite.prepare("SELECT chip_type,security_mode,security_status FROM nfc_units WHERE id=?").get(tag.id);assert.equal(state.chip_type,"NTAG 424 DNA");assert.equal(state.security_status,"NOT_CONFIGURED");
  const unconfigured=await tap(worker,env,tag.url,"203.0.113.20");assert.equal(unconfigured.status,200);assert.match(await unconfigured.text(),/Security Check Unavailable|Unable to verify/);
  sqlite.prepare("UPDATE nfc_units SET security_status='PROVISIONED',security_key_reference='kms:test-tag',security_key_version=1,chip_uid_hash=?,provisioned_at=CURRENT_TIMESTAMP WHERE id=?").run(uidHash,tag.id);
  const profile=await createProfile(worker,env,owner,sqlite);
  const bypass=await request(worker,env,"/api/tags/claim",{method:"POST",headers:owner,body:{slug}});assert.equal(bypass.status,409,"secure claim cannot bypass SDM");
  const firstValues=await values(61);
  const claim=await request(worker,env,"/api/tags/claim",{method:"POST",headers:owner,body:{slug,sdm:firstValues}});assert.equal(claim.status,200,await responseError(claim));
  const secureUrl=tag.url+"?"+new URLSearchParams(firstValues);
  const valid=await tap(worker,env,secureUrl,"203.0.113.21");assert.equal(new URL(valid.headers.get("location"),ORIGIN).pathname,`/p/${profile.handle}`);
  assert.equal(sqlite.prepare("SELECT tap_count FROM nfc_units WHERE id=?").get(tag.id).tap_count,1);
  for(let i=0;i<3;i++){const repeat=await tap(worker,env,secureUrl,"203.0.113."+(22+i));assert.ok([303,307,308].includes(repeat.status));}
  assert.equal(sqlite.prepare("SELECT tap_count FROM nfc_units WHERE id=?").get(tag.id).tap_count,1,"refreshes never count again");
  assert.equal(sqlite.prepare("SELECT COUNT(*) n FROM nfc_auth_events WHERE unit_id=? AND freshness_result='FRESH' AND purpose='tap'").get(tag.id).n,1);
  const low=await values(60);const replay=await tap(worker,env,tag.url+"?"+new URLSearchParams(low),"203.0.113.25");assert.equal(replay.headers.get("location"),null);assert.ok(sqlite.prepare("SELECT COUNT(*) n FROM nfc_auth_events WHERE unit_id=? AND freshness_result='REPLAY'").get(tag.id).n>=1);
  const bad=await tap(worker,env,tag.url+"?e="+firstValues.e+"&c=0000000000000000","203.0.113.26");assert.equal(bad.headers.get("location"),null);assert.match(await bad.text(),/Authentication Failed/);
  await tap(worker,env,tag.url+"?e=bad&c=bad","203.0.113.27");
  const diag=await request(worker,env,"/api/admin/nfc/security",{method:"POST",headers:admin,body:{action:"test",unitId:tag.id,tapUrl:secureUrl}});assert.equal((await diag.json()).freshnessResult,"DUPLICATE");
  assert.equal(sqlite.prepare("SELECT tap_count FROM nfc_units WHERE id=?").get(tag.id).tap_count,1);
  let counter=62;
  for(const destination of ["/events/DEMO26","/member/test-member","/book/test-booking","https://example.com/new-destination"]){
   const update=await request(worker,env,"/api/profile/tags",{method:"POST",headers:owner,body:{action:"set_destination",unitId:tag.id,experienceType:destination.startsWith("https")?"external_url":"internal_page",destination,name:"Secure routing test"}});assert.equal(update.status,200,await responseError(update));
   const mirrored=await values(counter++),response=await tap(worker,env,tag.url+"?"+new URLSearchParams(mirrored),"203.0.113.28");assert.equal(new URL(response.headers.get("location"),ORIGIN).href,new URL(destination,ORIGIN).href);
   assert.equal(sqlite.prepare("SELECT resolver_token FROM nfc_units WHERE id=?").get(tag.id).resolver_token,slug);
  }
  const music=await request(worker,env,"/api/profile/tags",{method:"POST",headers:owner,body:{action:"set_destination",unitId:tag.id,experienceType:"music",name:"Secure Music",music:{artistName:"TapLex",songTitle:"Secure Signal",audioUrl:"https://media.example.com/secure.mp3",releaseStatus:"published"}}});assert.equal(music.status,200,await responseError(music));
  const musicTap=await tap(worker,env,tag.url+"?"+new URLSearchParams(await values(counter++)),"203.0.113.29");assert.match(new URL(musicTap.headers.get("location"),ORIGIN).pathname,/^\/x\//);
  const concurrentValues=await values(counter++),beforeConcurrent=sqlite.prepare("SELECT tap_count FROM nfc_units WHERE id=?").get(tag.id).tap_count;
  const concurrent=await Promise.all([tap(worker,env,tag.url+"?"+new URLSearchParams(concurrentValues),"203.0.113.40"),tap(worker,env,tag.url+"?"+new URLSearchParams(concurrentValues),"203.0.113.41")]);
  assert.ok(concurrent.every(r=>r.headers.get("location")));assert.equal(sqlite.prepare("SELECT tap_count FROM nfc_units WHERE id=?").get(tag.id).tap_count,beforeConcurrent+1,"concurrent requests count once");
  sqlite.prepare("UPDATE nfc_units SET chip_uid_hash=? WHERE id=?").run("0".repeat(64),tag.id);
  const wrongUid=await tap(worker,env,tag.url+"?"+new URLSearchParams(await values(counter)),"203.0.113.42");assert.equal(wrongUid.headers.get("location"),null,"valid CMAC for another UID binding is rejected");
  sqlite.prepare("UPDATE nfc_units SET chip_uid_hash=? WHERE id=?").run(uidHash,tag.id);
  const countBefore=sqlite.prepare("SELECT COUNT(*) n FROM membership_checkins").get().n;
  assert.equal(countBefore,0,"crypto authentication never automatically grants membership/check-in");
  const rev=await request(worker,env,"/api/admin/nfc/security",{method:"POST",headers:admin,body:{action:"revoke",unitId:tag.id}});assert.equal(rev.status,200);
  const revoked=await tap(worker,env,tag.url+"?"+new URLSearchParams(await values(counter)),"203.0.113.30");assert.equal(revoked.headers.get("location"),null);
  await request(worker,env,"/api/admin/nfc/security",{method:"POST",headers:admin,body:{action:"restore",unitId:tag.id}});
  sqlite.prepare("UPDATE nfc_units SET security_key_version=2 WHERE id=?").run(tag.id);
  const rotated=await tap(worker,env,tag.url+"?"+new URLSearchParams(await values(counter++,2)),"203.0.113.31");assert.ok(rotated.headers.get("location"));
  const oldKeyAttempt=await tap(worker,env,tag.url+"?"+new URLSearchParams(await values(counter)),"203.0.113.32");assert.equal(oldKeyAttempt.headers.get("location"),null,"retired key cannot authenticate a fresh counter");
  const staleCounter=await tap(worker,env,tag.url+"?"+new URLSearchParams(await values(61,2)),"203.0.113.32");assert.equal(staleCounter.headers.get("location"),null,"key rotation retains counter high-water mark");
  const unknown=await tap(worker,env,ORIGIN+"/t/"+"z".repeat(32)+"?"+new URLSearchParams(firstValues),"203.0.113.33");assert.equal(unknown.headers.get("location"),null);
  assert.ok(sqlite.prepare("SELECT COUNT(*) n FROM nfc_auth_events WHERE auth_result='UNKNOWN_TAG'").get().n>=1);
  const details=await request(worker,env,"/api/admin/nfc/security?unitId="+tag.id,{headers:admin});const text=await details.text();assert.doesNotMatch(text,/piccData|decrypt|00000000000000000000000000000000/);
  const noProvider={...env,TAPLEX_SECURE_PROVIDER_TOKEN:""};const unavailable=await tap(worker,noProvider,tag.url+"?"+new URLSearchParams(await values(counter)),"203.0.113.34");assert.equal(unavailable.headers.get("location"),null);
  const wrongPhysical=await request(worker,env,"/api/admin/nfc/security",{method:"POST",headers:admin,body:{action:"provision",unitId:tag.id,keyReference:"kms:test-tag",keyVersion:2,uidHash:"0".repeat(64),confirm:tag.serialNumber}});assert.equal(wrongPhysical.status,400);
  const queue=await request(worker,env,"/api/admin/nfc/security",{method:"POST",headers:admin,body:{action:"provision",unitId:tag.id,keyReference:"kms:test-tag",keyVersion:2,uidHash,confirm:tag.serialNumber}});assert.equal(queue.status,200,await responseError(queue));const job=await queue.json();
  const jobPath="/api/nfc/provisioning?jobId="+job.jobId,jobHeaders={Authorization:"Bearer "+job.jobToken};
  const planResponse=await request(worker,env,jobPath,{headers:jobHeaders});assert.equal(planResponse.status,200);const plan=await planResponse.json();assert.equal(plan.uidHash,uidHash);assert.equal(plan.macInputOffset,plan.macOffset);
  const proofUrl=tag.url+"?"+new URLSearchParams(await values(counter,2));
  const bogusProof=await request(worker,env,jobPath,{method:"POST",headers:jobHeaders,body:{receipt:"not-attested",tapUrl:proofUrl}});assert.equal(bogusProof.status,409);assert.equal(sqlite.prepare("SELECT security_status FROM nfc_units WHERE id=?").get(tag.id).security_status,"PROVISIONING");
  const completion=await request(worker,env,jobPath,{method:"POST",headers:jobHeaders,body:{receipt:"test-provider-attestation",tapUrl:proofUrl}});assert.equal(completion.status,200,await responseError(completion));
  assert.equal(sqlite.prepare("SELECT status FROM nfc_provisioning_jobs WHERE id=?").get(job.jobId).status,"PROVISIONED");
  const reusedJob=await request(worker,env,jobPath,{headers:jobHeaders});assert.equal(reusedJob.status,403,"successful job token cannot be reused");
  const jobUnauthorized=await request(worker,env,"/api/nfc/provisioning?jobId=missing");assert.equal(jobUnauthorized.status,403);
 } finally {globalThis.fetch=originalFetch;sqlite.close();}
});


test("registers already-programmed development 424 tags on existing units and resolves /s without rewriting", async()=>{
 const worker=await loadWorker(),{database,sqlite}=createD1Database();
 const env={DB:database,ASSETS:{fetch:async()=>new Response("Not found",{status:404})},ADMIN_EMAIL:"admin@taplex.co",TAP_ANALYTICS_SALT:"secure424-development-test-salt",NTAG424_DEV_META_KEY:"0".repeat(32),NTAG424_DEV_FILE_KEY:"0".repeat(32)};
 const admin=authHeaders("admin@taplex.co","Admin"),other=authHeaders("someone@example.com","Not Admin"),uid=Buffer.from("0475105ABD2390","hex"),zero=Buffer.alloc(16);
 async function mirrors(counter){const ctr=Buffer.from([counter&255,counter>>8&255,counter>>16&255]),clear=Buffer.concat([Buffer.from([0xC7]),uid,ctr,Buffer.alloc(5)]),cipher=createCipheriv("aes-128-cbc",zero,zero);cipher.setAutoPadding(false);const e=Buffer.concat([cipher.update(clear),cipher.final()]).toString("hex");const block=b=>{const c=createCipheriv("aes-128-ecb",zero,null);c.setAutoPadding(false);return Buffer.concat([c.update(b),c.final()]);};const session=await cmac(block,sessionVector(uid,ctr));const c=Buffer.from(truncateMac(await cmac(b=>{const c=createCipheriv("aes-128-ecb",session,null);c.setAutoPadding(false);return Buffer.concat([c.update(b),c.final()]);},Buffer.alloc(0)))).toString("hex");return {e,c};}
 const call=body=>request(worker,env,"/api/admin/nfc/secure424",{method:"POST",headers:admin,body});
 const inventoryResponse=await request(worker,env,"/api/admin/nfc",{method:"POST",headers:admin,body:{productType:"NFC Sticker",sku:"EXISTING",batchNumber:"424-REGISTER",quantity:2,status:"unclaimed"}});assert.equal(inventoryResponse.status,201,await responseError(inventoryResponse));const stock=(await inventoryResponse.json()).units,unit=stock[0],old=sqlite.prepare("SELECT * FROM nfc_units WHERE id=?").get(unit.id);
 const profile=await createProfile(worker,env,admin,sqlite);
 const standardClaim=await request(worker,env,"/api/tags/claim",{method:"POST",headers:admin,body:{slug:new URL(stock[1].url).pathname.split("/").pop()}});assert.equal(standardClaim.status,200,await responseError(standardClaim));
 const expResponse=await request(worker,env,"/api/experiences",{method:"POST",headers:admin,body:{profileId:profile.id,title:"Its a Great Day to Be Great",experienceType:"music",status:"draft",content:{}}});assert.equal(expResponse.status,200,await responseError(expResponse));
 const album=sqlite.prepare("SELECT id,owner_user_id FROM experiences ORDER BY created_at DESC LIMIT 1").get();sqlite.prepare("UPDATE experiences SET slug='its-a-great-day-to-be-great',status='published' WHERE id=?").run(album.id);
 const albumUrl="/x/its-a-great-day-to-be-great",body={action:"save",unitId:unit.id,publicId:"TLX000001",uidHex:uid.toString("hex"),destinationKind:"music",destination:albumUrl,keyState:"development"};
 assert.equal((await request(worker,env,"/api/admin/nfc/secure424",{method:"POST",body})).status,401);
 assert.equal((await request(worker,env,"/api/admin/nfc/secure424",{method:"POST",headers:other,body})).status,403);
 assert.equal((await call({...body,uidHex:"bad"})).status,400);
 const registered=await call(body);assert.equal(registered.status,200,await responseError(registered));assert.match((await registered.json()).message,/development/i);
 const current=sqlite.prepare("SELECT * FROM nfc_units WHERE id=?").get(unit.id);assert.equal(current.id,old.id);assert.equal(current.batch_id,old.batch_id);assert.equal(current.resolver_token,old.resolver_token);assert.equal(current.claim_token_hash,old.claim_token_hash);assert.equal(current.secure_uid_hex,"0475105ABD2390");assert.equal(current.secure_key_state,"development");assert.equal(current.security_status,"DEV_REGISTERED");assert.equal(current.status,"active");
 assert.equal((await call({...body,unitId:stock[1].id})).status,400,"public ID and UID cannot bind a second unit");
 assert.equal(sqlite.prepare("SELECT COUNT(*) n FROM nfc_units").get().n,2,"registration creates no new unit");
 // Exact customer fixture, including legacy rows lacking recoverable resolver tokens.
 const known="https://taplex.co/s?e=5216729E47B63F3C1833A995E816523F&c=E550DE6576073873";
 const beforeDiagnostics=sqlite.prepare("SELECT * FROM nfc_units WHERE id=?").get(unit.id);
 const eventCounts=()=>["nfc_tap_events","nfc_auth_events","nfc_security_alerts"].map(table=>sqlite.prepare(`SELECT COUNT(*) n FROM ${table}`).get().n);
 const beforeEvents=eventCounts();
 const diagnostic=async(url,extraEnv=env,id=unit.id)=>{const r=await request(worker,extraEnv,"/api/admin/nfc/secure424",{method:"POST",headers:admin,body:{action:"test",unitId:id,url,uidHex:"00000000000000",publicId:"UNTRUSTED"}});assert.equal(r.status,200);assert.equal(r.headers.get("location"),null);return r.json();};
 sqlite.prepare("UPDATE nfc_units SET resolver_token=NULL WHERE id=?").run(unit.id);
 for(const url of [known,known.replace("/s?","/s/TLX000001?"),known]){
  const result=await diagnostic(url);assert.equal(result.authResult,"VERIFIED");assert.equal(result.counter,3);assert.equal(result.uidHex,"0475105ABD2390");assert.equal(result.publicId,"TLX000001");assert.equal(result.expectedMac,"E550DE6576073873");assert.equal(result.receivedMac,result.expectedMac);assert.equal(result.allowed,false);
 }
 sqlite.prepare("UPDATE nfc_units SET resolver_token=? WHERE id=?").run(old.resolver_token,unit.id);
 assert.equal((await diagnostic(known.replace("E550DE6576073873","F550DE6576073873"))).authResult,"MAC_INVALID");
 sqlite.prepare("UPDATE nfc_units SET secure_uid_hex='0475105ABD2391' WHERE id=?").run(unit.id);
 assert.equal((await diagnostic(known)).authResult,"UID_MISMATCH");
 sqlite.prepare("UPDATE nfc_units SET secure_uid_hex=? WHERE id=?").run(body.uidHex.toUpperCase(),unit.id);
 assert.equal((await diagnostic(known,env,stock[1].id)).authResult,"SECURITY_NOT_CONFIGURED");
 for(const url of ["garbage",known.replace("5216729E47B63F3C1833A995E816523F","bad"),known+"&c=E550DE6576073873",known.replace("/s?","/s/OTHERUNIT?")])assert.equal((await diagnostic(url)).authResult,"INVALID_URL");
 assert.equal((await diagnostic(known,{...env,NTAG424_DEV_META_KEY:""})).authResult,"KEYS_NOT_CONFIGURED");
 sqlite.prepare("UPDATE nfc_units SET secure_key_state='production' WHERE id=?").run(unit.id);
 assert.equal((await diagnostic(known)).authResult,"UNSUPPORTED_SECURITY_MODE");
 sqlite.prepare("UPDATE nfc_units SET secure_key_state='development' WHERE id=?").run(unit.id);
 assert.deepEqual(sqlite.prepare("SELECT * FROM nfc_units WHERE id=?").get(unit.id),beforeDiagnostics,"diagnostics preserve every unit field");
 assert.deepEqual(eventCounts(),beforeEvents,"diagnostics write no physical taps, authentication events or alerts");
 console.log("Known customer counter-3 diagnostic: VERIFIED; UID 0475105ABD2390; MAC VALID");
 const first=await mirrors(7),qs=new URLSearchParams(first),compat=await request(worker,env,"/s?"+qs,{headers:publicWriteHeaders("203.0.113.50")});assert.equal(compat.status,303);const canonical=new URL(compat.headers.get("location"));assert.equal(canonical.pathname,"/s/TLX000001");assert.equal(sqlite.prepare("SELECT secure_verified_tap_count FROM nfc_units WHERE id=?").get(unit.id).secure_verified_tap_count,0,"compatibility route does not count before canonical");
 const fresh=await request(worker,env,canonical.pathname+canonical.search,{headers:publicWriteHeaders("203.0.113.50")});assert.equal(fresh.status,303);assert.equal(new URL(fresh.headers.get("location")).pathname,albumUrl);assert.equal(fresh.headers.get("x-taplex-key-state"),"development");assert.match(fresh.headers.get("cache-control"),/no-store/);
 const state=sqlite.prepare("SELECT secure_verified_tap_count,last_verified_counter,tap_count,security_status FROM nfc_units WHERE id=?").get(unit.id);assert.equal(state.secure_verified_tap_count,1);assert.equal(state.last_verified_counter,7);assert.equal(state.tap_count,1);assert.equal(state.security_status,"DEV_VERIFIED");
 const duplicate=await request(worker,env,"/s/TLX000001?"+qs,{headers:publicWriteHeaders("203.0.113.51")});assert.equal(duplicate.status,303);assert.equal(sqlite.prepare("SELECT tap_count FROM nfc_units WHERE id=?").get(unit.id).tap_count,1);
 const stale=await request(worker,env,"/s/TLX000001?"+new URLSearchParams(await mirrors(6)),{headers:publicWriteHeaders("203.0.113.52")});assert.equal(stale.status,403);
 const invalid=await request(worker,env,"/s/TLX000001?"+new URLSearchParams({...first,c:"0".repeat(16)}),{headers:publicWriteHeaders("203.0.113.53")});assert.equal(invalid.status,403);
 const malformed=await request(worker,env,"/s/TLX000001?e=bad&c=bad",{headers:publicWriteHeaders("203.0.113.54")});assert.equal(malformed.status,400);
 const counters=sqlite.prepare("SELECT secure_replay_count,secure_invalid_count FROM nfc_units WHERE id=?").get(unit.id);assert.equal(counters.secure_replay_count,2);assert.equal(counters.secure_invalid_count,2);
 const diag=await call({action:"test",unitId:unit.id,tapUrl:"https://taplex.co/s?"+qs});assert.equal(diag.status,200);assert.equal((await diag.json()).authResult,"VERIFIED");assert.equal(sqlite.prepare("SELECT tap_count FROM nfc_units WHERE id=?").get(unit.id).tap_count,1,"diagnostic doesn't count");
 const readback=await request(worker,env,"/api/admin/nfc",{method:"PATCH",headers:admin,body:{action:"mark_programming",unitId:unit.id,programmingStatus:"verified",readbackUrl:"https://taplex.co/s?"+qs}});assert.equal(readback.status,200,await responseError(readback));assert.equal(sqlite.prepare("SELECT programming_status FROM nfc_units WHERE id=?").get(unit.id).programming_status,"verified");assert.equal(sqlite.prepare("SELECT tap_count FROM nfc_units WHERE id=?").get(unit.id).tap_count,1,"readback verification does not count a physical tap");
 // Destination tab saves directly on this exact unit, preserving secure metadata and old destinations.
 const snapshot=sqlite.prepare("SELECT * FROM nfc_units WHERE id=?").get(unit.id),oldDestination=sqlite.prepare("SELECT * FROM nfc_destinations WHERE id=?").get(snapshot.destination_id);
 const destinationAction={action:"set_destination",unitId:unit.id,destination:"https://taplex.co/launch",expectedDestinationId:snapshot.destination_id};
 const destinationCall=(payload,headers=admin)=>request(worker,env,"/api/admin/nfc/security",{method:"POST",headers,body:payload});
 assert.equal((await destinationCall(destinationAction,other)).status,403);
 assert.equal((await destinationCall({...destinationAction,expectedDestinationId:"stale"})).status,400);
 for(const destination of ["/admin","/s/TLX000001","/missing-page","http://example.com"]){assert.equal((await destinationCall({...destinationAction,destination})).status,400);}
 const savedDestination=await destinationCall(destinationAction);assert.equal(savedDestination.status,200,await responseError(savedDestination));
 const afterDestination=sqlite.prepare("SELECT * FROM nfc_units WHERE id=?").get(unit.id);
 for(const field of ["id","batch_id","owner_user_id","claim_token_hash","resolver_token","status","secure_public_id","secure_uid_hex","secure_key_state","security_key_reference","security_status","last_verified_counter","secure_verified_tap_count","tap_count"])assert.equal(afterDestination[field],snapshot[field],field+" preserved by destination editor");
 assert.deepEqual(sqlite.prepare("SELECT * FROM nfc_destinations WHERE id=?").get(snapshot.destination_id),oldDestination,"prior destination and content are retained");
 const detailsAfterDestination=await request(worker,env,"/api/admin/nfc/security?unitId="+unit.id,{headers:admin});assert.equal(detailsAfterDestination.status,200);assert.equal((await detailsAfterDestination.json()).unit.internal_path,"/launch");
 const externalDestination=await destinationCall({...destinationAction,expectedDestinationId:afterDestination.destination_id,destination:"https://example.com/music"});assert.equal(externalDestination.status,200,await responseError(externalDestination));
 const extId=sqlite.prepare("SELECT destination_id FROM nfc_units WHERE id=?").get(unit.id).destination_id;assert.equal(sqlite.prepare("SELECT external_url FROM nfc_destinations WHERE id=?").get(extId).external_url,"https://example.com/music");
 const edit=await call({...body,destinationKind:"internal",destination:"https://taplex.co/launch"});assert.equal(edit.status,200);
 const next=await request(worker,env,"/s/TLX000001?"+new URLSearchParams(await mirrors(8)),{headers:publicWriteHeaders("203.0.113.55")});assert.equal(new URL(next.headers.get("location")).pathname,"/launch");assert.equal(sqlite.prepare("SELECT resolver_token FROM nfc_units WHERE id=?").get(unit.id).resolver_token,old.resolver_token);
 sqlite.prepare("UPDATE nfc_units SET status='frozen' WHERE id=?").run(unit.id);assert.equal((await request(worker,env,"/s/TLX000001?"+new URLSearchParams(await mirrors(9)),{headers:publicWriteHeaders("203.0.113.56")})).status,403);sqlite.prepare("UPDATE nfc_units SET status='active' WHERE id=?").run(unit.id);
 const prod=await call({...body,keyState:"production",confirm:unit.serialNumber});assert.equal(prod.status,200);assert.equal(sqlite.prepare("SELECT security_status FROM nfc_units WHERE id=?").get(unit.id).security_status,"NOT_CONFIGURED");assert.equal((await request(worker,env,"/s/TLX000001?"+new URLSearchParams(await mirrors(9)),{headers:publicWriteHeaders("203.0.113.57")})).status,403,"production never uses dev keys");
 await call({...body,confirm:unit.serialNumber});
 const missingSecret={...env,NTAG424_DEV_META_KEY:"",NTAG424_DEV_FILE_KEY:""};assert.equal((await request(worker,missingSecret,"/s?"+qs)).status,503,"missing dev secrets fail closed");
 const choices=await request(worker,env,"/api/admin/nfc/secure424",{headers:admin});const choicesText=await choices.text();assert.match(choicesText,/its-a-great-day-to-be-great/);assert.doesNotMatch(choicesText,/NTAG424_DEV|0{32}/);
 const inventory=await request(worker,env,"/api/admin/nfc",{headers:admin});const inventoryText=await inventory.text();assert.match(inventoryText,/TLX000001/);assert.match(inventoryText,/0475105ABD2390/);assert.doesNotMatch(inventoryText,/NTAG424_DEV|0{32}/);
 const history=sqlite.prepare("SELECT COUNT(*) n FROM nfc_auth_events WHERE unit_id=?").get(unit.id).n;
 assert.equal((await call({action:"remove",unitId:unit.id,confirm:"wrong"})).status,400);
 const removed=await call({action:"remove",unitId:unit.id,confirm:unit.serialNumber});assert.equal(removed.status,200);assert.equal(sqlite.prepare("SELECT COUNT(*) n FROM nfc_units").get().n,2);assert.equal(sqlite.prepare("SELECT security_mode FROM nfc_units WHERE id=?").get(unit.id).security_mode,"STANDARD");assert.equal(sqlite.prepare("SELECT COUNT(*) n FROM nfc_auth_events WHERE unit_id=?").get(unit.id).n,history);
 assert.equal((await request(worker,env,"/s/TLX000001?"+qs)).status,404);
 const standard=await request(worker,env,new URL(unit.url).pathname,{headers:publicWriteHeaders("203.0.113.58")});assert.equal(standard.status,307);assert.equal(new URL(standard.headers.get("location")).pathname,albumUrl,"standard resolver still works after metadata removal");
 assert.equal(sqlite.prepare("SELECT resolver_token FROM nfc_units WHERE id=?").get(unit.id).resolver_token,old.resolver_token);
 const preservedReference="kms:existing-production-reference",preservedUidHash=createHash("sha256").update(uid).digest("hex");
 sqlite.prepare("UPDATE nfc_units SET security_mode='NTAG424DNA',security_status='PROVISIONED',security_key_reference=?,security_key_version=2,chip_uid_hash=? WHERE id=?").run(preservedReference,preservedUidHash,stock[1].id);
 const productionMetadata=await call({...body,unitId:stock[1].id,publicId:"TLXPROD001",keyState:"production"});assert.equal(productionMetadata.status,200,await responseError(productionMetadata));
 const removal=await call({action:"remove",unitId:stock[1].id,confirm:stock[1].serialNumber});assert.equal(removal.status,200);
 const restoredProduction=sqlite.prepare("SELECT security_mode,security_status,security_key_reference,security_key_version,chip_uid_hash FROM nfc_units WHERE id=?").get(stock[1].id);
 assert.equal(restoredProduction.security_mode,"NTAG424DNA");assert.equal(restoredProduction.security_status,"PROVISIONED");assert.equal(restoredProduction.security_key_reference,preservedReference);assert.equal(restoredProduction.security_key_version,2);assert.equal(restoredProduction.chip_uid_hash,preservedUidHash);
 sqlite.close();
});

test("standalone inventory and editable company URL batches need no experience or profile claims",async()=>{
 const worker=await loadWorker(),{database,sqlite}=createD1Database();
 const env={DB:database,ADMIN_EMAIL:"admin@taplex.co",ASSETS:{fetch:async()=>new Response("",{status:404})}},admin=authHeaders("admin@taplex.co","Admin");
 await request(worker,env,"/api/admin/nfc",{headers:admin});
 const baselineCounts={experiences:sqlite.prepare("SELECT COUNT(*) n FROM experiences").get().n,profiles:sqlite.prepare("SELECT COUNT(*) n FROM profiles").get().n};
 const batch=body=>request(worker,env,"/api/admin/nfc",{method:"POST",headers:admin,body:{productType:"NFC Sticker",sku:"SOLO",quantity:2,batchPurpose:"custom",...body}});
 const stockResponse=await batch({batchNumber:"UNASSIGNED"});assert.equal(stockResponse.status,201,await responseError(stockResponse));const stock=(await stockResponse.json()).units;
 for(const u of stock){assert.equal(u.claimCode,"");const row=sqlite.prepare("SELECT status,owner_user_id,claim_token_hash,destination_id FROM nfc_units WHERE id=?").get(u.id);assert.equal(row.status,"inventory");assert.equal(row.owner_user_id,null);assert.equal(row.claim_token_hash,null);assert.equal(row.destination_id,null);}
 const webResponse=await batch({batchNumber:"COMPANY",destinationUrl:"https://example.com/company",destinationName:"Company site"});assert.equal(webResponse.status,201,await responseError(webResponse));const web=(await webResponse.json()).units;
 assert.equal(sqlite.prepare("SELECT COUNT(*) n FROM experiences").get().n,baselineCounts.experiences);assert.equal(sqlite.prepare("SELECT COUNT(*) n FROM profiles").get().n,baselineCounts.profiles);
 const row=sqlite.prepare("SELECT * FROM nfc_units WHERE id=?").get(web[0].id);assert.equal(row.status,"active");assert.equal(row.claim_token_hash,null);assert.equal(web[0].claimCode,"");
 const resolve=await request(worker,env,new URL(web[0].url).pathname,{headers:publicWriteHeaders("203.0.113.201")});assert.equal(resolve.status,307);assert.equal(resolve.headers.get("location"),"https://example.com/company");
 const save=body=>request(worker,env,"/api/admin/nfc/security",{method:"POST",headers:admin,body:{action:"set_destination",...body}});
 const changed=await save({unitId:web[0].id,expectedDestinationId:row.destination_id,destination:"https://example.com/new"});assert.equal(changed.status,200,await responseError(changed));
 assert.equal((await request(worker,env,new URL(web[0].url).pathname,{headers:publicWriteHeaders("203.0.113.202")})).headers.get("location"),"https://example.com/new");
 assert.equal((await request(worker,env,new URL(web[1].url).pathname,{headers:publicWriteHeaders("203.0.113.203")})).headers.get("location"),"https://example.com/company","per-unit edits do not alter sibling tags");
 assert.equal((await save({unitId:stock[0].id,expectedDestinationId:null,destination:"https://example.com/later"})).status,400,"unassigned activation needs explicit confirmation");
 const activated=await save({unitId:stock[0].id,expectedDestinationId:null,destination:"https://example.com/later",activateForAdmin:true});assert.equal(activated.status,200,await responseError(activated));assert.equal(sqlite.prepare("SELECT status FROM nfc_units WHERE id=?").get(stock[0].id).status,"active");
 const profiles=await batch({batchNumber:"PROFILES",batchPurpose:"profile"});assert.equal(profiles.status,201,await responseError(profiles));const p=(await profiles.json()).units;assert.equal(p[0].claimCode, "");assert.equal(sqlite.prepare("SELECT claim_token_hash FROM nfc_units WHERE id=?").get(p[0].id).claim_token_hash,null);
 assert.equal((await save({unitId:p[0].id,expectedDestinationId:null,destination:"https://example.com",activateForAdmin:true})).status,400,"profile claims cannot be taken over");
 for(const destinationUrl of ["http://example.com","https://127.0.0.1","https://taplex.co/admin","https://taplex.co/s/TLX000001"]){assert.equal((await batch({batchNumber:"BAD"+randomUUID().slice(0,6),destinationUrl})).status,400);}
 assert.equal(sqlite.prepare("SELECT COUNT(*) n FROM nfc_units").get().n,6);
 sqlite.close();
});

test("project deletion is one confirmation without archive, while connected tag routes stay protected",async()=>{
 const worker=await loadWorker(),{database,sqlite}=createD1Database();const env={DB:database,ADMIN_EMAIL:"admin@taplex.co",ASSETS:{fetch:async()=>new Response("",{status:404})}},admin=authHeaders("admin@taplex.co","Admin");
 const call=(body,headers=admin)=>request(worker,env,"/api/admin/experiences",{method:"POST",headers,body});
 const created=await call({action:"save",creationKey:randomUUID(),title:"Disposable QA project",experienceType:"general",status:"draft",content:{}});assert.equal(created.status,200,await responseError(created));const {id}=await created.json();
 assert.equal((await call({id,action:"delete",confirmation:"Disposable QA project"},authHeaders("other@example.com","Other"))).status,403);
 assert.equal((await call({id,action:"delete",confirmation:"wrong"})).status,400);
 assert.equal(sqlite.prepare("SELECT status FROM experiences WHERE id=?").get(id).status,"draft");
 assert.equal((await call({id,action:"delete",confirmation:"Disposable QA project"})).status,200);
 assert.equal(sqlite.prepare("SELECT id FROM experiences WHERE id=?").get(id),undefined);
 const ownerProject=await call({action:"save",creationKey:randomUUID(),title:"Owner cleanup",experienceType:"general",status:"draft",content:{}});assert.equal(ownerProject.status,200);const ownerId=(await ownerProject.json()).id;
 const deletion={id:ownerId,confirmation:"Owner cleanup"};
 assert.equal((await request(worker,env,"/api/experiences",{method:"DELETE",headers:authHeaders("other@example.com","Other"),body:deletion})).status,404);
 assert.equal((await request(worker,env,"/api/experiences",{method:"DELETE",headers:admin,body:deletion})).status,200);
 assert.equal(sqlite.prepare("SELECT id FROM experiences WHERE id=?").get(ownerId),undefined);
 sqlite.close();
});

test("client experiences save branding, capture contacts privately, and keep editable signup URLs", async () => {
  const worker=await loadWorker();const {database,sqlite}=createD1Database();
  const env={DB:database,ASSETS:{fetch:async()=>new Response("Not found",{status:404})},ADMIN_EMAIL:"admin@taplex.co"};
  const admin=authHeaders("admin@taplex.co","Admin"),other=authHeaders("other@example.com","Other");
  const created=await request(worker,env,"/api/admin/experiences",{method:"POST",headers:admin,body:{action:"save",ownerEmail:"client@example.com",title:"Client Signup",experienceType:"business",status:"draft",logo:"/api/media/client-logo.png",content:{destinationMode:"page",contactCapture:true,captureEmail:true,capturePhone:true,captureHeading:"Join the client list",contactEmail:"client@example.com",contactPhone:"555-111-2222",showContactEmail:false,showContactPhone:true,primaryCtaLabel:"Open signup sheet",primaryCtaUrl:"https://example.com/signup"}}});
  assert.equal(created.status,200,await responseError(created));const project=(await created.json()).experience;
  assert.equal(project.logo,"/api/media/client-logo.png");assert.equal(project.content.showContactEmail,false);
  const uploads=new Map();env.BUCKET={async put(key,bytes,options){uploads.set(key,{bytes,options});},async delete(key){uploads.delete(key);}};
  const image=new FormData();image.set("image",new File([Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZ+0AAAAASUVORK5CYII=","base64")],"client-logo.png",{type:"image/png"}));
  const upload=await worker.fetch(new Request(ORIGIN+"/api/experiences/media",{method:"POST",headers:admin,body:image}),env,context);
  assert.equal(upload.status,200,await responseError(upload));const media=await upload.json();assert.match(media.url,/^\/api\/media\//);assert.equal(uploads.get(media.key).options.customMetadata.ownerEmail,"admin@taplex.co");
  const url="/x/"+project.slug;
  const submit=body=>request(worker,env,"/api/experiences/contacts",{method:"POST",body:{slug:project.slug,name:"Visitor",email:"visitor@example.com",phone:"555-222-3333",consent:true,...body}});
  assert.equal((await submit({})).status,404,"drafts cannot collect contacts");
  const published=await request(worker,env,"/api/admin/experiences",{method:"POST",headers:admin,body:{id:project.id,action:"status",status:"published"}});assert.equal(published.status,200,await responseError(published));
  const page=await request(worker,env,url);const html=await page.text();assert.equal(page.status,200);assert.match(html,/Join the client list/);
  assert.ok(html.indexOf('Join the client list')<html.indexOf('href="https://example.com/signup"'),"signup comes before the website button by default");
  assert.ok(html.indexOf('experience-page-footer')>html.indexOf('Join the client list'),"Powered by footer is below the form");
  assert.doesNotMatch(html,/class="experience-brand"/,"client logo is not competing with a TapLex header logo");assert.match(html,/client-logo\.png/);assert.match(html,/href="https:\/\/example.com\/signup"/);assert.doesNotMatch(html,/href="mailto:client@example.com"/);assert.match(html,/href="tel:555-111-2222"/);
  assert.equal((await submit({consent:false})).status,400);assert.equal((await submit({email:"bad-email"})).status,400);assert.equal((await submit({email:"",phone:""})).status,400);
  const cross=await request(worker,env,"/api/experiences/contacts",{method:"POST",headers:{origin:"https://evil.example"},body:{slug:project.slug,name:"Bad",email:"bad@example.com",consent:true}});assert.equal(cross.status,403);
  assert.equal((await submit({message:"Please contact me"})).status,201);
  assert.equal((await request(worker,env,"/api/experiences/contacts?id="+project.id)).status,401);
  assert.equal((await request(worker,env,"/api/experiences/contacts?id="+project.id,{headers:other})).status,404);
  const inbox=await request(worker,env,"/api/experiences/contacts?id="+project.id,{headers:admin});assert.equal(inbox.status,200);const contacts=(await inbox.json()).contacts;assert.equal(contacts.length,1);assert.equal(contacts[0].email,"visitor@example.com");assert.match(contacts[0].consent_text,/Client Signup/);
  const client=authHeaders("client@example.com","Client");assert.equal((await request(worker,env,"/api/experiences/contacts?id="+project.id,{headers:client})).status,200);
  const saved=await request(worker,env,"/api/admin/experiences",{method:"POST",headers:admin,body:{...project,status:"published",action:"save",content:{...project.content,primaryCtaUrl:"https://example.com/new-signup",capturePhone:false,layoutOrder:["cta","header","signup"],logoAlignment:"left",logoSize:"large"}}});assert.equal(saved.status,200,await responseError(saved));assert.equal((await saved.json()).experience.slug,project.slug);
  const updated=await request(worker,env,url);const updatedHtml=await updated.text();assert.match(updatedHtml,/href="https:\/\/example.com\/new-signup"/);
  assert.ok(updatedHtml.indexOf('href="https://example.com/new-signup"')<updatedHtml.indexOf('Join the client list'),"saved layout moves the button above signup");assert.match(updatedHtml,/logo-large/);assert.match(updatedHtml,/align-left/);
  assert.equal((await submit({email:"next@example.com",phone:"555-999-0000"})).status,201);assert.equal(sqlite.prepare("SELECT phone FROM experience_contacts WHERE email='next@example.com'").get().phone,"","disabled fields must not retain submitted values");
  const preview=await request(worker,env,url+"?preview=1",{headers:admin});assert.match(await preview.text(),/Preview only. Submissions are disabled/);
  const off=await request(worker,env,"/api/admin/experiences",{method:"POST",headers:admin,body:{...project,status:"published",action:"save",content:{...project.content,contactCapture:false}}});assert.equal(off.status,200);assert.equal((await submit({})).status,404);
  sqlite.close();
});

test("signup notifications reach the configured owner or client, with safe retries and admin visibility",async()=>{
  const worker=await loadWorker(),{database,sqlite}=createD1Database();
  const env={DB:database,ASSETS:{fetch:async()=>new Response("Not found",{status:404})},ADMIN_EMAIL:"admin@taplex.co",RESEND_API_KEY:"mock-only-key",PASSWORD_RESET_FROM_EMAIL:"TapLex <accounts@taplex.co>"};
  const admin=authHeaders("admin@taplex.co","Admin"),owner=authHeaders("owner@example.com","Client Owner");
  const create=await request(worker,env,"/api/admin/experiences",{method:"POST",headers:admin,body:{action:"save",ownerEmail:"owner@example.com",title:"Owner Notifications",experienceType:"business",status:"published",content:{destinationMode:"page",contactCapture:true,contactEmail:"public@example.com",captureSocials:["instagram"],signupQuestions:[{id:"interest",label:"What interests you?",type:"dropdown",required:true,options:["Clothing","Events"]}]}}});
  assert.equal(create.status,200,await responseError(create));const project=(await create.json()).experience;
  const realFetch=globalThis.fetch;let payloads=[],failures=1;
  globalThis.fetch=async(url,init)=>{if(String(url)==="https://api.resend.com/emails"){payloads.push({body:JSON.parse(init.body),headers:init.headers});return new Response("{}",{status:failures-->0?503:200});}return realFetch(url,init);};
  try{
    const signup=()=>request(worker,env,"/api/experiences/contacts",{method:"POST",body:{slug:project.slug,name:"Signup Visitor",email:"visitor@example.com",phone:"555-123-4567",message:"Please follow up",socials:{instagram:"@visitor",tiktok:"@not-enabled"},answers:{interest:"Events",injected:"Ignore me"},consent:true}});
    assert.equal((await signup()).status,201);assert.equal(payloads.length,2,"temporary provider failure retries once");assert.deepEqual(payloads[1].body.to,["owner@example.com"],"defaults to owner, not the public contact address");assert.match(payloads[1].body.text,/Signup Visitor/);assert.match(payloads[1].body.text,/555-123-4567/);assert.equal(payloads[1].body.reply_to,"visitor@example.com");assert.match(payloads[1].body.text,/Instagram handle: @visitor/);assert.match(payloads[1].body.text,/What interests you\?: Events/);assert.doesNotMatch(payloads[1].body.text,/@not-enabled|Ignore me/);assert.equal(payloads[0].headers["Idempotency-Key"],payloads[1].headers["Idempotency-Key"]);
    let inbox=await request(worker,env,"/api/experiences/contacts?id="+project.id,{headers:owner});let contacts=(await inbox.json()).contacts;assert.equal(contacts[0].notification_status,"sent");const responses=JSON.parse(contacts[0].responses_json);assert.equal(responses.socials[0].value,"@visitor");assert.equal(responses.questions[0].label,"What interests you?");
    for(const answers of [{},{interest:"Not a listed choice"}]){const invalid=await request(worker,env,"/api/experiences/contacts",{method:"POST",body:{slug:project.slug,name:"Invalid Visitor",email:"invalid@example.com",answers,consent:true}});assert.equal(invalid.status,400,"required questions and allowed choices are enforced by the server");}

    const edit=await request(worker,env,"/api/admin/experiences",{method:"POST",headers:admin,body:{...project,status:"published",action:"save",content:{...project.content,signupNotificationEmail:"client-inbox@example.com"}}});assert.equal(edit.status,200);
    const publicPage=await request(worker,env,"/x/"+project.slug);assert.doesNotMatch(await publicPage.text(),/client-inbox@example.com/,"notification override stays private");
    failures=5;assert.equal((await signup()).status,201,"email failure must not discard the contact");inbox=await request(worker,env,"/api/experiences/contacts?id="+project.id,{headers:admin});contacts=(await inbox.json()).contacts;const failed=contacts.find(x=>x.notification_status==="failed");assert.ok(failed);assert.equal(failed.notification_email,"client-inbox@example.com");
    const outsider=await request(worker,env,"/api/experiences/contacts",{method:"POST",headers:authHeaders("outsider@example.com","Other"),body:{action:"resend",id:failed.id}});assert.equal(outsider.status,404);
    failures=0;const retry=await request(worker,env,"/api/experiences/contacts",{method:"POST",headers:admin,body:{action:"resend",id:failed.id}});assert.equal(retry.status,200);assert.equal(sqlite.prepare("SELECT notification_status FROM experience_contacts WHERE id=?").get(failed.id).notification_status,"sent");assert.deepEqual(payloads.at(-1).body.to,["client-inbox@example.com"]);
  }finally{globalThis.fetch=realFetch;sqlite.close();}
});

test("Thread Haus gets the requested intake once, with required email and multiple checkbox answers",async()=>{
 const worker=await loadWorker(),{database,sqlite}=createD1Database();
 const id="b0e942b1-8c8c-4182-a761-7ac767fad66f",ownerId="eace105c-1d58-4675-80c0-5d5c0827215d";
 sqlite.prepare("INSERT INTO taplex_users(id,email,display_name) VALUES(?,?,?)").run(ownerId,"thread-owner@example.com","Thread Haus");
 sqlite.prepare("INSERT INTO experiences(id,owner_user_id,slug,title,experience_type,status,visibility,logo,content_json) VALUES(?,?,'threadhaus-grand-opening','Thread Haus','general','published','public','/client-logo.png',?)").run(id,ownerId,JSON.stringify({contactCapture:true,signupNotifications:false,website:"https://www.threadhaus.co/",signupQuestions:[{id:"old",label:"Old question",type:"text",options:[],required:false}]}));
 const env={DB:database,ASSETS:{fetch:async()=>new Response("Not found",{status:404})},ADMIN_EMAIL:"admin@taplex.co"};
 const page=await request(worker,env,"/x/threadhaus-grand-opening");assert.equal(page.status,200);const html=await page.text();
 for(const text of ["1. What is your full name?","2. What is your email address?","3. What is your phone number?","Thread Haus Makers Atelier Sign-Up","Which services are you interested in?","No marketing updates","Instagram handle"])assert.ok(html.includes(text),text);
 assert.doesNotMatch(html,/Old question|>Message \(optional\)</);assert.match(html,/client-logo\.png/);
 const content=JSON.parse(sqlite.prepare("SELECT content_json FROM experiences WHERE id=?").get(id).content_json);assert.equal(content.signupQuestions.length,8);assert.equal(content.captureEmailRequired,true);assert.equal(content.capturePhoneRequired,true);assert.equal(content.captureMessage,false);assert.equal(content.website,"https://www.threadhaus.co/");
 const answers={"threadhaus-referral":["Friend or family"],"threadhaus-purpose":["Shop sustainable fashion","Just exploring!"],"threadhaus-services":["Custom clothing and design","Textile recycling or donations"],"threadhaus-updates":["Yes, email updates","Yes, SMS updates"]};
 const submit=(patch={})=>request(worker,env,"/api/experiences/contacts",{method:"POST",body:{slug:"threadhaus-grand-opening",name:"Full Visitor Name",email:"visitor@example.com",phone:"555-123-4567",answers,socials:{instagram:"@visitor"},consent:true,...patch}});
 assert.equal((await submit({email:"",phone:"555-123-4567"})).status,400);
 assert.equal((await submit({answers:{...answers,"threadhaus-purpose":[]}})).status,400);
 assert.equal((await submit({answers:{...answers,"threadhaus-purpose":["Invalid option"]}})).status,400);
 assert.equal((await submit({answers:{...answers,"threadhaus-updates":["No marketing updates","Yes, SMS updates"]}})).status,400);
 assert.equal((await submit({phone:""})).status,400,"phone is required as question 3");
 assert.equal((await submit({answers:{...answers,"threadhaus-services":[]}})).status,201,"question 6 is optional");
 assert.equal((await submit()).status,201,"checkbox answers can have multiple selections");
 const saved=JSON.parse(sqlite.prepare("SELECT responses_json FROM experience_contacts WHERE experience_id=? ORDER BY rowid DESC").get(id).responses_json);assert.equal(saved.questions.find(q=>q.id==="threadhaus-services").value.length,2);assert.equal(saved.socials[0].value,"@visitor");
 const owner=authHeaders("thread-owner@example.com","Thread Haus");const edited={...content,captureHeading:"Owner-edited heading"};
 sqlite.prepare("UPDATE experiences SET content_json=? WHERE id=?").run(JSON.stringify(edited),id);
 const next=await request(worker,env,"/x/threadhaus-grand-opening");assert.match(await next.text(),/Owner-edited heading/,"one-time setup must not override future owner edits");
 const inbox=await request(worker,env,"/api/experiences/contacts?id="+id,{headers:owner});assert.equal(inbox.status,200);assert.equal((await inbox.json()).contacts.length,2);
 sqlite.close();
});

test("client invitation signs the existing owner into an isolated editor without creating a profile",async()=>{
 const worker=await loadWorker(),{database,sqlite}=createD1Database();
 const env={DB:database,ASSETS:{fetch:async()=>new Response("Not found",{status:404})},ADMIN_EMAIL:"admin@taplex.co",RESEND_API_KEY:"mock-client-link"};
 const admin=authHeaders("admin@taplex.co","Admin"),ownerEmail="client-owner@example.com";
 async function create(title,email){const r=await request(worker,env,"/api/admin/experiences",{method:"POST",headers:admin,body:{action:"save",ownerEmail:email,title,experienceType:"business",status:"draft",content:{destinationMode:"page",contactCapture:true}}});assert.equal(r.status,200,await responseError(r));return (await r.json()).experience;}
 const own=await create("Client Owned Experience",ownerEmail),other=await create("Other Client Secret","other-owner@example.com");
 const anonymous=await request(worker,env,"/client/experiences?experience="+own.id);assert.equal(anonymous.status,200);assert.match(await anonymous.text(),/Email my access link/);
 assert.equal((await request(worker,env,"/api/experiences/client-access",{method:"POST",body:{id:own.id}})).status,401);
 assert.equal((await request(worker,env,"/api/experiences/client-access",{method:"POST",headers:authHeaders(ownerEmail,"Owner"),body:{id:own.id}})).status,403);
 const realFetch=globalThis.fetch;let email;
 globalThis.fetch=async(url,init)=>{if(String(url)==="https://api.resend.com/emails"){email=JSON.parse(init.body);return new Response("{}",{status:200});}return realFetch(url,init);};
 try{
  const invite=await request(worker,env,"/api/experiences/client-access",{method:"POST",headers:admin,body:{id:own.id}});assert.equal(invite.status,200,await responseError(invite));assert.deepEqual(email.to,[ownerEmail]);assert.match(email.subject,/Client Owned Experience/);assert.match(email.text,/personal TapLex profile is optional/);
  const link=email.text.match(/https:\/\/taplex\.co\/api\/auth\/magic\/verify\?token=[A-Za-z0-9_-]+/)[0];
  const verified=await request(worker,env,new URL(link).pathname+new URL(link).search);assert.equal(verified.status,303);assert.equal(verified.headers.get("location"),"/client/experiences?experience="+own.id);
  const cookie=verified.headers.get("set-cookie").split(";")[0],headers={cookie};
  const portal=await request(worker,env,verified.headers.get("location"),{headers});assert.equal(portal.status,200);const html=await portal.text();assert.match(html,/Client Owned Experience/);assert.doesNotMatch(html,/Other Client Secret|Assign an owned NFC tag|href="\/admin/);assert.match(html,/optional TapLex profile/);assert.match(html,/Signup &amp; layout/);
  assert.equal(sqlite.prepare("SELECT COUNT(*) n FROM profiles WHERE owner_email=?").get(ownerEmail).n,0,"email sign-in and editor do not create a personal profile");
  const save=await request(worker,env,"/api/experiences",{method:"POST",headers,body:{...own,content:{...own.content,captureEmailRequired:true,capturePhoneRequired:false,signupQuestions:[{id:"custom-client",label:"Client edited question",type:"checkboxes",required:false,options:["One","Two"]}],layoutOrder:["signup","header"]}}});assert.equal(save.status,200,await responseError(save));const saved=(await save.json()).experience;assert.equal(saved.content.signupQuestions[0].label,"Client edited question");assert.equal(saved.content.capturePhoneRequired,false);
  const denied=await request(worker,env,"/api/experiences",{method:"POST",headers,body:{...other,title:"Hijack"}});assert.equal(denied.status,400);
  assert.equal((await request(worker,env,"/api/admin/nfc",{headers})).status,403);
  assert.equal((await request(worker,env,"/api/experiences/contacts?id="+own.id,{headers})).status,200);
  assert.equal((await request(worker,env,"/api/experiences/contacts?id="+other.id,{headers})).status,404);
  const replay=await request(worker,env,new URL(link).pathname+new URL(link).search);assert.match(replay.headers.get("location"),/\/login\?error=/);
 }finally{globalThis.fetch=realFetch;sqlite.close();}
});

test("admin resolver destination and extra page links save separately without changing the permanent tap URL",async()=>{
 const worker=await loadWorker(),{database,sqlite}=createD1Database();
 const env={DB:database,ASSETS:{fetch:async()=>new Response("Not found",{status:404})},ADMIN_EMAIL:"admin@taplex.co"},admin=authHeaders("admin@taplex.co","Admin");
 const create=await request(worker,env,"/api/admin/experiences",{method:"POST",headers:admin,body:{action:"save",title:"Separate Links QA",experienceType:"business",status:"published",content:{destinationMode:"page",website:"https://example.com/company",pageLinks:[{id:"booking",label:"Book a workshop",url:"https://example.com/book",enabled:true},{id:"hidden",label:"Hidden button",url:"https://example.com/hidden",enabled:false}]}}});assert.equal(create.status,200,await responseError(create));const p=(await create.json()).experience;
 const path="/x/"+p.slug;const page=await request(worker,env,path);const html=await page.text();assert.match(html,/href="https:\/\/example.com\/book"/);assert.doesNotMatch(html,/href="https:\/\/example.com\/hidden"/);
 const batch=await request(worker,env,"/api/admin/nfc",{method:"POST",headers:admin,body:{experienceId:p.id,productType:"NFC Wristband",batchPurpose:"custom",sku:"LINKQA",batchNumber:"LINKQA",quantity:1}});assert.equal(batch.status,201,await responseError(batch));const band=(await batch.json()).units[0],permanent=band.url;
 const tap=await request(worker,env,new URL(permanent).pathname);assert.equal(new URL(tap.headers.get("location"),ORIGIN).pathname,path);
 const edit=await request(worker,env,"/api/admin/experiences",{method:"POST",headers:admin,body:{...p,action:"save",status:"published",content:{...p.content,destinationMode:"external",destinationUrl:"https://example.com/new-destination",pageLinks:[{id:"booking",label:"Updated workshop",url:"https://example.com/new-book",enabled:true}]}}});assert.equal(edit.status,200,await responseError(edit));const updated=(await edit.json()).experience;assert.equal(updated.slug,p.slug);
 const redirect=await request(worker,env,path);assert.equal(redirect.headers.get("location"),"https://example.com/new-destination");
 const again=await request(worker,env,new URL(permanent).pathname);assert.equal(new URL(again.headers.get("location"),ORIGIN).pathname,path,"physical tag still resolves through the same experience");
 const preview=await request(worker,env,path+"?preview=1",{headers:admin});assert.match(await preview.text(),/href="https:\/\/example.com\/new-book"/);
 const invalid=await request(worker,env,"/api/admin/experiences",{method:"POST",headers:admin,body:{...updated,action:"save",content:{...updated.content,pageLinks:[{id:"bad",label:"Bad",url:"javascript:alert(1)",enabled:true}]}}});assert.equal(invalid.status,400);
 const restored=await request(worker,env,"/api/admin/experiences",{method:"POST",headers:admin,body:{...updated,action:"save",content:{...updated.content,destinationMode:"page",destinationUrl:"",layoutOrder:["links","header"]}}});assert.equal(restored.status,200);const result=(await restored.json()).experience;assert.equal(result.content.layoutOrder[0],"links");assert.equal(result.content.pageLinks[0].label,"Updated workshop");
 assert.equal(sqlite.prepare("SELECT resolver_token FROM nfc_units WHERE id=?").get(band.id).resolver_token,new URL(permanent).pathname.split("/").pop());sqlite.close();
});

test('profile edits preserve video and service IDs; bookings persist and notify only their owner', async () => {
  const worker = await loadWorker();
  const {database,sqlite} = createD1Database();
  const env = {ASSETS:{fetch:async()=>new Response('Not found',{status:404})},DB:database,RESEND_API_KEY:'mock-booking-key'};
  const owner = authHeaders('booking-owner@example.com','Owner');
  const profile = await createProfile(worker,env,owner,sqlite);
  sqlite.prepare("UPDATE profiles SET plan='pro' WHERE id=?").run(profile.id);
  const videoId=randomUUID(),serviceId=randomUUID();
  const links=[{id:videoId,kind:'video',platform:'youtube',title:'First video',url:'https://www.youtube.com/watch?v=abc123',active:true},{id:serviceId,kind:'booking',platform:'taplex',title:'Haircut',url:'https://taplex.co/booking',description:'Original',priceLabel:'$40',durationMinutes:30,active:true}];
  let response=await request(worker,env,'/api/profile',{method:'PUT',headers:owner,body:{...profile,published:true,links}});
  assert.equal(response.status,200,await responseError(response));
  const saved=(await response.json()).profile;
  response=await request(worker,env,'/api/profile',{method:'PUT',headers:owner,body:{...saved,links:saved.links.map(link=>link.id===videoId?{...link,title:'Updated video',url:'https://www.youtube.com/watch?v=new123'}:{...link,title:'Signature haircut',priceLabel:'$55',durationMinutes:45})}});
  assert.equal(response.status,200,await responseError(response));
  const updated=(await response.json()).profile;
  assert.equal(updated.links.find(x=>x.id===videoId).title,'Updated video');
  assert.equal(updated.links.find(x=>x.id===serviceId).durationMinutes,45);
  const originalFetch=globalThis.fetch;const mail=[];
  globalThis.fetch=async(url,init)=>{assert.equal(url,'https://api.resend.com/emails');mail.push(JSON.parse(init.body));return new Response('{"id":"mock-email"}');};
  try {
    const date=new Date(Date.now()+86400000).toISOString().slice(0,10);
    const details={handle:updated.handle,serviceId,requestedDate:date,requestedTime:'11:00',customerName:'Test Customer',customerEmail:'test-customer@example.com'};
    response=await request(worker,env,'/api/public/bookings',{method:'POST',headers:publicWriteHeaders('192.0.2.21'),body:details});
    assert.equal(response.status,201,await responseError(response));
    const booking=(await response.json()).booking;
    assert.equal(mail.length,1);assert.deepEqual(mail[0].to,['booking-owner@example.com']);assert.match(mail[0].text,/Signature haircut/);
    assert.equal(sqlite.prepare('SELECT status FROM booking_email_notifications WHERE booking_id=?').get(booking.id).status,'sent');
    globalThis.fetch=async()=>new Response('{}',{status:503});
    response=await request(worker,env,'/api/public/bookings',{method:'POST',headers:publicWriteHeaders('192.0.2.21'),body:{...details,requestedTime:'12:00'}});
    assert.equal(response.status,201,'email failure must not lose booking');
    const failed=(await response.json()).booking;
    assert.equal(sqlite.prepare('SELECT status FROM booking_email_notifications WHERE booking_id=?').get(failed.id).status,'pending');
    globalThis.fetch=async()=>new Response('{"id":"retry-email"}');
    response=await request(worker,env,'/api/profile/bookings',{headers:owner});assert.equal(response.status,200);
    assert.equal(sqlite.prepare('SELECT status FROM booking_email_notifications WHERE booking_id=?').get(failed.id).status,'sent');
  } finally {globalThis.fetch=originalFetch;sqlite.close();}
});

test('Pro profiles save multiple featured YouTube videos and keep non-embeddable links', async () => {
  const worker = await loadWorker();
  const {database,sqlite} = createD1Database();
  const env={ASSETS:{fetch:async()=>new Response('Not found',{status:404})},DB:database};
  const owner=authHeaders('videos@example.com','Video Owner');
  const profile=await createProfile(worker,env,owner,sqlite);
  sqlite.prepare("UPDATE profiles SET plan='pro' WHERE id=?").run(profile.id);
  const urls=['https://youtu.be/abcdef12345?si=share','https://www.youtube.com/watch?v=ghijkl67890','https://www.youtube.com/@artist','https://www.youtube-nocookie.com/embed/mnopqr12345'];
  const links=urls.map((url,index)=>({id:randomUUID(),kind:'video',platform:'youtube',title:`Featured video ${index+1}`,url,active:true}));
  let response=await request(worker,env,'/api/profile',{method:'PUT',headers:owner,body:{...profile,published:true,links}});
  assert.equal(response.status,200,await responseError(response));
  const saved=(await response.json()).profile;
  assert.equal(saved.links.filter(x=>x.kind==='video').length,4);
  assert.deepEqual(saved.links.map(x=>x.id),links.map(x=>x.id));
  response=await request(worker,env,`/p/${saved.handle}`);
  assert.equal(response.status,200);const html=await response.text();
  for(const link of links) assert.ok(html.includes(link.title),link.title);
  assert.match(html,/public-video-fallback/);
  assert.match(html,/youtube-nocookie.com\/embed\/mnopqr12345/);
  response=await request(worker,env,'/api/profile',{method:'PUT',headers:owner,body:{...saved,links:[{...links[0],url:'https://attacker.example/watch?v=abcdef12345'}]}});
  assert.equal(response.status,400,'unrelated domains remain rejected');
  assert.equal(sqlite.prepare("SELECT COUNT(*) total FROM profile_links WHERE profile_id=?").get(saved.id).total,4);
  sqlite.close();
});
