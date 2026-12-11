import { requireTapLexUser } from "@/app/user-auth";
import { isConfiguredAdmin } from "@/lib/admin";
import { redirect } from "next/navigation";
import { listOwnerExperiences } from "@/lib/experiences";
import ExperienceStudio from "@/components/customer/experience-studio";
export const dynamic="force-dynamic";
export default async function ExperiencesPage(){
 const user=await requireTapLexUser("/dashboard/experiences");
 if(isConfiguredAdmin(user.email))redirect("/admin/experiences");
 return <ExperienceStudio initialExperiences={await listOwnerExperiences(user.email)} clientMode/>;
}
