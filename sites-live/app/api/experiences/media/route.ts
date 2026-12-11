import { authorizeProfileApi } from "@/lib/profile-auth";
import { deleteStoredImage, storeExperienceMedia } from "@/lib/media";
import { requireBucket } from "@/lib/runtime";

const KEY = /^[0-9a-f-]{36}\.(?:jpg|png|webp)$/;
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const auth = await authorizeProfileApi(request); if (!auth.ok) return auth.response;
  let key: string | null = null;
  try {
    const form = await request.formData(); const image = form.get("image");
    if (!(image instanceof File) || !image.size) throw new Error("Choose a photo to upload.");
    key = await storeExperienceMedia(image, auth.user.email);
    return Response.json({ key, url: `/api/media/${key}` });
  } catch (error) {
    await deleteStoredImage(key).catch(() => undefined);
    return Response.json({ error: error instanceof Error ? error.message : "Photo could not be uploaded." }, { status: 400 });
  }
}

export async function DELETE(request: Request) {
  const auth = await authorizeProfileApi(request); if (!auth.ok) return auth.response;
  const key = new URL(request.url).searchParams.get("key") || "";
  if (!KEY.test(key)) return Response.json({ error: "Photo not found." }, { status: 404 });
  const object = await requireBucket().head(key);
  if (!object || object.customMetadata?.uploadedFor !== "taplex-experience" || object.customMetadata?.ownerEmail !== auth.user.email.toLowerCase()) return Response.json({ error: "Photo not found." }, { status: 404 });
  await deleteStoredImage(key);
  return Response.json({ ok: true });
}
