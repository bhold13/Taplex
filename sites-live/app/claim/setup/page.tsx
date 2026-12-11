import { redirect } from "next/navigation";
import { requireTapLexUser } from "@/app/user-auth";
import TagSetupWizard from "@/components/nfc/tag-setup-wizard";
import { getOwnedNfcSetup } from "@/lib/nfc";
import { getOrCreateProfile } from "@/lib/profiles";

export const dynamic = "force-dynamic";

export default async function ClaimSetupPage({ searchParams }: { searchParams: Promise<{ unit?: string }> }) {
  const unitId = (await searchParams).unit ?? "";
  const user = await requireTapLexUser(`/claim/setup?unit=${encodeURIComponent(unitId)}`);
  let product: Record<string, unknown>;
  try { product = await getOwnedNfcSetup(unitId, user); } catch {
    // A just-claimed tag can briefly be unavailable to the next server render.
    // Keep activation seamless instead of exposing a misleading 404 page.
    redirect("/dashboard?activation=finish");
  }
  return <TagSetupWizard profile={await getOrCreateProfile(user)} product={product} />;
}
