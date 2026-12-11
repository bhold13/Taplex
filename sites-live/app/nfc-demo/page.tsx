import type { Metadata } from "next";
import ResolverDemo from "@/components/nfc/resolver-demo";

export const metadata: Metadata = {
  title: "TapLex NFC Resolver Demo | Events & Experiences",
  description: "See how one permanent TapLex NFC link can power event access, music, booking, storefront, and branded digital experiences.",
  alternates: { canonical: "/nfc-demo" },
};

export default function NfcDemoPage() {
  return <ResolverDemo />;
}
