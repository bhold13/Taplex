import { redirect } from "next/navigation";
import { requireAdminPage } from "@/lib/admin";
export const dynamic="force-dynamic";
export default async function CreatePage(){await requireAdminPage("/admin/create");redirect("/admin/experiences?create=1")}
