import { requireAdminPage } from "@/lib/admin";
import EventNfcManager from "./event-nfc-manager";
export const dynamic="force-dynamic";
export default async function EventNfcAdminPage(){await requireAdminPage("/admin/event-nfc");return <EventNfcManager/>;}
