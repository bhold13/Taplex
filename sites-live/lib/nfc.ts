import {authenticateSecureTag} from "@/lib/nfc-secure";
import type { TapLexUser } from "@/lib/taplex-auth";
import { ensureDatabaseSchema } from "@/lib/database";
import { getOrCreateProfile } from "@/lib/profiles";
import { deleteStoredImage } from "@/lib/media";
import { requireDatabase, runtimeEnv } from "@/lib/runtime";
import {
  cleanSingleLine,
  maskedEmail,
  normalizeEmail,
  secureRandomToken,
  sha256Base64Url,
} from "@/lib/security";
import { enforceRateLimit, requestFingerprint } from "@/lib/taplex-auth";
import {
  NFC_TOKEN_PATTERN,
  canonicalOrigin,
  cleanCode,
  createClaimCode,
  validatedNfcDestination,
  createResolverToken,
  nfcStatuses,
  normalizeClaimCode,
  permanentResolverUrl,
  requestIdentifier,
  resolverHash,
  safeFilename,
  type NfcStatus,
} from "@/lib/nfc-core";
import {
  createProfileDestinationForClaim,
  saveOwnerNfcDestination,
} from "@/lib/nfc-experiences";

export { findNfcTagBySlug, type PublicNfcTag } from "@/lib/nfc-experiences";
export { recordNfcTap } from "@/lib/nfc-analytics";
export { nfcStatuses, type NfcStatus } from "@/lib/nfc-core";

type NfcRow = {
  id: string;
  batch_id: string;
  serial_number: string;
  resolver_token: string | null;
  slug_hash: string;
  claim_token_hash: string | null;
  claim_token_used_at: string | null;
  claim_token_expires_at: string | null;
  nfc_uid: string | null;
  status: NfcStatus;
  status_before_freeze: NfcStatus | null;
  owner_user_id: string | null;
  profile_id: string | null;
  destination_id: string | null;
  experience_type: string;
  programming_status: string;
  writable_status: string;
  programmed_at: string | null;
  verified_at: string | null;
  installed_at: string | null;
  locked_at: string | null;
  order_id: string | null;
  purchaser_email: string | null;
  replacement_for_id: string | null;
  replaced_by_id: string | null;
  claimed_at: string | null;
  activated_at: string | null;
  last_tapped_at: string | null;
  tap_count: number;
  created_at: string;
  updated_at: string;
  batch_number: string;
  product_type: string;
  form_factor: string;
  chip_type: string;
  secure_public_id: string|null;
  secure_uid_hex: string|null;
  secure_key_state: string|null;
  secure_sdm_mode: string|null;
  secure_destination_kind: string|null;
  secure_verified_tap_count: number;
  secure_replay_count: number;
  secure_invalid_count: number;
  last_verified_counter: number|null;
  last_verified_at: string|null;
  security_mode: string;
  security_status: string;
  color: string;
  sku: string;
  owner_email: string | null;
  owner_name: string | null;
  profile_handle: string | null;
  destination_name: string | null;
  destination_type: string | null;
  destination_path: string | null;
};

