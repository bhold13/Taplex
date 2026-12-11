import {requireAdminPage} from "@/lib/admin";
import {securityDetails} from "@/lib/nfc-security-admin";
import NfcSecurityPanel from "@/components/admin/nfc-security-panel";
export const dynamic="force-dynamic";
export default async function Page({params}:{params:Promise<{unitId:string}>}){const {unitId}=await params;await requireAdminPage(`/admin/nfc/security/${unitId}`);const details=await securityDetails(unitId);return <main className="secure-workspace"><a href="/admin">Back to NFC admin</a><p className="eyebrow">TAPLEX SECURE</p><h1>{String(details.unit.serial_number)}</h1><NfcSecurityPanel unitId={unitId}/></main>;}
