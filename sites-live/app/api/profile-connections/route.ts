import { authorizeProfileApi } from "@/lib/profile-auth";
import { ContactAccessError, ContactInputError, getProfileContactDashboard, updateProfileContact } from "@/lib/profile-contacts";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await authorizeProfileApi(request);
  if (!auth.ok) return auth.response;
  try {
    const profileId = new URL(request.url).searchParams.get("profileId");
    return Response.json(await getProfileContactDashboard(auth.user.email, profileId), { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return profileContactError(error);
  }
}

export async function PATCH(request: Request) {
  const auth = await authorizeProfileApi(request);
  if (!auth.ok) return auth.response;
  try {
    const body = await request.json() as Record<string, unknown>;
    const profileId = typeof body.profileId === "string" ? body.profileId : null;
    return Response.json(await updateProfileContact(auth.user.email, profileId, body), { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return profileContactError(error);
  }
}

function profileContactError(error: unknown) {
  const status = error instanceof ContactAccessError || error instanceof ContactInputError ? error.status : 500;
  const message = error instanceof ContactAccessError || error instanceof ContactInputError ? error.message : "Connections could not be loaded.";
  return Response.json({ error: message }, { status, headers: { "Cache-Control": "private, no-store" } });
}
