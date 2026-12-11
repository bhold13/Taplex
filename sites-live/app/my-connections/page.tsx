import Link from "next/link";
import { requireTapLexUser } from "@/app/user-auth";
import ProfileConnectionsList from "@/components/customer/profile-connections-list";
import { getProfileContactDashboard } from "@/lib/profile-contacts";

export const dynamic = "force-dynamic";

export default async function MyConnectionsPage({ searchParams }: { searchParams: Promise<{ profileId?: string }> }) {
  const user = await requireTapLexUser("/my-connections");
  const dashboard = await getProfileContactDashboard(user.email, (await searchParams).profileId ?? null);
  return <main className="connections-shell inbound-shell">
    <header className="connections-header">
      <Link className="connections-brand" href="/"><span><img src="/taplex-logo.webp" alt="" /></span><b>TapLex</b></Link>
      <nav><Link href={`/p/${dashboard.profile.handle}`}>My Profile</Link><Link href="/dashboard/profile">Edit Profile</Link><Link href="/connections">People I Met</Link><Link className="selected" href="/my-connections">My Connections</Link></nav>
      <Link className="connections-back" href="/dashboard">Business Dashboard</Link>
    </header>
    <section className="connections-content">
      <div className="connections-intro"><p>PRIVATE CONTACT LIST</p><h1>My Connections</h1><span>Contacts shared securely through @{dashboard.profile.handle}. Search, filter, manage consent, add private notes, or export a CSV.</span></div>
      <ProfileConnectionsList initialDashboard={dashboard} />
    </section>
  </main>;
}
