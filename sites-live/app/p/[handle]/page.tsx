import { notFound, redirect } from "next/navigation";
import PublicProfile from "@/components/customer/public-profile";
import { getPublicProfile, isProfileOwner } from "@/lib/profiles";
import { getTapLexUser } from "@/app/user-auth";
import { contactSourceFromValue } from "@/lib/profile-contacts";
import ProfileMemberships from "@/components/customer/profile-memberships";

export const dynamic = "force-dynamic";

export default async function PublicProfilePage({ params, searchParams }: { params: Promise<{ handle: string }>; searchParams: Promise<{ source?: string }> }) {
  const { handle } = await params;
  const user = await getTapLexUser();
  const profile = await getPublicProfile(handle);
  if (!profile) {
    // Draft profiles are intentionally hidden from the public, but their owner
    // should always land in the editor instead of seeing "Profile unavailable."
    if (user && await isProfileOwner(handle, user.email)) redirect("/dashboard?activation=finish");
    notFound();
  }
  const owner = user ? await isProfileOwner(handle, user.email) : false;
  return <><PublicProfile profile={profile} isOwner={owner} isSignedIn={Boolean(user)} source={contactSourceFromValue((await searchParams).source)} /><ProfileMemberships handle={profile.handle}/></>;
}
