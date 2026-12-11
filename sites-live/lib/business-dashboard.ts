import { ensureDatabaseSchema } from "@/lib/database";
import { requireDatabase } from "@/lib/runtime";
import { normalizeEmail } from "@/lib/security";

export async function getBusinessDashboard(email:string){await ensureDatabaseSchema();const db=requireDatabase();const owner=await db.prepare("SELECT id FROM taplex_users WHERE LOWER(email)=? LIMIT 1").bind(normalizeEmail(email)).first<{id:string}>();if(!owner)return {experiences:0,published:0,tags:0,taps:0,bookings:0,contacts:0,stripe:"not_connected"};const row=await db.prepare(`SELECT
 (SELECT COUNT(*) FROM experiences WHERE owner_user_id=?) experiences,
 (SELECT COUNT(*) FROM experiences WHERE owner_user_id=? AND status='published') published,
 (SELECT COUNT(*) FROM nfc_units WHERE owner_user_id=?) tags,
 (SELECT COALESCE(SUM(tap_count),0) FROM nfc_units WHERE owner_user_id=?) taps,
 (SELECT COUNT(*) FROM profile_bookings b JOIN profiles p ON p.id=b.profile_id WHERE LOWER(p.owner_email)=?) bookings,
 (SELECT COUNT(*) FROM profile_contacts c JOIN profiles p ON p.id=c.profile_id WHERE LOWER(p.owner_email)=?) contacts,
 (SELECT COALESCE(MAX(stripe_payouts_status),'not_connected') FROM profiles WHERE LOWER(owner_email)=?) stripe`)
 .bind(owner.id,owner.id,owner.id,owner.id,normalizeEmail(email),normalizeEmail(email),normalizeEmail(email)).first<Record<string,unknown>>();return {experiences:Number(row?.experiences||0),published:Number(row?.published||0),tags:Number(row?.tags||0),taps:Number(row?.taps||0),bookings:Number(row?.bookings||0),contacts:Number(row?.contacts||0),stripe:String(row?.stripe||"not_connected")};}
