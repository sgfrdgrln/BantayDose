"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createClient } from "@/utils/supabase/client";
import type { Action, Snapshot } from "./care";

export function useHousehold(userId: string) {
  const [client] = useState(createClient);
  const [snapshot, setSnapshot] = useState<Snapshot | null | undefined>(undefined);
  const [lastRefresh, setLastRefresh] = useState<number | null>(null);
  const [fresh, setFresh] = useState(false);
  const [connection, setConnection] = useState<"connecting" | "live" | "offline">("connecting");
  const live = connection === "live";
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [noticeDose, setNoticeDose] = useState("");
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const sequence = useRef(0);
  const working = useRef(false);
  const generation = useRef(0);

  const refresh = useCallback(async () => {
    const request = ++sequence.current;
    try {
      if (!navigator.onLine) throw new Error();
      const { data, error } = await client.rpc("care_snapshot").abortSignal(AbortSignal.timeout(9000));
      if (request !== sequence.current) return;
      if (error || !navigator.onLine) throw new Error();
      setSnapshot(data as Snapshot | null);
      setLastRefresh(Date.now());
      setError("");
      setFresh(true);
    } catch {
      if (request !== sequence.current) return;
      setFresh(false);
      setError("Couldn’t refresh the schedule. Reconnect and try again.");
    }
  }, [client]);

  useEffect(() => {
    function reconnect() { setFresh(false); void refresh(); }
    function offline() { ++sequence.current; setFresh(false); setError("You’re offline. Showing the last available schedule."); }
    function visible() { if (document.visibilityState === "visible") reconnect(); }
    const initial = window.setTimeout(refresh, 0);
    const timer = window.setInterval(refresh, 15000);
    window.addEventListener("online", reconnect);
    window.addEventListener("offline", offline);
    window.addEventListener("focus", reconnect);
    document.addEventListener("visibilitychange", visible);
    return () => {
      sequence.current += 1;
      generation.current += 1;
      clearTimeout(initial);
      clearInterval(timer);
      window.removeEventListener("online", reconnect);
      window.removeEventListener("offline", offline);
      window.removeEventListener("focus", reconnect);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [refresh]);

  const family = snapshot?.id;
  useEffect(() => {
    if (!family) return;
    let active = true;
    const channel = client.channel("care-" + family + "-" + userId + "-" + attempt);
    for (const table of ["doses", "dose_events", "households"]) {
      channel.on("postgres_changes", {
        event: "*", schema: "public", table,
        filter: (table === "households" ? "id" : "household_id") + "=eq." + family,
      }, () => { if (active) void refresh(); });
    }
    channel.subscribe((status) => {
      if (!active) return;
      setFresh(false);
      setConnection(status === "SUBSCRIBED" ? "live" : "offline");
      if (status === "SUBSCRIBED") void refresh();
    });
    return () => { active = false; void client.removeChannel(channel); };
  }, [family, client, refresh, userId, attempt]);

  const canChange = fresh && live && !busy;
  async function mutate(dose: string, action: Action) {
    if (!canChange || working.current || !navigator.onLine) return;
    const currentGeneration = generation.current;
    working.current = true;
    setBusy(true);
    setNoticeDose(dose);
    setNotice("");
    setFresh(false);
    try {
      const { data, error } = await client.rpc("dose_handoff", { p_dose: dose, p_action: action })
        .abortSignal(AbortSignal.timeout(9000));
      if (generation.current !== currentGeneration) return;
      if (error) throw error;
      setNotice(data ? (action === "claim" ? "Your claim was saved." : "Your confirmation was recorded.")
        : "The dose has changed or the action is unavailable. Check its current status.");
    } catch {
      if (generation.current === currentGeneration) setNotice("The response was interrupted. Check the refreshed record before trying again.");
    } finally {
      if (generation.current === currentGeneration) {
        setFresh(false);
        await refresh();
        working.current = false;
        setBusy(false);
      }
    }
  }
  function retry() {
    setFresh(false);
    if (!live && family) {
      setConnection("connecting");
      setAttempt(n => n + 1);
    }
    void refresh();
  }
  return { snapshot, live, fresh, lastRefresh, error, notice, noticeDose, connection, busy, canChange, mutate, retry };
}
