import { safeExperienceLink } from "@/lib/experience-links";

export type ProjectSchedule = { id: string; name: string; startAt: string; endAt: string; destination: string; enabled: boolean };

/** Project schedules live with the Experience so QR and both NFC families share them. */
export function parseProjectSchedules(value: unknown): ProjectSchedule[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 30) throw new Error("Use at most 30 destination schedules.");
  const schedules = value.map((item) => {
    if (!item || typeof item !== "object") throw new Error("Invalid destination schedule.");
    const start = new Date(item.startAt), end = new Date(item.endAt);
    if (!Number.isFinite(+start) || !Number.isFinite(+end) || end <= start) throw new Error("Each schedule needs an end after its start.");
    const destination = safeExperienceLink(item.destination);
    if (!destination) throw new Error("Choose a destination for each schedule.");
    return { id: String(item.id || crypto.randomUUID()).slice(0,80), name: String(item.name || "Scheduled destination").slice(0,100), startAt: start.toISOString(), endAt: end.toISOString(), destination, enabled: item.enabled !== false };
  });
  const active = schedules.filter(s => s.enabled).sort((a,b) => a.startAt.localeCompare(b.startAt));
  for (let i=1;i<active.length;i++) if (active[i].startAt < active[i-1].endAt) throw new Error("Enabled destination schedules cannot overlap.");
  return schedules;
}

export function scheduledProjectDestination(value: unknown, slug: string, now = Date.now()) {
  const schedule = parseProjectSchedules(value).find(s => s.enabled && Date.parse(s.startAt) <= now && now < Date.parse(s.endAt));
  if (!schedule) return "";
  const target = new URL(schedule.destination, "https://taplex.co");
  // A schedule pointing back to its own page means show the page during this window.
  if (target.origin === "https://taplex.co" && target.pathname.replace(/\/$/, "") === "/x/"+slug) return "page";
  return schedule.destination;
}
