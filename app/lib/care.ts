export type Member = { user_id: string; name: string };
export type Dose = {
  id: string; name: string; appearance: "vitamin" | "tablet" | "evening";
  scheduled_at: string; owner_id: string | null; recorded_at: string | null;
};
export type DoseEvent = { id: number; dose_id: string; actor_id: string; kind: "claim" | "confirm"; occurred_at: string };
export type Snapshot = {
  id: string; household: string; patient: string | null; members: Member[];
  doses: Dose[]; events: DoseEvent[]; now: string; demo: boolean;
};
export type Action = "claim" | "confirm";
const zone = "Asia/Manila";
const timeFormat = new Intl.DateTimeFormat("en-US", { timeZone: zone, hour: "numeric", minute: "2-digit" });
const dateFormat = new Intl.DateTimeFormat("en-US", { timeZone: zone, weekday: "long", month: "long", day: "numeric" });
const keyFormat = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" });
export const time = (s: string | number) => timeFormat.format(new Date(s));
export const date = (s: string | number) => dateFormat.format(new Date(s));
export const day = (s: string | number) => keyFormat.format(new Date(s));
export const memberName = (s: Snapshot, id: string | null) => s.members.find(m => m.user_id === id)?.name ?? "family";
export function doseStatus(d: Dose, s: Snapshot) {
  const owner = memberName(s, d.owner_id);
  if (d.recorded_at) return { kind: "recorded", label: "Recorded by " + owner } as const;
  const delta = Date.parse(d.scheduled_at) - Date.parse(s.now);
  if (delta < 0) return { kind: "overdue", label: "Unconfirmed. Check with " + owner } as const;
  if (d.owner_id) return { kind: "claimed", label: owner + " is handling this" } as const;
  if (delta > 0) return { kind: "upcoming", label: "Upcoming · Unclaimed" } as const;
  return { kind: "unclaimed", label: "Unclaimed" } as const;
}
