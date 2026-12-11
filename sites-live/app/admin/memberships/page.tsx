import { redirect } from "next/navigation";
import { requireAdminPage } from "@/lib/admin";
export const dynamic="force-dynamic";
export default async function MembershipsPage({searchParams}:{searchParams:Promise<{program?:string}>}){
 await requireAdminPage("/admin/memberships");
 const {program}=await searchParams;
 redirect(program?"/admin/experiences?membership="+encodeURIComponent(program):"/admin/experiences#saved-memberships");
}
