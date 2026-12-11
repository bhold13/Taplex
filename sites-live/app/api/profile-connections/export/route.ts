import { authorizeProfileApi } from "@/lib/profile-auth";
import { ContactAccessError, filterProfileContacts, getProfileContactDashboard, profileContactsCsv } from "@/lib/profile-contacts";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await authorizeProfileApi(request);
  if (!auth.ok) return auth.response;
  try {
    const url = new URL(request.url);
    const dashboard = await getProfileContactDashboard(auth.user.email, url.searchParams.get("profileId"));
    const contacts = filterProfileContacts(dashboard.contacts, url.searchParams);
    const filename = `${dashboard.profile.handle}-connections-${new Date().toISOString().slice(0, 10)}.csv`;
    return new Response(`\uFEFF${profileContactsCsv(contacts)}`, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    return Response.json({ error: error instanceof ContactAccessError ? error.message : "Connections could not be exported." }, { status: error instanceof ContactAccessError ? error.status : 500 });
  }
}
