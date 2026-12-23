"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { CalendarDays, History, UsersRound, ChevronDown, LogOut, ChevronRight, RefreshCw, Clock3, WifiOff, Radio, ClipboardList } from "lucide-react";
import { date, day, memberName, time, type Dose, type Snapshot } from "../lib/care";
import { useHousehold } from "../lib/use-household";
import { Avatar, Brand } from "./sign-in";
import { DoseDetails, Medicine, Status } from "./dose-details";

const tabs = [{ name: "Today", icon: CalendarDays }, { name: "History", icon: History }, { name: "Family", icon: UsersRound }] as const;
type Tab = typeof tabs[number]["name"];
const readTab = (): Tab => tabs.find(t => "#" + t.name.toLowerCase() === window.location.hash)?.name ?? "Today";

export function Dashboard({userId, logout, authError}: {userId: string; logout: () => Promise<void>; authError: string}) {
  const care = useHousehold(userId);
  const data = care.snapshot;
  const [tab, setTab] = useState<Tab>("Today");
  const [selected, setSelected] = useState<string>();
  const profile = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    function navigate() { setTab(readTab()); setSelected(undefined); }
    navigate();
    window.addEventListener("hashchange", navigate);
    function dismiss(e: PointerEvent | KeyboardEvent) {
      if ((e instanceof KeyboardEvent && e.key === "Escape") || (e instanceof PointerEvent && !profile.current?.contains(e.target as Node))) {
        profile.current?.removeAttribute("open");
      }
    }
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", dismiss);
    return () => {
      window.removeEventListener("hashchange", navigate);
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("keydown", dismiss);
    };
  }, []);
  const me = data ? memberName(data, userId) : "Account";
  const navigation = (label: string) => <nav aria-label={label} className={label === "Main" ? "top-nav" : "bottom-nav"}>{tabs.map(({name,icon: Icon}) =>
    <a key={name} aria-current={name === tab ? "page" : undefined} href={"#" + name.toLowerCase()}><Icon size={19}/>{name}</a>)}</nav>;
  const selectedDose = data?.doses.find(d => d.id === selected);
  return <>
    <header className="app-header"><div className="header-inner"><a href="#today" aria-label="BantayDose Today"><Brand/></a>
      {data && navigation("Main")}
      <details className="profile" ref={profile}><summary aria-label={"Account menu for " + me}><Avatar name={me}/><span>{me}</span><ChevronDown size={16}/></summary>
        <div className="profile-panel"><strong>{me}</strong>{data && <small>{data.household}</small>}<button onClick={logout}><LogOut size={17}/>Sign out</button></div>
      </details>
    </div></header>
    <main id="main" className="dashboard">
      {authError && <div role="alert" className="feedback">{authError}</div>}
      {data === undefined ? <section className="empty"><ClipboardList/><h1>{care.error ? "Schedule unavailable" : "Loading your household…"}</h1>
        {care.error && <><p>{care.error}</p><button className="secondary" onClick={care.retry}>Retry</button></>}</section>
      : data === null ? <section className="empty"><UsersRound/><h1>No family linked</h1><p>This account has no linked household.</p><button className="primary" onClick={logout}>Sign out</button></section>
      : <>
        <div className="page-intro"><div><h1>{tab}</h1><p>{tab === "Today" ? date(data.now) : tab === "History" ? "Your household’s shared dose activity" : data.household}</p></div>
          <span className={"sync-pill " + (!(care.live && care.fresh) ? "disconnected" : "")}>{care.live && care.fresh ? <Radio size={15}/> : <WifiOff size={15}/>}
            {care.live && care.fresh ? "Live sync" : care.error || care.connection === "offline" ? "Offline" : "Connecting"}</span></div>
        {(care.error || !care.live) && <div className="feedback" role="status"><span>{care.error || (care.connection === "offline" ? "Live updates are offline. Changes are paused until the schedule reconnects." : "Connecting to live updates. Changes are paused.")}</span><button onClick={care.retry}><RefreshCw size={16}/>Retry</button></div>}
        {tab === "Today" ? <Today data={data} select={setSelected} canChange={care.canChange} claim={id => care.mutate(id,"claim")}/>
        : tab === "History" ? <HistoryList data={data} select={setSelected}/> : <Family data={data} select={setSelected} userId={userId}/>}
        {care.notice && !selectedDose && <p role="status" className="feedback">{care.notice}</p>}
        <footer className="sync-footer"><span><Clock3 size={15}/>{data.demo ? "Demo clock · " + time(data.now) + " Manila" : "Manila time"}</span>
          {care.lastRefresh && <span>Last refreshed {time(care.lastRefresh)}</span>}</footer>
        {selectedDose && <DoseDetails key={selectedDose.id} dose={selectedDose} data={data} userId={userId}
          onClose={() => setSelected(undefined)} busy={care.busy} notice={care.noticeDose === selectedDose.id ? care.notice : ""} canChange={care.canChange} act={care.mutate}/>}
      </>}
    </main>{data && navigation("Mobile")}
  </>;
}

