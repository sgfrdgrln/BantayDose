"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { createClient } from "@/utils/supabase/client";
export type Fields = Record<string, string>;
export type Patient = {
  id: string;
  name: string;
  archived: boolean;
  details: Fields;
};
export type Medication = {
  id: string;
  patient_id: string;
  series_id?: string;
  name: string;
  stopped: boolean;
  effective_on?: string | null;
  superseded_at?: string | null;
  details: Partial<
    Record<
      | "strength"
      | "form"
      | "dosage"
      | "start"
      | "end"
      | "instructions"
      | "remind"
      | "rxcui"
      | "gamot_catalog_id",
      string
    >
  > & {
    interval?: number | string;
    frequency?: "daily" | "weekdays" | "interval";
    weekdays?: number[];
    times?: string[];
  };
};
export type DoseRow = {
  id: string;
  medication_id: string;
  owner_id: string | null;
  handoff_to: string | null;
  outcome: string | null;
  scheduled_at: string;
  administered_at: string | null;
  notes: string | null;
  recorded_at: string | null;
  cancelled: boolean;
  created_at?: string | null;
};
export type ScheduleChange = {
  id: number;
  household_id: string;
  actor: string | null;
  action: string;
  subject: string;
  created_at: string;
  details: {
    patient_id: string;
    version_id: string;
    previous_version_id: string | null;
    medication_name: string;
    previous?: { name: string; details: Record<string, unknown>; stopped?: boolean };
    updated: { name: string; details: Record<string, unknown>; stopped?: boolean };
    effective_on: string | null;
    modified_at: string;
    actor_id: string | null;
    reason: string | null;
  };
};
export type Group = {
  id: string;
  name: string;
  timezone: string;
  role: "admin" | "caregiver";
  setup_step: number;
};
export type Data = {
  groups: Group[];
  patients: Patient[];
  members: { user_id: string; name: string; role: string; active: boolean }[];
  medications: Medication[];
  doses: DoseRow[];
  events: {
    id: number;
    dose_id: string;
    actor_id: string;
    kind: string;
    occurred_at: string;
    created_at?: string;
    details: Fields;
  }[];
  schedule_changes: ScheduleChange[];
  assignments: {
    user_id: string;
    patient_id: string;
    relationship: string | null;
  }[];
  requests: {
    id: string;
    name: string;
    avatar_id?: string | null;
    created_at?: string | null;
    user_id: string;
    state: string;
    household_id: string;
  }[];
  invitations: {
    id: string;
    code: string;
    short_code?: string | null;
    state: string;
    expires_at: string;
  }[];
  preferences: { patient_id: string; reminders: boolean }[];
  notifications: {
    id: number;
    message: string;
    is_read: boolean;
    patient_id: string | null;
    dose_id: string | null;
    request_id?: string | null;
    schedule_activity_id?: number | null;
  }[];
  now: string;
};
export type Act = (
  op: string,
  patient?: string | null,
  fields?: Record<string, unknown>,
) => Promise<{ id?: string; code?: string } | null>;
export function usePlatform(user: string) {
  const [client] = useState(createClient);
  const [group, setGroup] = useState<string | null>(null);
  const [data, setData] = useState<Data>();
  const [fresh, setFresh] = useState(false);
  const [live, setLive] = useState(false);
  const [error, setError] = useState("");
  const [refreshError, setRefreshError] = useState("");
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);
  const lastRefresh = useRef(0);
  const seq = useRef(0);
  const choose = useCallback(
    (id: string | null) => {
      if (id === group) return;
      ++seq.current;
      setData(undefined);
      setFresh(false);
      setLive(false);
      setGroup(id);
      if (id) {
        localStorage.setItem("care-group-" + user, id);
        void client.rpc("select_care_group", { g: id }).then(() => {});
      } else localStorage.removeItem("care-group-" + user);
      window.dispatchEvent(new Event("care-group-changed"));
    },
    [group, user, client],
  );
  const fetchState = useCallback(async () => {
    const ticket = ++seq.current;
    try {
      if (!navigator.onLine) throw Error("Offline. Changes are paused.");
      const r = await client
        .rpc("group_workspace", { g: group })
        .abortSignal(AbortSignal.timeout(12000));
      if (ticket !== seq.current) return;
      if (r.error) throw Error(r.error.message);
      const next: Data = r.data;
      const waiting = localStorage.getItem("care-request-" + user);
      if (waiting && next.groups.some((a) => a.id === waiting)) {
        localStorage.removeItem("care-request-" + user);
        history.replaceState(null, "", location.pathname);
        if (waiting !== group) {
          choose(waiting);
          return;
        }
      }
      if (group && !next.groups.some((a) => a.id === group)) {
        choose(next.groups[0]?.id ?? null);
        return;
      }
      if (
        !group &&
        next.groups.length &&
        !new URLSearchParams(location.search).has("invite")
      ) {
        const saved = await client
          .from("care_profiles")
          .select("last_group")
          .eq("user_id", user)
          .abortSignal(AbortSignal.timeout(3000))
          .maybeSingle();
        if (ticket !== seq.current) return;
        const last =
          saved.data?.last_group ?? localStorage.getItem("care-group-" + user);
        choose(next.groups.find((a) => a.id === last)?.id ?? next.groups[0].id);
        return;
      }
      setData(next);
      setRefreshError("");
      lastRefresh.current = Date.now();
      setFresh(true);
    } catch (e) {
      if (ticket === seq.current) {
        setFresh(false);
        setRefreshError(e instanceof Error ? e.message : "Refresh failed");
      }
    }
  }, [group, client, choose, user]);
  useEffect(() => {
    let active = true;
    const refresh = () => {
      if (active) void fetchState();
    };
    const restart = () => {
      setFresh(false);
      refresh();
    };
    const initial = setTimeout(refresh, 0);
    const poll = setInterval(refresh, 15000);
    const expire = setInterval(() => {
      if (Date.now() - lastRefresh.current > 25000) setFresh(false);
    }, 1000);
    const tick = () => {
      if (group && navigator.onLine)
        void client.rpc("care_action", { op: "tick", g: group }).then(refresh);
    };
    const first = setTimeout(tick, 100);
    const timer = setInterval(tick, 60000);
    const channel = client.channel("workspace-" + user + "-" + group);
    for (const table of [
      "doses",
      "care_notifications",
      "memberships",
      "membership_requests",
      "patients",
      "medications",
      "households",
    ]) {
      channel.on(
        "postgres_changes",
        { event: "*", schema: "public", table },
        refresh,
      );
    }
    channel.subscribe((status) => {
      if (active) {
        setLive(status === "SUBSCRIBED");
        restart();
      }
    });
    window.addEventListener("offline", restart);
    window.addEventListener("online", restart);
    window.addEventListener("focus", restart);
    return () => {
      active = false;
      seq.current += 1;
      clearTimeout(initial);
      clearTimeout(first);
      clearInterval(timer);
      clearInterval(poll);
      clearInterval(expire);
      void client.removeChannel(channel);
      for (const event of ["offline", "online", "focus"])
        window.removeEventListener(event, restart);
    };
  }, [fetchState, client, group, user]);
  const act: Act = async (op, p = null, x = {}) => {
    if (
      writing.current ||
      !navigator.onLine ||
      !fresh ||
      !live ||
      Date.now() - lastRefresh.current > 25000
    ) {
      setError("Wait for live sync before making changes.");
      return null;
    }
    writing.current = true;
    setBusy(true);
    setError("");
    let result = null;
    try {
      const request = op === "cancel_setup"
        ? client.rpc("cancel_empty_care_group_setup", { g: group })
        : client.rpc("care_action", { op, g: group, p, x });
      const r = await request.abortSignal(AbortSignal.timeout(15000));
      if (r.error) throw Error(r.error.message);
      if (r.data?.error) throw Error(r.data.error);
      result = r.data ?? {};
      if (op === "join" && r.data?.id)
        localStorage.setItem("care-request-" + user, r.data.id);
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "Request interrupted. Check the refreshed record.",
      );
    } finally {
      setFresh(false);
      await fetchState();
      writing.current = false;
      setBusy(false);
    }
    return result;
  };
  return {
    data,
    group,
    choose,
    act,
    error: refreshError || error,
    offline: !navigator.onLine,
    refreshFailed: !!refreshError,
    busy,
    ready: fresh && live && !busy,
    refresh: () => {
      setError("");
      void fetchState();
    },
  };
}
export const localDay = (value: string, zone: string) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(value));
export function offsetCalendarDay(day: string, offset: number) {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}
export function timeZoneLabel(zone: string, locale: string, value: string) {
  if (zone === "Asia/Manila") return locale === "fil-PH" ? "Oras sa Maynila" : "Manila time";
  const parts = new Intl.DateTimeFormat(locale, { timeZone: zone, timeZoneName: "longGeneric" })
    .formatToParts(new Date(value));
  return parts.find((part) => part.type === "timeZoneName")?.value ?? zone;
}
export const displayTime = (value: string, zone: string, locale = "en-PH") =>
  new Intl.DateTimeFormat(locale, {
    timeZone: zone,
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(new Date(value));

export function displayScheduleTime(value: string, locale: string) {
  if (!/^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/.test(value)) return value;
  // A recurring schedule stores a local wall-clock time, not a UTC instant.
  return displayTime(`2000-01-01T${value}:00Z`, "UTC", locale);
}
