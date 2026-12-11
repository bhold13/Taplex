import { syncMembershipProducts } from "@/lib/membership-products";
import { ensureDatabaseSchema } from "@/lib/database";
import { requireDatabase } from "@/lib/runtime";
import { cleanSingleLine, normalizeEmail } from "@/lib/security";

const slugify = (value: string) => value.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
const validHttps = (value: string) => { try { return new URL(value).protocol === "https:"; } catch { return false; } };

export async function membershipOverview() {
  await ensureDatabaseSchema(); const db = requireDatabase();
  const [programs, members, tags, revenue] = await Promise.all([
    db.prepare(`SELECT p.*,COUNT(DISTINCT m.id) member_count,COUNT(DISTINCT t.id) tier_count FROM membership_programs p LEFT JOIN memberships m ON m.program_id=p.id LEFT JOIN membership_tiers t ON t.program_id=p.id GROUP BY p.id ORDER BY p.created_at DESC`).all<Record<string, unknown>>(),
    db.prepare(`SELECT m.id,m.member_name,m.email,m.status,m.expires_at,p.name program_name,t.name tier_name,mt.tag_id,mt.status tag_status FROM memberships m JOIN membership_programs p ON p.id=m.program_id JOIN membership_tiers t ON t.id=m.tier_id LEFT JOIN membership_tags mt ON mt.membership_id=m.id ORDER BY m.created_at DESC LIMIT 200`).all<Record<string, unknown>>(),
    db.prepare(`SELECT COUNT(*) count,SUM(CASE WHEN status='assigned' THEN 1 ELSE 0 END) assigned FROM membership_tags`).first<Record<string, unknown>>(),
    db.prepare(`SELECT COALESCE(SUM(t.price_cents),0) revenue FROM memberships m JOIN membership_tiers t ON t.id=m.tier_id WHERE m.status IN ('active','pending')`).first<Record<string, unknown>>(),
  ]);
  return { programs: programs.results ?? [], members: members.results ?? [], tags: tags ?? { count: 0, assigned: 0 }, revenue: revenue?.revenue ?? 0 };
}

export async function createMembershipProgram(actorEmail: string, input: Record<string, unknown>) {
  await ensureDatabaseSchema(); const db = requireDatabase();
  const name = cleanSingleLine(input.name, 100); const brandName = cleanSingleLine(input.brandName, 100); let slug = slugify(String(input.slug || name));
  if (!name || !brandName || !slug) throw new Error("Program name and brand are required.");
  const exists = await db.prepare("SELECT id FROM membership_programs WHERE slug=?").bind(slug).first(); if (exists) slug = `${slug}-${Math.random().toString(36).slice(2, 6)}`;
  const owner = await db.prepare("SELECT id FROM taplex_users WHERE email=?").bind(normalizeEmail(actorEmail)).first<{id:string}>(); const id = crypto.randomUUID();
  await db.prepare(`INSERT INTO membership_programs (id,owner_user_id,slug,name,brand_name,description,visibility,status,renewal_type,terms,contact_email,blocks_json)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).bind(id, owner?.id ?? null, slug, name, brandName, cleanSingleLine(input.description, 800), input.visibility === "private" ? "private" : "public", input.status === "active" ? "active" : "draft", ["one_time","recurring"].includes(String(input.renewalType)) ? input.renewalType : "one_time", String(input.terms || "").slice(0, 5000), normalizeEmail(String(input.contactEmail || "")), JSON.stringify(["Upcoming events","Exclusive content","Member announcements","Discount codes"])).run();
  return { id, slug };
}

export async function createMembershipTier(input: Record<string, unknown>) {
  await ensureDatabaseSchema(); const db=requireDatabase(); const programId=String(input.programId||""); const name=cleanSingleLine(input.name, 60); const price=Math.round(Number(input.price || 0)*100);
  if (!programId || !name || !Number.isFinite(price) || price < 0) throw new Error("Choose a program, tier name, and valid price.");
  const program=await db.prepare("SELECT id FROM membership_programs WHERE id=?").bind(programId).first(); if(!program) throw new Error("Membership program not found.");
  const id=crypto.randomUUID(); const perks=String(input.perks || "").split("\n").map(v=>cleanSingleLine(v,140)).filter(Boolean);
  await db.prepare(`INSERT INTO membership_tiers (id,program_id,name,description,price_cents,billing_type,physical_product,entries_included,vip_eligible,guest_passes,discount_percent,perks_json,status,sort_order)
  VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,COALESCE((SELECT MAX(sort_order)+1 FROM membership_tiers WHERE program_id=?),0))`).bind(id,programId,name,cleanSingleLine(input.description,600),price,["monthly","quarterly","yearly"].includes(String(input.billingType))?input.billingType:"one_time",["band","card","keychain","digital"].includes(String(input.physicalProduct))?input.physicalProduct:"digital",Math.max(0,Number(input.entriesIncluded)||0),input.vipEligible ? 1:0,Math.max(0,Number(input.guestPasses)||0),Math.max(0,Math.min(100,Number(input.discountPercent)||0)),JSON.stringify(perks),input.status==="inactive"?"inactive":"available",programId).run();
  await syncMembershipProducts(programId);
  return { id };
}

export async function programBySlug(slug: string) { await ensureDatabaseSchema(); const db=requireDatabase(); const program=await db.prepare("SELECT * FROM membership_programs WHERE slug=? AND status='active'").bind(slug).first<Record<string,unknown>>(); if(!program) return null; const tiers=await db.prepare("SELECT * FROM membership_tiers WHERE program_id=? AND status='available' ORDER BY sort_order").bind(program.id).all<Record<string,unknown>>(); return {program,tiers:tiers.results??[]}; }

export async function resolveMembershipTag(tagId:string) { await ensureDatabaseSchema(); const db=requireDatabase(); const row=await db.prepare(`SELECT mt.id tag_record_id,mt.tag_id,mt.status tag_status,mt.current_destination,m.id membership_id,m.member_name,m.status membership_status,m.expires_at,p.slug,p.name program_name,t.name tier_name FROM membership_tags mt JOIN memberships m ON m.id=mt.membership_id JOIN membership_programs p ON p.id=m.program_id JOIN membership_tiers t ON t.id=m.tier_id WHERE mt.tag_id=? LIMIT 1`).bind(tagId).first<Record<string,unknown>>(); return row; }
export { validHttps };