type ListProps = { data: Snapshot; select: (id: string) => void };
function Today({data, select, canChange, claim}: ListProps & {canChange: boolean; claim: (id: string) => void}) {
  const today = data.doses.filter(d => day(d.scheduled_at) === day(data.now));
  const recorded = today.filter(d => d.recorded_at).length;
  return <>
    <section className="patient-banner" aria-label="Patient and daily progress"><div className="patient-copy">
      <h2>{data.patient ?? "Family schedule"}</h2><p>{recorded} of {today.length} doses recorded</p>
      <progress value={recorded} max={today.length || 1} aria-label="Recorded doses today"/>
    </div><Image src="/caregiver-garden.webp" width={494} height={245} alt="" priority className="patient-art"/></section>
    <section aria-labelledby="schedule-heading" className="schedule-section">
      <h2 id="schedule-heading">Medication schedule</h2>
      {!today.length ? <p className="empty">No doses scheduled today</p> : <ul className="schedule-list">{today.map(d =>
        <li className="schedule-row" key={d.id}>
          <button className="row-body" onClick={() => select(d.id)} aria-label={"View " + d.name + " at " + time(d.scheduled_at)}>
            <Medicine dose={d}/><strong className="dose-time">{time(d.scheduled_at)}</strong><span className="medication-name">{d.name}</span><Status dose={d} data={data}/>
          </button>
          {!d.owner_id && !d.recorded_at ? <button className="primary row-action" disabled={!canChange} onClick={() => claim(d.id)}>I’ll handle this</button> :
            <button className="row-arrow" aria-label={"Open " + d.name + " details"} onClick={() => select(d.id)}><ChevronRight size={19}/></button>}
        </li>)}</ul>}
    </section>
  </>;
}

function HistoryList({data, select}: ListProps) {
  return <section className="list-section"><h2>Dose activity</h2>
    {data.events.length === 0 ? <p className="empty">No dose activity recorded yet.</p> :
      <ul className="activity-list">{data.events.map(event => {
        const dose = data.doses.find(d => d.id === event.dose_id);
        if (!dose) return null;
        return <li key={event.id}><button onClick={() => select(dose.id)}>
          <Medicine dose={dose}/><span className="activity-copy"><strong>{memberName(data,event.actor_id)} {event.kind === "claim" ? "claimed the dose" : "recorded as given"}</strong>
            <span>{dose.name} · Scheduled {date(dose.scheduled_at)}, {time(dose.scheduled_at)}</span></span>
          <span className="event-time">{time(event.occurred_at)}<small>{date(event.occurred_at)}</small></span><ChevronRight size={18}/></button></li>;
      })}</ul>}
  </section>;
}

function Family({data, select, userId}: ListProps & {userId: string}) {
  return <section className="list-section"><h2>Family caregivers</h2><div className="family-grid">{data.members.map(m => {
    const tasks = data.doses.filter(d => d.owner_id === m.user_id && !d.recorded_at);
    return <article className="member-card" key={m.user_id}>
      <header><Avatar name={m.name}/><div><h3>{m.name}{m.user_id === userId && <small> (you)</small>}</h3><p>{tasks.length} open {tasks.length === 1 ? "task" : "tasks"}</p></div></header>
      {tasks.length ? <ul>{tasks.map((d: Dose) => <li key={d.id}><button onClick={() => select(d.id)}><span><strong>{d.name}</strong><small>{date(d.scheduled_at)} · {time(d.scheduled_at)}</small></span><ChevronRight size={18}/></button></li>)}</ul> : <p className="no-tasks">No assigned doses to follow up.</p>}
    </article>;
  })}</div></section>;
}