export async function createNfcBatch(
  actorEmail: string,
  raw: Record<string, unknown>,
  request: Request,
) {
  await ensureDatabaseSchema();
  const productType = cleanSingleLine(raw.productType, 60);
  const formFactor =
    cleanSingleLine(raw.formFactor, 40) ||
    productType.toLowerCase().replace(/^nfc\s+/, "") ||
    "tag";
  const securityMode = raw.securityMode === "NTAG424DNA" ? "NTAG424DNA" : "STANDARD";
  const chipType = securityMode === "NTAG424DNA" ? "NTAG 424 DNA" : cleanSingleLine(raw.chipType, 40) || "NTAG213";
  const batchPurpose = String(raw.batchPurpose || (raw.experienceId ? "experience" : "profile"));
  if (!["profile","experience","music","event","membership","product","custom"].includes(batchPurpose)) throw new Error("Choose a batch purpose.");
  const color = cleanSingleLine(raw.color, 40);
  const sku = cleanCode(raw.sku, 24);
  const batchNumber = cleanCode(raw.batchNumber, 32);
  const supplier = cleanSingleLine(raw.supplier, 100);
  const purchaseDate = validDateOnly(raw.purchaseDate);
  const notes = cleanSingleLine(raw.notes, 500);
  const batchStatus = ["active", "hold", "closed"].includes(
    String(raw.batchStatus),
  )
    ? String(raw.batchStatus)
    : "active";
  const quantity = Number(raw.quantity);
  const initialStatus: NfcStatus =
    raw.status === "inventory"
      ? "inventory"
      : raw.status === "draft"
        ? "draft"
        : "unclaimed";
  const purchaserEmail = normalizeOptionalEmail(raw.purchaserEmail);
  const orderId = cleanSingleLine(raw.orderId, 80) || null;
  if (!productType || !sku || !batchNumber)
    throw new Error("Product type, SKU, and batch number are required.");
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 500)
    throw new Error("Batch quantity must be between 1 and 500.");

  const db = requireDatabase();
  const experienceId = cleanSingleLine(raw.experienceId, 80);
  let experience: {
    id: string;
    slug: string;
    title: string;
    experience_type: string;
    owner_user_id: string;
    owner_email: string;
  } | null = null;
  let eventId: string | null = null;
  if (experienceId) {
    experience = await db
      .prepare(
        `SELECT e.id,e.slug,e.title,e.experience_type,e.owner_user_id,u.email owner_email FROM experiences e
      JOIN taplex_users u ON u.id=e.owner_user_id WHERE e.id=? LIMIT 1`,
      )
      .bind(experienceId)
      .first<{
        id: string;
        slug: string;
        title: string;
        experience_type: string;
        owner_user_id: string;
        owner_email: string;
      }>();
    if (!experience)
      throw new Error(
        "Experience not found. Reopen it before creating a batch.",
      );
    if (raw.eventCode) {
      const event = await db
        .prepare("SELECT id FROM event_nfc_events WHERE event_code=?")
        .bind(String(raw.eventCode))
        .first<{ id: string }>();
      if (!event) throw new Error("Choose an existing event code.");
      eventId = event.id;
    }
  }
  if (experience && ["music","event","membership","product"].includes(batchPurpose) && experience.experience_type !== batchPurpose && !(batchPurpose === "product" && experience.experience_type === "store")) throw new Error("Choose an existing experience matching this batch purpose.");
  const requestedUrl=String(raw.destinationUrl||"").trim();
  if(requestedUrl&&experience)throw new Error("Choose an experience or a website URL, not both.");
  if(requestedUrl&&batchPurpose!=="custom")throw new Error("Choose Company website / URL as the batch purpose for a direct URL batch.");
  let website:{owner_user_id:string;title:string;path:string;internal:boolean}|null=null;
  if(requestedUrl){
    let normalized=requestedUrl;const url=new URL(requestedUrl);
    if(url.protocol!=="https:")throw new Error("Use a public HTTPS website URL.");
    if(["taplex.co","www.taplex.co"].includes(url.hostname)&&!url.username&&!url.password)normalized=url.pathname+url.search+url.hash;
    const safe=validatedNfcDestination(normalized,[]);if(!safe||/^\/(s|t|e)(\/|\?|$)/.test(safe))throw new Error("Use a safe website URL, not a resolver or private TapLex page.");
    const account=await getOrCreateTaplexAccount({email:actorEmail,displayName:actorEmail,fullName:actorEmail,authSource:"chatgpt"});
    if(purchaserEmail&&purchaserEmail!==normalizeEmail(actorEmail))throw new Error("Direct URL batches belong to your admin account. Transfer them separately for another owner.");
    website={owner_user_id:account.id,title:cleanSingleLine(raw.destinationName,100)||url.hostname,path:safe,internal:safe.startsWith("/")};
  }
  const profileClaims=!experience&&!website&&batchPurpose==="profile";
  const target=experience?{owner_user_id:experience.owner_user_id,title:experience.title,path:`/x/${experience.slug}`,internal:true}:website;
  const targetType=experience?"experience":website?(website.internal?"internal_page":"external_url"):"custom";
  const existing = await db
    .prepare("SELECT id FROM nfc_batches WHERE batch_number=? LIMIT 1")
    .bind(batchNumber)
    .first<{ id: string }>();
  if (existing) throw new Error("That batch number already exists.");
  const batchId = crypto.randomUUID();
  const now = new Date().toISOString();
  const units: Array<{
    id: string;
    serialNumber: string;
    url: string;
    claimCode: string;
    qrFilename: string;
  }> = [];
  const statements: D1PreparedStatement[] = [
    db
      .prepare(
        `INSERT INTO nfc_batches
      (id,batch_number,supplier,purchase_date,chip_type,product_type,form_factor,color,sku,quantity,notes,status,created_by_email,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      )
      .bind(
        batchId,
        batchNumber,
        supplier,
        purchaseDate,
        chipType,
        productType,
        formFactor,
        color,
        sku,
        quantity,
        notes,
        batchStatus,
        normalizeEmail(actorEmail),
        now,
        now,
      ),
  ];
  statements.push(db.prepare("UPDATE nfc_batches SET batch_purpose=?,security_mode=? WHERE id=?").bind(batchPurpose,securityMode,batchId));
  if (securityMode === "NTAG424DNA") statements.push(db.prepare("INSERT OR IGNORE INTO nfc_security_profiles(id,name,sdm_format) VALUES('taplex-secure-default','TapLex Secure Default','ENCRYPTED_PICC_EMPTY_MAC')"));
  for (let index = 1; index <= quantity; index += 1) {
    const resolverToken = createResolverToken();
    const claimCode = ""; // New batches activate through the signed-in account, without a separate code.
    const serialNumber = `${sku}-${batchNumber}-${String(index).padStart(Math.max(4, String(quantity).length), "0")}`;
    const id = crypto.randomUUID();
    if (target) {
      const destinationId = crypto.randomUUID(),
        publicToken = `nfc_${secureRandomToken(24)}`;
      statements.push(
        db
          .prepare(
            `INSERT INTO nfc_destinations
        (id,public_token,owner_user_id,name,experience_type,internal_path,external_url,active,configuration_json,created_at,updated_at)
        VALUES (?,?,?,?,?,?,?,1,?,?,?)`,
          )
          .bind(
            destinationId,
            publicToken,
            target.owner_user_id,
            target.title,
            targetType,
            target.internal?target.path:null,
            target.internal?null:target.path,
            JSON.stringify(experience?{ experienceId: experience.id }:{}),
            now,
            now,
          ),
      );
      statements.push(
        db
          .prepare(
            `INSERT INTO nfc_units
        (id,batch_id,serial_number,resolver_token,slug_hash,claim_token_hash,status,owner_user_id,destination_id,claimed_at,activated_at,
         sku,chip_type,product_type,form_factor,color,experience_type,programming_status,writable_status,created_at,updated_at)
        VALUES (?,?,?,?,?,NULL,'active',?,?,?,?,?,?,?,?,?,?,'unprogrammed','writable',?,?)`,
          )
          .bind(
            id,
            batchId,
            serialNumber,
            resolverToken,
            await resolverHash(resolverToken),
            target.owner_user_id,
            destinationId,
            now,
            now,
            sku,
            chipType,
            productType,
            formFactor,
            color,
            targetType,
            now,
            now,
          ),
      );
    } else {
      statements.push(
        db
          .prepare(
            `INSERT INTO nfc_units
        (id,batch_id,serial_number,resolver_token,slug_hash,claim_token_hash,status,order_id,purchaser_email,
         sku,chip_type,product_type,form_factor,color,experience_type,programming_status,writable_status,created_at,updated_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'unprogrammed','writable',?,?)`,
          )
          .bind(
            id,
            batchId,
            serialNumber,
            resolverToken,
            await resolverHash(resolverToken),
            null,
            profileClaims?initialStatus:"inventory",
            orderId,
            purchaserEmail,
            sku,
            chipType,
            productType,
            formFactor,
            color,
            profileClaims?"taplex_profile":"custom",
            now,
            now,
          ),
      );
    }
    if (securityMode === "NTAG424DNA") statements.push(db.prepare("UPDATE nfc_units SET security_mode='NTAG424DNA',security_status='NOT_CONFIGURED',security_profile_id='taplex-secure-default' WHERE id=?").bind(id));
    if (experienceId)
      statements.push(
        db
          .prepare(
            "INSERT INTO experience_connections(id,experience_id,unit_id,event_id) VALUES(?,?,?,?)",
          )
          .bind(experienceId + ":unit:" + id, experienceId, id, eventId),
      );
    units.push({
      id,
      serialNumber,
      url: permanentResolverUrl(resolverToken, request),
      claimCode,
      qrFilename: `${safeFilename(serialNumber)}.png`,
    });
  }
  if (experienceId && eventId)
    statements.push(
      db
        .prepare(
          "INSERT OR IGNORE INTO experience_connections(id,experience_id,event_id) VALUES(?,?,?)",
        )
        .bind(experienceId + ":event:" + eventId, experienceId, eventId),
    );
  statements.push(
    await auditStatement({
      batchId,
      actorEmail,
      actorRole: "admin",
      action: "batch.created",
      metadata: {
        batchNumber,
        productType,
        formFactor,
        chipType,
        color,
        sku,
        quantity,
        initialStatus: target ? "active" : profileClaims?initialStatus:"inventory",
        batchKind: experience ? "experience" : website?"website":profileClaims?"profile_claim":"unassigned",
        experienceId: experience?.id || null,
        supplier,
        batchStatus,
      },
      request,
    }),
  );
  await db.batch(statements);
  return {
    batch: {
      id: batchId,
      batchNumber,
      productType,
      formFactor,
      chipType,
      color,
      sku,
      quantity,
      status: batchStatus,
    },
    units,
  };
}

export async function listNfcInventory(
  filters: {
    search?: string;
    status?: string;
    productType?: string;
    experienceId?: string;
  } = {},
  request?: Request,
) {
  await ensureDatabaseSchema();
  const clauses: string[] = [];
  const values: unknown[] = [];
  if (filters.experienceId) {
    clauses.push(
      "EXISTS (SELECT 1 FROM experience_connections ec WHERE ec.unit_id=u.id AND ec.experience_id=?)",
    );
    values.push(filters.experienceId);
  }
  const search = cleanSingleLine(filters.search, 100).toLowerCase();
  if (search) {
    const tokenHash = NFC_TOKEN_PATTERN.test(filters.search?.trim() ?? "")
      ? await resolverHash(filters.search!.trim())
      : null;
    clauses.push(`(LOWER(u.serial_number) LIKE ? OR LOWER(COALESCE(o.email,'')) LIKE ? OR LOWER(COALESCE(o.display_name,'')) LIKE ?
      OR LOWER(COALESCE(u.order_id,'')) LIKE ? OR LOWER(b.batch_number) LIKE ? OR LOWER(COALESCE(u.color,b.color,'')) LIKE ?
      OR LOWER(u.status) LIKE ? OR LOWER(COALESCE(u.sku,b.sku,'')) LIKE ? OR LOWER(COALESCE(u.nfc_uid,'')) LIKE ?
      OR LOWER(COALESCE(u.product_type,b.product_type,'')) LIKE ?${tokenHash ? " OR u.slug_hash=?" : ""})`);
    for (let index = 0; index < 10; index += 1) values.push(`%${search}%`);
    if (tokenHash) values.push(tokenHash);
  }
  if (nfcStatuses.includes(filters.status as NfcStatus)) {
    clauses.push("u.status=?");
    values.push(filters.status);
  }
  const productType = cleanSingleLine(filters.productType, 60);
  if (productType) {
    clauses.push("LOWER(COALESCE(NULLIF(u.product_type,''),b.product_type))=?");
    values.push(productType.toLowerCase());
  }
  const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
  const result = await requireDatabase()
    .prepare(
      `SELECT u.*,b.batch_number,
      COALESCE(NULLIF(u.product_type,''),b.product_type) product_type,
      COALESCE(NULLIF(u.form_factor,''),b.form_factor) form_factor,
      COALESCE(NULLIF(u.chip_type,''),b.chip_type) chip_type,
      COALESCE(NULLIF(u.color,''),b.color) color,COALESCE(NULLIF(u.sku,''),b.sku) sku,
      o.email owner_email,o.display_name owner_name,p.handle profile_handle,d.name destination_name,
      d.experience_type destination_type,COALESCE(d.internal_path,d.external_url) destination_path
    FROM nfc_units u JOIN nfc_batches b ON b.id=u.batch_id
    LEFT JOIN taplex_users o ON o.id=u.owner_user_id LEFT JOIN profiles p ON p.id=u.profile_id
    LEFT JOIN nfc_destinations d ON d.id=u.destination_id
    ${where} ORDER BY u.created_at DESC,u.serial_number ASC LIMIT 500`,
    )
    .bind(...values)
    .all<NfcRow>();
  return (result.results ?? []).map((row) => adminUnit(row, request));
}

export async function listNfcAuditLogs() {
  await ensureDatabaseSchema();
  const result = await requireDatabase()
    .prepare(
      `SELECT a.id,a.unit_id,a.batch_id,a.actor_email,a.actor_user_id,a.actor_role,
      a.action,a.metadata_json,a.request_id,a.created_at,u.serial_number,b.batch_number
    FROM nfc_audit_logs a LEFT JOIN nfc_units u ON u.id=a.unit_id LEFT JOIN nfc_batches b ON b.id=a.batch_id
    ORDER BY a.created_at DESC LIMIT 200`,
    )
    .all<Record<string, unknown>>();
  return result.results ?? [];
}

export async function claimNfcTag(
  slug: string,
  _rawClaimCode: unknown,
  user: TapLexUser,
  request: Request,
  requestedProfileId?: unknown,
) {
  if (!NFC_TOKEN_PATTERN.test(slug))
    throw new Error("This TapLex activation link is invalid.");
  await ensureDatabaseSchema();
  const slugHash = await resolverHash(slug);
  const fingerprint = await requestFingerprint(request);
  await enforceRateLimit(`tag-claim:${slugHash}:${fingerprint}`, 10);
  const db = requireDatabase();
  const unit = await db
    .prepare(
      `SELECT u.id,u.status,u.owner_user_id,u.purchaser_email,u.claim_token_hash,u.claim_token_used_at,u.claim_token_expires_at,
      b.created_by_email
    FROM nfc_units u JOIN nfc_batches b ON b.id=u.batch_id WHERE u.slug_hash=? LIMIT 1`,
    )
    .bind(slugHash)
    .first<{
      id: string;
      status: NfcStatus;
      owner_user_id: string | null;
      purchaser_email: string | null;
      claim_token_hash: string | null;
      claim_token_used_at: string | null;
      claim_token_expires_at: string | null;
      created_by_email: string | null;
    }>();
  if (!unit) throw new Error("This TapLex product could not be found.");
  const account = await getOrCreateTaplexAccount(user);
  if (
    unit.purchaser_email &&
    normalizeEmail(unit.purchaser_email) !== account.email
  ) {
    throw new Error(
      `This product is reserved for ${maskedEmail(unit.purchaser_email)}. Sign in with the purchaser email or contact TapLex support.`,
    );
  }
  if (unit.status === "active" && unit.owner_user_id === account.id) {
    const current = await ownedUnit(unit.id, account.id);
    return {
      alreadyOwned: true,
      unitId: unit.id,
      profileId: current?.profile_id,
      handle: current?.profile_handle,
      setupUrl: `/claim/setup?unit=${encodeURIComponent(unit.id)}`,
    };
  }
  if (unit.status !== "unclaimed" || unit.owner_user_id)
    throw new Error(statusMessage(unit.status));

  // Signed-in possession of the permanent tag link activates released inventory.
  // Purchaser reservations and existing ownership are still enforced above.
  const claimMode = "account";

  const defaultProfile = await getOrCreateProfile(user);
  const profileId = await ownedProfileId(
    account.email,
    requestedProfileId,
    defaultProfile.id,
  );
  const now = new Date().toISOString();
  const result = await db
    .prepare(
      `UPDATE nfc_units SET status='active',owner_user_id=?,profile_id=?,claimed_at=?,activated_at=?,
      claim_token_used_at=CASE WHEN claim_token_hash IS NOT NULL THEN ? ELSE claim_token_used_at END,updated_at=?
    WHERE id=? AND status='unclaimed' AND owner_user_id IS NULL
      AND (LOWER(purchaser_email)=? OR purchaser_email IS NULL)`,
    )
    .bind(
      account.id,
      profileId,
      now,
      now,
      now,
      now,
      unit.id,
      account.email,
    )
    .run();
  if (!result.meta?.changes)
    throw new Error(
      "This product was just claimed by another account or its reservation changed.",
    );
  try {
    await createProfileDestinationForClaim(
      unit.id,
      account.email,
      profileId,
      request,
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "nfc.claim.destination_failed",
        requestId: requestIdentifier(request),
        unitId: unit.id,
        message: error instanceof Error ? error.message : "unknown",
      }),
    );
  }
  await writeAudit({
    unitId: unit.id,
    actorEmail: account.email,
    actorUserId: account.id,
    actorRole: "user",
    action: "unit.claimed",
    metadata: { profileId, claimMode },
    request,
  });
  const connected = await ownedUnit(unit.id, account.id);
  return {
    alreadyOwned: false,
    unitId: unit.id,
    profileId,
    handle: connected?.profile_handle,
    setupUrl: `/claim/setup?unit=${encodeURIComponent(unit.id)}`,
  };
}

export async function canCreatorClaimNfcTag(slug: string, email: string) {
  if (!NFC_TOKEN_PATTERN.test(slug)) return false;
  await ensureDatabaseSchema();
  const row = await requireDatabase()
    .prepare(
      `SELECT 1 allowed FROM nfc_units u
    JOIN nfc_batches b ON b.id=u.batch_id
    WHERE u.slug_hash=? AND u.status='unclaimed' AND u.owner_user_id IS NULL
      AND u.purchaser_email IS NULL AND LOWER(b.created_by_email)=? LIMIT 1`,
    )
    .bind(await resolverHash(slug), normalizeEmail(email))
    .first<{ allowed: number }>();
  return Boolean(row?.allowed);
}

export async function adminNfcAction(
  actorEmail: string,
  raw: Record<string, unknown>,
  request: Request,
) {
  await ensureDatabaseSchema();
  const unitId = String(raw.unitId ?? "");
  const action = String(raw.action ?? "");
  const db = requireDatabase();
  const unit = await getNfcRow(unitId);
  if (!unit) throw new Error("NFC product not found.");
  const now = new Date().toISOString();
  const actorUserId = await actorIdentifier(actorEmail, "admin");
  if (unit.status === "retired")
    throw new Error(
      "This product is retired and its permanent identity is locked from ordinary inventory changes.",
    );

  if (action === "attach_experience") {
    const experienceId = cleanSingleLine(raw.experienceId, 80);
    const experience = await db
      .prepare(
        `SELECT e.id,e.slug,e.title,e.owner_user_id FROM experiences e WHERE e.id=? LIMIT 1`,
      )
      .bind(experienceId)
      .first<{
        id: string;
        slug: string;
        title: string;
        owner_user_id: string;
      }>();
    if (!experience)
      throw new Error("Experience not found. Reopen it and try again.");
    const destinationId = unit.destination_id || crypto.randomUUID(),
      publicToken = `nfc_${secureRandomToken(24)}`;
    const destination = unit.destination_id
      ? db
          .prepare(
            `UPDATE nfc_destinations SET owner_user_id=?,name=?,experience_type='experience',internal_path=?,external_url=NULL,
          active=1,configuration_json=?,updated_at=? WHERE id=?`,
          )
          .bind(
            experience.owner_user_id,
            experience.title,
            `/x/${experience.slug}`,
            JSON.stringify({ experienceId }),
            now,
            destinationId,
          )
      : db
          .prepare(
            `INSERT INTO nfc_destinations(id,public_token,owner_user_id,name,experience_type,internal_path,active,configuration_json,created_at,updated_at)
          VALUES(?,?,?,?,'experience',?,1,?,?,?)`,
          )
          .bind(
            destinationId,
            publicToken,
            experience.owner_user_id,
            experience.title,
            `/x/${experience.slug}`,
            JSON.stringify({ experienceId }),
            now,
            now,
          );
    await db.batch([
      destination,
      db
        .prepare(
          `UPDATE nfc_units SET owner_user_id=?,profile_id=NULL,destination_id=?,experience_type='experience',status='active',
        purchaser_email=NULL,claim_token_hash=NULL,claim_token_used_at=NULL,claimed_at=COALESCE(claimed_at,?),activated_at=COALESCE(activated_at,?),updated_at=? WHERE id=?`,
        )
        .bind(experience.owner_user_id, destinationId, now, now, now, unit.id),
      db
        .prepare(
          "INSERT OR IGNORE INTO experience_connections(id,experience_id,unit_id) VALUES(?,?,?)",
        )
        .bind(experienceId + ":unit:" + unit.id, experienceId, unit.id),
      await auditStatement({
        unitId: unit.id,
        actorEmail,
        actorUserId,
        actorRole: "admin",
        action: "unit.experience_attached",
        metadata: { experienceId, previousStatus: unit.status },
        request,
      }),
    ]);
    return {
      unit: await getNfcAdminUnit(unit.id, request),
      message: "Experience tag activated. No customer claim is required.",
    };
  }

  if (action === "reset") {
    const reason = cleanSingleLine(raw.reason, 240) || null;
    if (unit.status === "frozen" && raw.confirmFrozen !== true)
      throw new Error(
        "This product is frozen. Confirm the extra frozen-tag warning before resetting it.",
      );
    await enforceRateLimit(
      `admin-tag-reset:${actorUserId}:${await requestFingerprint(request)}`,
      30,
    );
    const claimCode = createClaimCode();
    await db.batch([
      db
        .prepare(
          "UPDATE nfc_transfers SET status='cancelled' WHERE unit_id=? AND status='pending'",
        )
        .bind(unit.id),
      db
        .prepare(
          `UPDATE nfc_units SET owner_user_id=NULL,profile_id=NULL,destination_id=NULL,experience_type='taplex_profile',claimed_at=NULL,
        activated_at=NULL,status='unclaimed',status_before_freeze=NULL,claim_token_hash=?,claim_token_used_at=NULL,claim_token_expires_at=NULL,updated_at=? WHERE id=?`,
        )
        .bind(await claimCodeHash(claimCode), now, unit.id),
      await auditStatement({
        unitId: unit.id,
        actorEmail,
        actorUserId,
        actorRole: "admin",
        action: "unit.admin_reset",
        metadata: {
          serialNumber: unit.serial_number,
          previousOwnerUserId: unit.owner_user_id,
          previousProfileId: unit.profile_id,
          previousStatus: unit.status,
          reason,
        },
        request,
      }),
    ]);
    return { unit: await getNfcAdminUnit(unit.id, request), claimCode };
  }

  if (action === "freeze") {
    if (unit.status !== "frozen") {
      await db
        .prepare(
          "UPDATE nfc_units SET status_before_freeze=status,status='frozen',updated_at=? WHERE id=? AND status<>'retired'",
        )
        .bind(now, unitId)
        .run();
      await writeAudit({
        unitId,
        actorEmail,
        actorUserId,
        actorRole: "admin",
        action: "unit.frozen",
        metadata: { previousStatus: unit.status },
        request,
      });
    }
  } else if (action === "release") {
    if (unit.status !== "frozen")
      throw new Error("Only a frozen product can be released.");
    const prior =
      unit.status_before_freeze &&
      nfcStatuses.includes(unit.status_before_freeze) &&
      !["frozen", "retired"].includes(unit.status_before_freeze)
        ? unit.status_before_freeze
        : unit.owner_user_id
          ? "active"
          : "unclaimed";
    await db
      .prepare(
        "UPDATE nfc_units SET status=?,status_before_freeze=NULL,updated_at=? WHERE id=? AND status='frozen'",
      )
      .bind(prior, now, unitId)
      .run();
    await writeAudit({
      unitId,
      actorEmail,
      actorUserId,
      actorRole: "admin",
      action: "unit.released",
      metadata: { status: prior },
      request,
    });
  } else if (action === "set_status") {
    const status = [
      "inventory",
      "unclaimed",
      "draft",
      "disabled",
      "retired",
    ].includes(String(raw.status))
      ? (String(raw.status) as NfcStatus)
      : null;
    if (!status) throw new Error("Choose a valid product status.");
    if (status === "retired" && raw.confirmRetire !== true)
      throw new Error("Confirm permanent retirement before continuing.");
    let claimCode: string | undefined;
    if (status === "unclaimed" && !unit.claim_token_hash)
      claimCode = createClaimCode();
    await db
      .prepare(
        `UPDATE nfc_units SET status=?,claim_token_hash=COALESCE(?,claim_token_hash),claim_token_used_at=CASE WHEN ? IS NULL THEN claim_token_used_at ELSE NULL END,
      updated_at=? WHERE id=?`,
      )
      .bind(
        status,
        claimCode ? await claimCodeHash(claimCode) : null,
        claimCode ?? null,
        now,
        unit.id,
      )
      .run();
    await writeAudit({
      unitId,
      actorEmail,
      actorUserId,
      actorRole: "admin",
      action: "unit.status_changed",
      metadata: { from: unit.status, to: status },
      request,
    });
    return { unit: await getNfcAdminUnit(unitId, request), claimCode };
  } else if (action === "issue_claim_code") {
    if (
      unit.owner_user_id ||
      !["inventory", "unclaimed", "draft"].includes(unit.status)
    )
      throw new Error("Claim codes can only be issued for ownerless products.");
    const claimCode = createClaimCode();
    await db
      .prepare(
        "UPDATE nfc_units SET claim_token_hash=?,claim_token_used_at=NULL,claim_token_expires_at=NULL,status='unclaimed',updated_at=? WHERE id=? AND owner_user_id IS NULL",
      )
      .bind(await claimCodeHash(claimCode), now, unit.id)
      .run();
    await writeAudit({
      unitId,
      actorEmail,
      actorUserId,
      actorRole: "admin",
      action: "unit.claim_code_issued",
      metadata: { previousStatus: unit.status },
      request,
    });
    return { unit: await getNfcAdminUnit(unitId, request), claimCode };
  } else if (action === "assign") {
    if (unit.owner_user_id)
      throw new Error(
        "Transfer an owned product instead of assigning it again.",
      );
    const purchaserEmail = normalizeOptionalEmail(raw.purchaserEmail);
    if (!purchaserEmail) throw new Error("Enter the purchaser email.");
    const claimCode = createClaimCode();
    await db
      .prepare(
        `UPDATE nfc_units SET purchaser_email=?,order_id=?,claim_token_hash=?,claim_token_used_at=NULL,
      status='unclaimed',updated_at=? WHERE id=? AND owner_user_id IS NULL`,
      )
      .bind(
        purchaserEmail,
        cleanSingleLine(raw.orderId, 80) || unit.order_id,
        await claimCodeHash(claimCode),
        now,
        unit.id,
      )
      .run();
    await writeAudit({
      unitId,
      actorEmail,
      actorUserId,
      actorRole: "admin",
      action: "unit.assigned",
      metadata: { purchaserEmail: maskedEmail(purchaserEmail) },
      request,
    });
    return { unit: await getNfcAdminUnit(unitId, request), claimCode };
  } else if (action === "replace") {
    const resolverToken = createResolverToken();
    const claimCode = createClaimCode();
    const replacementId = crypto.randomUUID();
    const suffix = Date.now().toString(36).toUpperCase().slice(-6);
    const serialNumber = `${unit.serial_number}-R${suffix}`;
    const nextStatus: NfcStatus = unit.owner_user_id
      ? "active"
      : unit.status === "inventory"
        ? "inventory"
        : "unclaimed";
    await db.batch([
      db
        .prepare(
          `INSERT INTO nfc_units
        (id,batch_id,serial_number,resolver_token,slug_hash,claim_token_hash,status,owner_user_id,profile_id,destination_id,experience_type,
         order_id,purchaser_email,replacement_for_id,claimed_at,activated_at,sku,chip_type,product_type,form_factor,color,programming_status,writable_status)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'unprogrammed','writable')`,
        )
        .bind(
          replacementId,
          unit.batch_id,
          serialNumber,
          resolverToken,
          await resolverHash(resolverToken),
          await claimCodeHash(claimCode),
          nextStatus,
          unit.owner_user_id,
          unit.profile_id,
          unit.destination_id,
          unit.experience_type,
          unit.order_id,
          unit.purchaser_email,
          unit.id,
          unit.claimed_at,
          unit.activated_at,
          unit.sku,
          unit.chip_type,
          unit.product_type,
          unit.form_factor,
          unit.color,
        ),
      db
        .prepare(
          "UPDATE nfc_units SET status_before_freeze=status,status='frozen',replaced_by_id=?,updated_at=? WHERE id=?",
        )
        .bind(replacementId, now, unit.id),
      await auditStatement({
        unitId,
        actorEmail,
        actorUserId,
        actorRole: "admin",
        action: "unit.replaced",
        metadata: { replacementId, serialNumber },
        request,
      }),
    ]);
    return {
      replacement: {
        id: replacementId,
        serialNumber,
        url: permanentResolverUrl(resolverToken, request),
        claimCode,
        qrFilename: `${safeFilename(serialNumber)}.png`,
      },
    };
  } else if (action === "transfer") {
    return beginNfcTransfer(
      unit,
      actorEmail,
      raw.recipientEmail,
      request,
      "admin",
    );
  } else if (action === "rotate_resolver") {
    const reason = cleanSingleLine(raw.reason, 240);
    const programmed =
      unit.programming_status !== "unprogrammed" ||
      Boolean(unit.programmed_at || unit.verified_at || unit.locked_at);
    if (programmed && (raw.confirmSecurityReset !== true || !reason))
      throw new Error(
        "A programmed tag requires an explicit security-reset confirmation and reason.",
      );
    const resolverToken = createResolverToken();
    const nextStatus: NfcStatus = unit.owner_user_id ? "draft" : "inventory";
    await db
      .prepare(
        `UPDATE nfc_units SET resolver_token=?,slug_hash=?,status=?,programming_status='unprogrammed',writable_status='writable',
      programmed_at=NULL,verified_at=NULL,installed_at=NULL,locked_at=NULL,updated_at=? WHERE id=?`,
      )
      .bind(
        resolverToken,
        await resolverHash(resolverToken),
        nextStatus,
        now,
        unit.id,
      )
      .run();
    await writeAudit({
      unitId,
      actorEmail,
      actorUserId,
      actorRole: "admin",
      action: "unit.resolver_security_reset",
      metadata: { previousProgrammingStatus: unit.programming_status, reason },
      request,
    });
    return {
      unit: await getNfcAdminUnit(unitId, request),
      resolver: {
        url: permanentResolverUrl(resolverToken, request),
        qrFilename: `${safeFilename(unit.serial_number)}.png`,
      },
    };
  } else if (action === "mark_programming") {
    return markProgramming(unit, actorEmail, actorUserId, raw, request);
  } else {
    throw new Error("Unknown NFC inventory action.");
  }
  return { unit: await getNfcAdminUnit(unitId, request) };
}

export async function setOwnerNfcStatus(
  unitId: unknown,
  ownerEmail: string,
  action: unknown,
  request: Request,
) {
  await ensureDatabaseSchema();
  const email = normalizeEmail(ownerEmail);
  const account = await requireDatabase()
    .prepare("SELECT id FROM taplex_users WHERE email=? LIMIT 1")
    .bind(email)
    .first<{ id: string }>();
  if (!account) throw new Error("Your TapLex account could not be loaded.");
  const unit = await requireDatabase()
    .prepare(
      "SELECT id,status,destination_id,profile_id FROM nfc_units WHERE id=? AND owner_user_id=? LIMIT 1",
    )
    .bind(String(unitId ?? ""), account.id)
    .first<{
      id: string;
      status: NfcStatus;
      destination_id: string | null;
      profile_id: string | null;
    }>();
  if (!unit) throw new Error("You do not own that TapLex product.");
  const command = String(action ?? "");
  if (
    ["retired", "transfer_pending", "inventory", "unclaimed"].includes(
      unit.status,
    )
  ) {
    throw new Error(
      "This product cannot be changed by its owner in its current state.",
    );
  }
  const now = new Date().toISOString();
  let next: NfcStatus;
  if (command === "freeze") next = "frozen";
  else if (command === "disable") next = "disabled";
  else if (command === "activate") {
    if (!unit.destination_id && !unit.profile_id)
      throw new Error("Choose a destination before activating this product.");
    next = "active";
  } else throw new Error("Unknown product status action.");
  const changed = await requireDatabase()
    .prepare(
      `UPDATE nfc_units SET status_before_freeze=CASE WHEN ?='frozen' THEN status ELSE status_before_freeze END,
    status=?,updated_at=? WHERE id=? AND owner_user_id=? AND status NOT IN ('retired','transfer_pending','inventory','unclaimed')`,
    )
    .bind(next, next, now, unit.id, account.id)
    .run();
  if (!changed.meta?.changes)
    throw new Error(
      "This product could not be updated because its status changed.",
    );
  await writeAudit({
    unitId: unit.id,
    actorEmail: email,
    actorUserId: account.id,
    actorRole: "user",
    action: `unit.owner_${command}`,
    metadata: { from: unit.status, to: next },
    request,
  });
  return { status: next };
}

export async function beginOwnerNfcTransfer(
  unitId: unknown,
  ownerEmail: string,
  recipientEmail: unknown,
  request: Request,
) {
  await ensureDatabaseSchema();
  const unit = await requireDatabase()
    .prepare(
      `SELECT u.*,b.batch_number,
      COALESCE(NULLIF(u.product_type,''),b.product_type) product_type,COALESCE(NULLIF(u.form_factor,''),b.form_factor) form_factor,
      COALESCE(NULLIF(u.chip_type,''),b.chip_type) chip_type,COALESCE(NULLIF(u.color,''),b.color) color,COALESCE(NULLIF(u.sku,''),b.sku) sku,
      o.email owner_email,o.display_name owner_name,p.handle profile_handle,d.name destination_name,d.experience_type destination_type,
      COALESCE(d.internal_path,d.external_url) destination_path
    FROM nfc_units u JOIN nfc_batches b ON b.id=u.batch_id LEFT JOIN taplex_users o ON o.id=u.owner_user_id
    LEFT JOIN profiles p ON p.id=u.profile_id LEFT JOIN nfc_destinations d ON d.id=u.destination_id
    WHERE u.id=? AND LOWER(o.email)=? LIMIT 1`,
    )
    .bind(String(unitId ?? ""), normalizeEmail(ownerEmail))
    .first<NfcRow>();
  if (!unit) throw new Error("You do not own that TapLex product.");
  return beginNfcTransfer(unit, ownerEmail, recipientEmail, request, "user");
}

async function beginNfcTransfer(
  unit: NfcRow,
  actorEmail: string,
  rawRecipientEmail: unknown,
  request: Request,
  actorRole: "admin" | "user",
) {
  if (!unit.owner_user_id || unit.status !== "active")
    throw new Error("Only an active claimed product can be transferred.");
  const recipientEmail = normalizeOptionalEmail(rawRecipientEmail);
  if (!recipientEmail)
    throw new Error("Enter the recipient's valid email address.");
  if (recipientEmail === normalizeEmail(unit.owner_email))
    throw new Error("The recipient must use a different email address.");
  if (!runtimeEnv.RESEND_API_KEY)
    throw new Error("Transfer email is not configured yet.");
  const token = secureRandomToken(32);
  const tokenHash = await sha256Base64Url(token);
  const now = new Date().toISOString();
  const expiresAt = new Date(
    Date.now() + 7 * 24 * 60 * 60 * 1000,
  ).toISOString();
  const transferId = crypto.randomUUID();
  const db = requireDatabase();
  await db.batch([
    db
      .prepare(
        "UPDATE nfc_transfers SET status='cancelled' WHERE unit_id=? AND status='pending'",
      )
      .bind(unit.id),
    db
      .prepare(
        "INSERT INTO nfc_transfers (id,unit_id,initiated_by_email,recipient_email,token_hash,expires_at) VALUES (?,?,?,?,?,?)",
      )
      .bind(
        transferId,
        unit.id,
        normalizeEmail(actorEmail),
        recipientEmail,
        tokenHash,
        expiresAt,
      ),
    db
      .prepare(
        "UPDATE nfc_units SET status='transfer_pending',updated_at=? WHERE id=? AND status='active'",
      )
      .bind(now, unit.id),
  ]);
  const link = new URL("/transfer", canonicalOrigin(request));
  link.searchParams.set("token", token);
  try {
    await sendTransferEmail(
      recipientEmail,
      link.toString(),
      unit.serial_number,
      tokenHash,
    );
  } catch (error) {
    await db.batch([
      db
        .prepare("UPDATE nfc_transfers SET status='cancelled' WHERE id=?")
        .bind(transferId),
      db
        .prepare(
          "UPDATE nfc_units SET status='active',updated_at=? WHERE id=? AND status='transfer_pending'",
        )
        .bind(new Date().toISOString(), unit.id),
    ]);
    throw error;
  }
  await writeAudit({
    unitId: unit.id,
    actorEmail,
    actorRole,
    action: "transfer.started",
    metadata: { recipientEmail: maskedEmail(recipientEmail), transferId },
    request,
  });
  return { message: `Transfer invitation sent to ${recipientEmail}.` };
}

export async function acceptNfcTransfer(
  rawToken: unknown,
  user: TapLexUser,
  request: Request,
) {
  await ensureDatabaseSchema();
  const token = String(rawToken ?? "").trim();
  if (!/^[A-Za-z0-9_-]{40,180}$/.test(token))
    throw new Error("This transfer link is invalid or expired.");
  const tokenHash = await sha256Base64Url(token);
  await enforceRateLimit(
    `transfer:${tokenHash}:${await requestFingerprint(request)}`,
    8,
  );
  const db = requireDatabase();
  const now = new Date().toISOString();
  const transfer = await db
    .prepare(
      `SELECT id,unit_id,recipient_email FROM nfc_transfers
    WHERE token_hash=? AND status='pending' AND expires_at>? LIMIT 1`,
    )
    .bind(tokenHash, now)
    .first<{ id: string; unit_id: string; recipient_email: string }>();
  if (!transfer)
    throw new Error("This transfer link is invalid, expired, or already used.");
  if (normalizeEmail(user.email) !== normalizeEmail(transfer.recipient_email))
    throw new Error(
      `Sign in as ${maskedEmail(transfer.recipient_email)} to accept this transfer.`,
    );
  const account = await getOrCreateTaplexAccount(user);
  const profile = await getOrCreateProfile(user);
  const [moved, accepted] = await db.batch([
    db
      .prepare(
        `UPDATE nfc_units SET owner_user_id=?,profile_id=?,destination_id=NULL,experience_type='taplex_profile',status='active',
      purchaser_email=NULL,updated_at=? WHERE id=? AND status='transfer_pending'
      AND EXISTS (SELECT 1 FROM nfc_transfers WHERE id=? AND status='pending' AND expires_at>? AND LOWER(recipient_email)=?)`,
      )
      .bind(
        account.id,
        profile.id,
        now,
        transfer.unit_id,
        transfer.id,
        now,
        account.email,
      ),
    db
      .prepare(
        `UPDATE nfc_transfers SET status='accepted',accepted_at=? WHERE id=? AND status='pending' AND expires_at>?
      AND EXISTS (SELECT 1 FROM nfc_units WHERE id=? AND owner_user_id=? AND profile_id=?)`,
      )
      .bind(now, transfer.id, now, transfer.unit_id, account.id, profile.id),
  ]);
  if (!moved.meta?.changes || !accepted.meta?.changes)
    throw new Error(
      "This transfer was already completed or the product is not available.",
    );
  try {
    await createProfileDestinationForClaim(
      transfer.unit_id,
      account.email,
      profile.id,
      request,
    );
  } catch {
    /* profile_id remains a safe resolver fallback */
  }
  await writeAudit({
    unitId: transfer.unit_id,
    actorEmail: user.email,
    actorUserId: account.id,
    actorRole: "user",
    action: "transfer.accepted",
    metadata: { transferId: transfer.id, profileId: profile.id },
    request,
  });
  return { handle: profile.handle };
}

export async function getOwnedNfcProducts(
  ownerEmail: string,
  request?: Request,
) {
  await ensureDatabaseSchema();
  const result = await requireDatabase()
    .prepare(
      `SELECT u.id,u.serial_number,u.resolver_token,u.status,u.tap_count,u.last_tapped_at,
      COALESCE(NULLIF(u.product_type,''),b.product_type) product_type,COALESCE(NULLIF(u.color,''),b.color) color,
      COALESCE(NULLIF(u.sku,''),b.sku) sku,u.experience_type,u.programming_status,u.writable_status,u.programmed_at,u.verified_at,
      u.installed_at,u.locked_at,p.handle profile_handle,d.id destination_id,d.name destination_name,d.experience_type destination_type,
      COALESCE(d.internal_path,d.external_url) destination_path,
      (SELECT COUNT(*) FROM nfc_conversion_events c WHERE c.unit_id=u.id) conversion_count,
      (SELECT COUNT(*) FROM nfc_leads l WHERE l.unit_id=u.id) lead_count
    FROM nfc_units u JOIN taplex_users o ON o.id=u.owner_user_id JOIN nfc_batches b ON b.id=u.batch_id
    LEFT JOIN profiles p ON p.id=u.profile_id LEFT JOIN nfc_destinations d ON d.id=u.destination_id
    WHERE LOWER(o.email)=? ORDER BY u.created_at DESC`,
    )
    .bind(normalizeEmail(ownerEmail))
    .all<Record<string, unknown>>();
  return (result.results ?? []).map((row) => ({
    ...row,
    permanent_url: row.resolver_token
      ? permanentResolverUrl(String(row.resolver_token), request)
      : null,
    resolver_token: undefined,
  }));
}

export async function disconnectOwnedNfcProduct(
  unitId: unknown,
  user: TapLexUser,
  confirmation: unknown,
  request: Request,
) {
  if (String(confirmation ?? "").trim() !== "DISCONNECT")
    throw new Error("Type DISCONNECT to confirm.");
  await ensureDatabaseSchema();
  const email = normalizeEmail(user.email);
  const account = await requireDatabase()
    .prepare("SELECT id FROM taplex_users WHERE email=? LIMIT 1")
    .bind(email)
    .first<{ id: string }>();
  if (!account) throw new Error("Your TapLex account could not be loaded.");
  const db = requireDatabase();
  const unit = await db
    .prepare(
      "SELECT id,serial_number,status,profile_id FROM nfc_units WHERE id=? AND owner_user_id=? LIMIT 1",
    )
    .bind(String(unitId ?? ""), account.id)
    .first<{
      id: string;
      serial_number: string;
      status: NfcStatus;
      profile_id: string | null;
    }>();
  if (!unit) throw new Error("You do not own that TapLex tag.");
  await enforceRateLimit(
    `tag-disconnect:${account.id}:${await requestFingerprint(request)}`,
    10,
  );
  const claimCode = createClaimCode();
  const now = new Date().toISOString();
  await db.batch([
    db
      .prepare(
        "UPDATE nfc_transfers SET status='cancelled' WHERE unit_id=? AND status='pending'",
      )
      .bind(unit.id),
    db
      .prepare(
        `UPDATE nfc_units SET owner_user_id=NULL,profile_id=NULL,destination_id=NULL,experience_type='taplex_profile',claimed_at=NULL,
      activated_at=NULL,purchaser_email=NULL,status='unclaimed',status_before_freeze=NULL,claim_token_hash=?,claim_token_used_at=NULL,
      claim_token_expires_at=NULL,updated_at=? WHERE id=? AND owner_user_id=?`,
      )
      .bind(await claimCodeHash(claimCode), now, unit.id, account.id),
    await auditStatement({
      unitId: unit.id,
      actorEmail: email,
      actorUserId: account.id,
      actorRole: "user",
      action: "unit.owner_disconnected",
      metadata: {
        serialNumber: unit.serial_number,
        previousStatus: unit.status,
        previousProfileId: unit.profile_id,
      },
      request,
    }),
  ]);
  return { unitId: unit.id, status: "unclaimed" as const, claimCode };
}

export async function deleteOwnedProfileAndReleaseTags(
  user: TapLexUser,
  confirmation: unknown,
  request: Request,
) {
  if (String(confirmation ?? "").trim() !== "DELETE")
    throw new Error("Type DELETE to confirm.");
  await ensureDatabaseSchema();
  const email = normalizeEmail(user.email);
  const db = requireDatabase();
  const account = await db
    .prepare("SELECT id FROM taplex_users WHERE email=? LIMIT 1")
    .bind(email)
    .first<{ id: string }>();
  const actorUserId = account?.id ?? `user:${email}`;
  const profile = await db
    .prepare("SELECT id,avatar_key FROM profiles WHERE owner_email=? LIMIT 1")
    .bind(email)
    .first<{ id: string; avatar_key: string | null }>();
  if (!profile) throw new Error("Profile not found.");
  await enforceRateLimit(
    `profile-delete:${actorUserId}:${await requestFingerprint(request)}`,
    4,
  );
  const [tagResult, galleryResult] = await Promise.all([
    db
      .prepare(
        "SELECT id,serial_number,status FROM nfc_units WHERE profile_id=? ORDER BY created_at ASC",
      )
      .bind(profile.id)
      .all<{ id: string; serial_number: string; status: NfcStatus }>(),
    db
      .prepare("SELECT image_key FROM profile_gallery_items WHERE profile_id=?")
      .bind(profile.id)
      .all<{ image_key: string }>(),
  ]);
  const tags = tagResult.results ?? [];
  const galleryKeys = (galleryResult.results ?? []).map(
    (item) => item.image_key,
  );
  const now = new Date().toISOString();
  const statements: D1PreparedStatement[] = [
    db
      .prepare(
        "UPDATE nfc_transfers SET status='cancelled' WHERE status='pending' AND unit_id IN (SELECT id FROM nfc_units WHERE profile_id=?)",
      )
      .bind(profile.id),
  ];
  for (const tag of tags) {
    statements.push(
      db
        .prepare(
          `UPDATE nfc_units SET owner_user_id=NULL,profile_id=NULL,destination_id=NULL,experience_type='taplex_profile',claimed_at=NULL,
        activated_at=NULL,purchaser_email=NULL,status='disabled',status_before_freeze=NULL,claim_token_hash=NULL,claim_token_used_at=NULL,
        claim_token_expires_at=NULL,updated_at=? WHERE id=?`,
        )
        .bind(now, tag.id),
      await auditStatement({
        unitId: tag.id,
        actorEmail: email,
        actorUserId,
        actorRole: "user",
        action: "unit.protected_by_profile_delete",
        metadata: {
          serialNumber: tag.serial_number,
          previousStatus: tag.status,
          releaseMode: "admin_reissue_required",
        },
        request,
      }),
    );
  }
  statements.push(
    await auditStatement({
      actorEmail: email,
      actorUserId,
      actorRole: "user",
      action: "profile.deleted",
      metadata: {
        profileId: profile.id,
        affectedProductIds: tags.slice(0, 25).map((tag) => tag.id),
        affectedProductCount: tags.length,
      },
      request,
    }),
    db.prepare("DELETE FROM profile_links WHERE profile_id=?").bind(profile.id),
    db
      .prepare("DELETE FROM profile_gallery_items WHERE profile_id=?")
      .bind(profile.id),
    db
      .prepare(
        `UPDATE profiles SET headline='',bio='',avatar_key=NULL,contact_email='',contact_phone='',location_city='',location_region='',
      location_country='',location_postal_code='',location_latitude=NULL,location_longitude=NULL,location_visibility='hidden',nearby_discovery=0,
      published=0,updated_at=? WHERE id=? AND owner_email=?`,
      )
      .bind(now, profile.id, email),
  );
  await db.batch(statements);
  await Promise.all(
    [profile.avatar_key, ...galleryKeys].map((key) =>
      deleteStoredImage(key).catch(() => undefined),
    ),
  );
  return {
    profileId: profile.id,
    affectedProductIds: tags.map((tag) => tag.id),
  };
}

export async function reconnectOwnedNfcProduct(
  unitId: unknown,
  ownerEmail: string,
  profileId: unknown,
  request: Request,
) {
  return saveOwnerNfcDestination(
    unitId,
    ownerEmail,
    { experienceType: "taplex_profile", profileId, name: "TapLex Profile" },
    request,
  );
}

export async function getOwnedNfcSetup(unitId: string, user: TapLexUser) {
  await ensureDatabaseSchema();
  const row = await requireDatabase()
    .prepare(
      `SELECT u.id,u.serial_number,u.status,
      COALESCE(NULLIF(u.product_type,''),b.product_type) product_type,COALESCE(NULLIF(u.color,''),b.color) color,
      p.id profile_id,p.handle profile_handle FROM nfc_units u JOIN taplex_users o ON o.id=u.owner_user_id
    JOIN nfc_batches b ON b.id=u.batch_id LEFT JOIN profiles p ON p.id=u.profile_id
    WHERE u.id=? AND LOWER(o.email)=? LIMIT 1`,
    )
    .bind(unitId, normalizeEmail(user.email))
    .first<Record<string, unknown>>();
  if (!row) throw new Error("This product is not connected to your account.");
  return row;
}

async function markProgramming(
  unit: NfcRow,
  actorEmail: string,
  actorUserId: string,
  raw: Record<string, unknown>,
  request: Request,
) {
  const step = String(raw.programmingStatus ?? "");
  const now = new Date().toISOString();
  const db = requireDatabase();
  if (step === "programmed") {
    await db
      .prepare(
        "UPDATE nfc_units SET programming_status='programmed',programmed_at=?,updated_at=? WHERE id=? AND writable_status<>'locked'",
      )
      .bind(now, now, unit.id)
      .run();
  } else if (step === "verified") {
    const readbackUrl = String(raw.readbackUrl ?? "").trim();
    let token: string;
    try {
      const url = new URL(readbackUrl);
      const parts = url.pathname.split("/").filter(Boolean);
      if (url.protocol !== "https:") throw new Error();
      if (unit.secure_public_id && (url.pathname === "/s" || url.pathname === `/s/${unit.secure_public_id}`)) {
        if (url.origin !== "https://taplex.co" && url.origin !== new URL(request.url).origin) throw new Error();
        if (!unit.resolver_token) throw new Error();
        const verification = await authenticateSecureTag(unit.resolver_token, url.searchParams, request, {purpose:"test"});
        if (verification.authResult !== "VERIFIED") throw new Error();
        token = unit.resolver_token;
      } else {
        if (parts[0] !== "t" || !NFC_TOKEN_PATTERN.test(parts[1] ?? "")) throw new Error();
        token = parts[1];
      }
    } catch {
      throw new Error(
        "Paste the HTTPS URL read back from the physical NFC tag.",
      );
    }
    if ((await resolverHash(token)) !== unit.slug_hash)
      throw new Error(
        "The NFC readback URL does not match this product's permanent resolver.",
      );
    await db
      .prepare(
        "UPDATE nfc_units SET programming_status='verified',programmed_at=COALESCE(programmed_at,?),verified_at=?,updated_at=? WHERE id=?",
      )
      .bind(now, now, now, unit.id)
      .run();
  } else if (step === "installed") {
    if (!unit.verified_at && unit.programming_status !== "verified")
      throw new Error(
        "Verify the NFC and QR match before marking this product installed.",
      );
    await db
      .prepare(
        "UPDATE nfc_units SET programming_status='installed',installed_at=?,updated_at=? WHERE id=?",
      )
      .bind(now, now, unit.id)
      .run();
  } else if (step === "locked") {
    if (raw.confirmLock !== true)
      throw new Error("Confirm permanent NFC locking before continuing.");
    if (
      !unit.verified_at &&
      !["verified", "installed"].includes(unit.programming_status)
    )
      throw new Error("Verify the NFC and QR match before locking the chip.");
    await db
      .prepare(
        "UPDATE nfc_units SET programming_status='locked',writable_status='locked',locked_at=?,updated_at=? WHERE id=?",
      )
      .bind(now, now, unit.id)
      .run();
  } else throw new Error("Choose a valid programming workflow step.");
  await writeAudit({
    unitId: unit.id,
    actorEmail,
    actorUserId,
    actorRole: "admin",
    action: `unit.programming_${step}`,
    metadata: { previousStatus: unit.programming_status },
    request,
  });
  return { unit: await getNfcAdminUnit(unit.id, request) };
}

async function getNfcRow(id: string) {
  return requireDatabase()
    .prepare(
      `SELECT u.*,b.batch_number,
      COALESCE(NULLIF(u.product_type,''),b.product_type) product_type,COALESCE(NULLIF(u.form_factor,''),b.form_factor) form_factor,
      COALESCE(NULLIF(u.chip_type,''),b.chip_type) chip_type,COALESCE(NULLIF(u.color,''),b.color) color,COALESCE(NULLIF(u.sku,''),b.sku) sku,
      o.email owner_email,o.display_name owner_name,p.handle profile_handle,d.name destination_name,d.experience_type destination_type,
      COALESCE(d.internal_path,d.external_url) destination_path
    FROM nfc_units u JOIN nfc_batches b ON b.id=u.batch_id LEFT JOIN taplex_users o ON o.id=u.owner_user_id
    LEFT JOIN profiles p ON p.id=u.profile_id LEFT JOIN nfc_destinations d ON d.id=u.destination_id WHERE u.id=? LIMIT 1`,
    )
    .bind(id)
    .first<NfcRow>();
}

async function getNfcAdminUnit(id: string, request?: Request) {
  const row = await getNfcRow(id);
  return row ? adminUnit(row, request) : null;
}

function adminUnit(row: NfcRow, request?: Request) {
  return {
    id: row.id,
    serialNumber: row.serial_number,
    status: row.status,
    previousStatus: row.status_before_freeze,
    batchId: row.batch_id,
    batchNumber: row.batch_number,
    productType: row.product_type,
    formFactor: row.form_factor,
    chipType: row.chip_type,
    secure424: row.secure_public_id ? {
      verification_status: row.security_status, unit_id: row.id, public_id: row.secure_public_id, uid_hex: row.secure_uid_hex,
      chip_type: row.chip_type, security_mode: row.secure_sdm_mode, key_state: row.secure_key_state,
      destination: row.destination_path, destination_kind:row.secure_destination_kind,
      highest_counter:row.last_verified_counter,verified_tap_count:row.secure_verified_tap_count,
      replay_count:row.secure_replay_count,invalid_count:row.secure_invalid_count,last_verified_at:row.last_verified_at,
    } : null,
    securityMode: row.security_mode,
    securityStatus: row.security_status,
    color: row.color,
    sku: row.sku,
    nfcUid: row.nfc_uid,
    ownerEmail: row.owner_email,
    ownerName: row.owner_name,
    profileHandle: row.profile_handle,
    orderId: row.order_id,
    purchaserEmail: row.purchaser_email,
    destinationId: row.destination_id,
    destinationName: row.destination_name,
    destinationType: row.destination_type ?? row.experience_type,
    destinationPath: row.destination_path,
    replacementForId: row.replacement_for_id,
    replacedById: row.replaced_by_id,
    programmingStatus: row.programming_status,
    writableStatus: row.writable_status,
    programmedAt: row.programmed_at,
    verifiedAt: row.verified_at,
    installedAt: row.installed_at,
    lockedAt: row.locked_at,
    permanentUrl: row.resolver_token
      ? permanentResolverUrl(row.resolver_token, request)
      : null,
    resolverRecoverable: Boolean(row.resolver_token),
    claimProtected: Boolean(row.claim_token_hash),
    claimedAt: row.claimed_at,
    activatedAt: row.activated_at,
    lastTappedAt: row.last_tapped_at,
    tapCount: row.tap_count,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function writeAudit(input: AuditInput) {
  await (await auditStatement(input)).run();
}

type AuditInput = {
  unitId?: string;
  batchId?: string;
  actorEmail: string;
  actorUserId?: string;
  actorRole: "admin" | "user";
  action: string;
  metadata: Record<string, unknown>;
  request: Request;
};

async function auditStatement(input: AuditInput) {
  const actorEmail = normalizeEmail(input.actorEmail);
  const requestId = requestIdentifier(input.request);
  return requireDatabase()
    .prepare(
      `INSERT INTO nfc_audit_logs
    (id,unit_id,batch_id,actor_email,actor_user_id,actor_role,action,metadata_json,request_hash,request_id)
    VALUES (?,?,?,?,?,?,?,?,?,?)`,
    )
    .bind(
      crypto.randomUUID(),
      input.unitId ?? null,
      input.batchId ?? null,
      actorEmail,
      input.actorUserId ?? null,
      input.actorRole,
      input.action,
      JSON.stringify(input.metadata).slice(0, 2000),
      await requestFingerprint(input.request),
      requestId,
    );
}

async function actorIdentifier(actorEmail: string, role: "admin" | "user") {
  const email = normalizeEmail(actorEmail);
  const account = await requireDatabase()
    .prepare("SELECT id FROM taplex_users WHERE email=? LIMIT 1")
    .bind(email)
    .first<{ id: string }>();
  return account?.id ?? `${role}:${email}`;
}

export async function getOrCreateTaplexAccount(user: TapLexUser) {
  const email = normalizeEmail(user.email);
  const db = requireDatabase();
  let account = await db
    .prepare("SELECT id,email FROM taplex_users WHERE email=? LIMIT 1")
    .bind(email)
    .first<{ id: string; email: string }>();
  if (!account) {
    const id = crypto.randomUUID();
    await db
      .prepare(
        "INSERT OR IGNORE INTO taplex_users (id,email,display_name) VALUES (?,?,?)",
      )
      .bind(
        id,
        email,
        cleanSingleLine(
          user.fullName || user.displayName || email.split("@")[0],
          80,
        ) || "TapLex member",
      )
      .run();
    account = await db
      .prepare("SELECT id,email FROM taplex_users WHERE email=? LIMIT 1")
      .bind(email)
      .first<{ id: string; email: string }>();
  }
  if (!account) throw new Error("Your TapLex account could not be loaded.");
  return account;
}

async function ownedProfileId(
  email: string,
  requestedProfileId: unknown,
  fallbackId: string,
) {
  const id = String(requestedProfileId ?? "");
  if (!id) return fallbackId;
  const row = await requireDatabase()
    .prepare("SELECT id FROM profiles WHERE id=? AND owner_email=? LIMIT 1")
    .bind(id, email)
    .first<{ id: string }>();
  if (!row) throw new Error("That profile does not belong to your account.");
  return row.id;
}

async function ownedUnit(unitId: string, userId: string) {
  return requireDatabase()
    .prepare(
      `SELECT u.profile_id,p.handle profile_handle FROM nfc_units u LEFT JOIN profiles p ON p.id=u.profile_id
    WHERE u.id=? AND u.owner_user_id=? LIMIT 1`,
    )
    .bind(unitId, userId)
    .first<{ profile_id: string | null; profile_handle: string | null }>();
}

function statusMessage(status: NfcStatus) {
  if (status === "inventory")
    return "This product has not been released for activation yet.";
  if (status === "draft") return "This product is still being prepared.";
  if (status === "frozen")
    return "This TapLex product is frozen. Contact TapLex support.";
  if (status === "disabled") return "This TapLex product is disabled.";
  if (status === "retired") return "This TapLex product has been retired.";
  if (status === "transfer_pending")
    return "This TapLex product has a transfer in progress.";
  return "This TapLex product has already been claimed.";
}

function normalizeOptionalEmail(value: unknown) {
  const email = normalizeEmail(value);
  if (!email) return null;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    throw new Error("Enter a valid purchaser or recipient email.");
  return email;
}

function validDateOnly(value: unknown) {
  const input = String(value ?? "").trim();
  if (!input) return null;
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(input) ||
    !Number.isFinite(Date.parse(`${input}T00:00:00Z`))
  )
    throw new Error("Use a valid purchase date.");
  return input;
}

async function claimCodeHash(code: string) {
  const normalized = normalizeClaimCode(code);
  if (!normalized)
    throw new Error("TapLex could not generate a valid activation code.");
  return sha256Base64Url(normalized);
}

async function sendTransferEmail(
  email: string,
  url: string,
  serial: string,
  idempotencyKey: string,
) {
  const safeSerial = serial.replace(/[&<>"']/g, "");
  const safeUrl = url.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${runtimeEnv.RESEND_API_KEY}`,
      "Content-Type": "application/json",
      "Idempotency-Key": `taplex-transfer-${idempotencyKey}`,
    },
    body: JSON.stringify({
      from:
        runtimeEnv.PASSWORD_RESET_FROM_EMAIL || "TapLex <accounts@taplex.co>",
      to: [email],
      subject: "A TapLex product is ready for you",
      text: `Accept the secure transfer for ${serial}: ${url}\n\nThis one-time link expires in 7 days.`,
      html: `<div style="background:#080808;color:#f4eee3;padding:36px;font-family:Arial,sans-serif"><div style="max-width:560px;margin:auto;border:1px solid #d6a84e;border-radius:18px;padding:32px"><p style="color:#d6a84e;letter-spacing:.16em;font-weight:800">TAPLEX</p><h1 style="font-family:Georgia,serif;font-weight:400">A TapLex product is ready for you</h1><p style="color:#c7c0b6">Sign in with this email to accept the secure transfer for <b>${safeSerial}</b>.</p><p style="margin:28px 0"><a href="${safeUrl}" style="display:inline-block;background:#d6a84e;color:#080808;padding:14px 22px;border-radius:8px;text-decoration:none;font-weight:800">Accept transfer</a></p><p style="color:#8e877d;font-size:12px">The link expires in 7 days. Ownership changes only after you authenticate and accept.</p></div></div>`,
    }),
  });
  if (!response.ok)
    throw new Error(
      "The transfer invitation could not be emailed. No ownership change was made.",
    );
}
