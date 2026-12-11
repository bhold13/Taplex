import { requireAdminPage } from "@/lib/admin";
import ExperienceWorkspace from "./dashboard";
export const dynamic="force-dynamic";
export default async function Page(){await requireAdminPage("/admin/manage");return <ExperienceWorkspace/>}
