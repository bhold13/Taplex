import { getChatGPTUser } from "@/app/chatgpt-auth";
import { isConfiguredAdmin } from "@/lib/admin";
import { redirect } from "next/navigation";

export const dynamic="force-dynamic";

export default async function Page(){
  const admin=await getChatGPTUser();
  if(admin&&isConfiguredAdmin(admin.email))redirect("/admin/event-nfc");
  redirect("/dashboard/profile");
}
