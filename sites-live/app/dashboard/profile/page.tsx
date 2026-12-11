import { requireTapLexUser } from "@/app/user-auth";
import ProfileEditor from "@/components/customer/profile-editor";
import { getOwnerBookings } from "@/lib/bookings";
import { profileSkinFromValue } from "@/lib/profile-model";
import { getOrCreateProfile } from "@/lib/profiles";

export const dynamic = "force-dynamic";

export default async function ProfileDashboardPage({ searchParams }: { searchParams: Promise<{ skin?: string; section?: string }> }) {
  const query=await searchParams;
  const selectedSkin = profileSkinFromValue(query.skin);
  const returnTo = selectedSkin ? `/dashboard/profile?skin=${encodeURIComponent(selectedSkin)}` : "/dashboard/profile";
  const user = await requireTapLexUser(returnTo);
  const [profile, bookings] = await Promise.all([getOrCreateProfile(user, selectedSkin ?? undefined), getOwnerBookings(user.email)]);
  return <ProfileEditor initialProfile={profile} initialBookings={bookings} accountName={user.fullName ?? user.displayName} authSource={user.authSource} selectedSkin={selectedSkin} initialSection={query.section} />;
}
