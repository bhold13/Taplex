import { ensureDatabaseSchema } from "@/lib/database";
import { requireDatabase, runtimeEnv } from "@/lib/runtime";

const requiredTables = [
  "nfc_batches",
  "nfc_units",
  "nfc_destinations",
  "nfc_music_experiences",
  "nfc_tap_events",
  "nfc_conversion_events",
  "nfc_leads",
  "nfc_transfers",
  "nfc_audit_logs",
  "event_nfc_events",
  "event_nfc_tags",
  "event_nfc_taps",
];

export async function nfcHealthCheck() {
  await ensureDatabaseSchema();
  const db = requireDatabase();
  const rows = await db.prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name IN (${requiredTables.map(() => "?").join(",")})`)
    .bind(...requiredTables).all<{ name: string }>();
  const present = new Set((rows.results ?? []).map((row) => row.name));
  const missingTables = requiredTables.filter((table) => !present.has(table));
  const unitColumns = await db.prepare("PRAGMA table_info(nfc_units)").all<{ name: string }>();
  const requiredUnitColumns = ["resolver_token", "claim_token_hash", "destination_id", "programming_status", "verified_at", "locked_at"];
  const columnSet = new Set((unitColumns.results ?? []).map((column) => column.name));
  const missingColumns = requiredUnitColumns.filter((column) => !columnSet.has(column));
  const analyticsConfigured = Boolean(runtimeEnv.TAP_ANALYTICS_SALT);
  const healthy = missingTables.length === 0 && missingColumns.length === 0 && analyticsConfigured;
  return {
    status: healthy ? "ok" : "degraded",
    application: "running",
    database: "reachable",
    resolver: { general: "/t/{secure-random-token}", event: "/e/{eventCode}/{tagCode}", available: missingTables.length === 0 && missingColumns.length === 0 },
    schema: { requiredTables: requiredTables.length, missingTables, missingColumns },
    configuration: {
      analyticsSalt: analyticsConfigured,
      externalDestinationAllowlist: Boolean(runtimeEnv.NFC_ALLOWED_DESTINATION_HOSTS),
      eventDestinationAllowlist: Boolean(runtimeEnv.EVENT_NFC_ALLOWED_DESTINATION_HOSTS),
      mediaAllowlist: Boolean(runtimeEnv.NFC_MEDIA_ALLOWED_HOSTS),
    },
  };
}
