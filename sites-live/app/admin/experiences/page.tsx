import { requireAdminPage } from "@/lib/admin";
import ExperienceWorkspace from "./workspace";
export const dynamic="force-dynamic";
export default async function Page(){await requireAdminPage("/admin/experiences");return <ExperienceWorkspace/>}
