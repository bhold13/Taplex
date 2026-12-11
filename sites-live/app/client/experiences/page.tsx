import { getTapLexUser } from "@/app/user-auth";
import { listOwnerExperiences } from "@/lib/experiences";
import ExperienceStudio from "@/components/customer/experience-studio";
import ClientExperienceAccess from "@/components/customer/client-experience-access";
export const dynamic="force-dynamic";
export default async function ClientExperiences({searchParams}:{searchParams:Promise<{experience?:string}>}){
 const query=await searchParams;
 const selected=/^[a-f0-9-]{36}$/.test(query.experience||"")?query.experience!:"";
 const user=await getTapLexUser();
 if(!user)return <ClientExperienceAccess returnTo={"/client/experiences"+(selected?"?experience="+encodeURIComponent(selected):"")}/>;
 const experiences=await listOwnerExperiences(user.email);
 return <ExperienceStudio initialExperiences={experiences} initialExperienceId={selected} clientMode/>;
}
