"use client";
import { useLanguage, LanguagePicker, notificationText } from "./language";

import { PatientPortrait } from "./patient-portrait";
import { ConfirmButton } from "./confirm-button";
import { LoadingCapsule } from "./loading-capsule";
import { useEffect, useId, useRef, useState } from "react";
import {
  Bell,
  CalendarDays,
  History,
  Pill,
  UsersRound,
  Check,
  ClipboardCheck,
  Hand,
  Clock3,
  WifiOff,
  ChevronDown,
  ChevronRight,
  ChevronLeft,
  Pencil,
  UserRoundPlus,
  Archive,
  UserRound,
} from "lucide-react";
import { Brand } from "./sign-in";
import { AccountDetails } from "./account-login";
import { AccountAvatar, avatarSource } from "./account-avatar";
import { OnboardingTour } from "./onboarding-tour";
import {
  type Data,
  type Act,
  type Group,
  type Patient,
  type ScheduleChange,
  usePlatform,
  displayTime,
  displayScheduleTime,
  localDay,
  offsetCalendarDay,
  timeZoneLabel,
} from "../lib/platform";
import {
  Form,
  GroupForm,
  JoinForm,
  PatientForm,
  RelationshipSelect,
  Invite,
} from "./care-forms";
import { MedicationForm, frequencyLabel } from "./medication-form";
import { PlatformDose, DoseStatus, eventLabel } from "./platform-dose";

const tabs = [
  { name: "Today", icon: CalendarDays },
  { name: "Medications", icon: Pill },
  { name: "History", icon: History },
  { name: "Family", icon: UsersRound },
];
const familyTabs = ["Overview", "Caregivers", "Invitations", "Requests"] as const;
type FamilyTab = (typeof familyTabs)[number];
const familyLayoutKey = "bantaydose-family-layout";
const minimumDosesForFilter = 6;
const careGroupsHash = "#care-groups";
const actionSuccess: Partial<Record<string, string>> = {
  create: "Care group created.",
  join: "Membership request sent.",
  settings: "Care group details saved.",
  finish: "Care group setup complete.",
  skip: "Care group setup complete.",
  cancel_setup: "Care group setup cancelled.",
  patient_relationship: "Relationship updated.",
  archive: "Patient archived.",
  stop: "Medication discontinued.",
  invite: "Invitation created.",
  revoke: "Invitation revoked.",
  approve: "Membership request approved.",
  decline: "Membership request declined.",
  assign: "Patient access granted.",
  unassign: "Patient access removed.",
  remove: "Caregiver removed.",
  transfer: "Care group ownership transferred.",
  preferences: "Reminder preference saved.",
  claim: "Dose claimed.",
  given: "Administration recorded.",
  not_given: "Dose recorded as not given.",
  verify: "Dose marked for verification.",
  request: "Handoff request sent.",
  accept: "Handoff accepted.",
  reject: "Handoff declined.",
  correct: "Correction saved.",
};
const scheduleHistoryFields = [
  ["strength", "Medication strength"], ["form", "Pharmaceutical form"],
  ["dosage", "Prescribed dose per administration"], ["frequency", "Frequency"],
  ["weekdays", "Selected weekdays"], ["interval", "Repeat interval"],
  ["times", "Scheduled times"], ["start", "Start date"], ["end", "End date"],
  ["instructions", "Special instructions"], ["remind", "Reminder preferences"],
  ["stopped", "Schedule status"],
] as const;
function scheduleValue(value: unknown, key: string, locale: string, t: (value: string) => string) {
  if (Array.isArray(value)) return key === "times"
    ? value.map((time) => displayScheduleTime(String(time), locale)).join(", ")
    : value.join(", ");
  if (value === null || value === undefined || value === "") return "—";
  if (key === "stopped" && typeof value === "boolean") return t(value ? "Discontinued" : "Active");
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}
function changedScheduleFields(change: ScheduleChange, locale: string, t: (value: string) => string) {
  const before: Record<string, unknown> = { ...change.details.previous?.details, name: change.details.previous?.name, stopped: change.details.previous?.stopped };
  const after: Record<string, unknown> = { ...change.details.updated.details, name: change.details.updated.name, stopped: change.details.updated.stopped };
  return [
    ["name", "Medication name"] as const,
    ...scheduleHistoryFields,
  ].filter(([key]) => change.action === "medication"
    ? ["strength", "form", "dosage", "times"].includes(key) && after[key]
    : JSON.stringify(before[key]) !== JSON.stringify(after[key]))
    .map(([key, label]) => ({ label, before: scheduleValue(before[key], key, locale, t), after: scheduleValue(after[key], key, locale, t) }));
}
function ScheduleChangeSummary({ change, data, locale, zone, t }: {
  change: ScheduleChange;
  data: Data;
  locale: string;
  zone: string;
  t: (value: string) => string;
}) {
  const actor = data.members.find((member) => member.user_id === change.actor)?.name ?? t("Caregiver");
  const changed = changedScheduleFields(change, locale, t);
  const added = change.action === "medication";
  const effectiveDay = change.details.effective_on;
  return (
    <article className="history-entry schedule-history-entry" key={change.id}>
      <strong>{t(added ? "Medication added" : change.action === "stop" ? "Medication discontinued" : "Medication schedule updated")}</strong>
      <span>{change.details.medication_name}</span>
      <dl className="history-change-values">
        {changed.map((field) => (
          <div key={field.label}>
            <dt>{t(field.label)}</dt>
            <dd>{!added && <><del>{field.before}</del><span aria-hidden="true"> → </span></>}<strong>{field.after}</strong></dd>
          </div>
        ))}
      </dl>
      {effectiveDay && <span>{t(added ? "Start date" : "Effective")}: {new Date(`${effectiveDay}T00:00:00Z`).toLocaleDateString(locale, { timeZone: "UTC", dateStyle: "long" })}</span>}
      <span>{t(added ? "Added by" : "Updated by")} {actor} · {new Date(change.created_at).toLocaleString(locale, { timeZone: zone, hour12: true })}</span>
      {change.details.reason && <span>{t("Reason for change")}: {change.details.reason}</span>}
      <span className="history-category schedule-category">{t("Schedule change")}</span>
    </article>
  );
}
function tabFromUrl() {
  return tabs.find((t) => "#" + t.name.toLowerCase() === location.hash)?.name ?? "Today";
}
export function Platform({
  user,
  avatarId,
  logout,
  authError,
  notifySuccess,
}: {
  user: string;
  avatarId: unknown;
  logout: () => Promise<void>;
  authError: string;
  notifySuccess: (message: string) => void;
}) {
  const { t, locale } = useLanguage();
  const s = usePlatform(user);
  const { data } = s;
  const act: Act = async (op, patientId, fields) => {
    const result = await s.act(op, patientId, fields);
    if (!result) return result;
    const message = op === "patient"
      ? (patientId ? "Patient profile updated." : "Patient profile added.")
      : op === "medication"
        ? (fields?.id ? "Medication schedule updated." : "Medication added. Schedule saved.")
        : actionSuccess[op];
    if (message) notifySuccess(message);
    return result;
  };
  const group = data?.groups.find((g) => g.id === s.group);
  const profileMenu = useRef<HTMLDetailsElement>(null);
  const pageHeading = useRef<HTMLHeadingElement>(null);
  const insightsKey = "bantaydose-ai-insights-" + user;
  const [showInsights, setShowInsights] = useState(() => {
    try { return localStorage.getItem(insightsKey) !== "hidden"; }
    catch { return true; }
  });
  const [replay, setReplay] = useState(0);
  const [tab, setTab] = useState(tabFromUrl),
    [panel, setPanel] = useState(() =>
      location.hash === careGroupsHash || new URLSearchParams(location.search).has("invite")
        ? "Switch Care Group"
        : "",
    ),
    [patientId, setPatient] = useState(""),
    [selected, setSelected] = useState<{ id: string; review?: boolean } | null>(null);
  const [edit, setEdit] = useState("");
  const [familySection, setFamilySection] = useState<FamilyTab>("Overview");
  const [historyFilter, setHistoryFilter] = useState<"all" | "dose" | "schedule" | "handoff">("all");
  const [pendingOnly, setPendingOnly] = useState(false);
  const [selectedDay, setSelectedDay] = useState("");
  const [editingSetupGroup, setEditingSetupGroup] = useState("");
  const [noticeTarget, setNoticeTarget] = useState<Data["notifications"][number]>();
  useEffect(() => {
    if (panel === "Membership requests" || panel === "Schedule activity") pageHeading.current?.focus();
  }, [panel]);
  useEffect(() => {
    const changed = () => {
      if (!new URLSearchParams(location.search).has("invite"))
        setPanel(location.hash === careGroupsHash ? "Switch Care Group" : "");
      setTab(tabFromUrl());
      setSelectedDay("");
      setPendingOnly(false);
      setEdit("");
      setSelected(null);
    };
    const hash = () => {
      if (location.hash === "#main") return;
      setTab(tabFromUrl());
      setPanel(location.hash === careGroupsHash ? "Switch Care Group" : "");
      setSelected(null);
      setEdit("");
    };
    const dismissMenu = (event: PointerEvent | FocusEvent) => {
      const menu = profileMenu.current;
      if (menu?.open && event.target instanceof Node && !menu.contains(event.target)) menu.open = false;
    };
    document.addEventListener("pointerdown", dismissMenu);
    document.addEventListener("focusin", dismissMenu);
    window.addEventListener("care-group-changed", changed);
    window.addEventListener("hashchange", hash);
    return () => {
      document.removeEventListener("pointerdown", dismissMenu);
      document.removeEventListener("focusin", dismissMenu);
      window.removeEventListener("care-group-changed", changed);
      window.removeEventListener("hashchange", hash);
    };
  }, []);
  const patient =
    data?.patients.find((p) => p.id === patientId) ??
    data?.patients.find((p) => !p.archived) ??
    data?.patients[0];
  const me = data?.members.find((m) => m.user_id === user)?.name ?? "Account";
  const admin = group?.role === "admin";
  const meds =
    data?.medications.filter((m) => m.patient_id === patient?.id) ?? [];
  const doses =
    data?.doses.filter((d) => meds.some((m) => m.id === d.medication_id)) ?? [];
  const scheduleChanges = (data?.schedule_changes ?? []).filter((change) => change.details.patient_id === patient?.id);
  const handoffKinds = new Set(["request", "accept", "reject", "reassigned"]);
  const doseEvents = (data?.events ?? []).filter((event) => doses.some((dose) => dose.id === event.dose_id));
  const historyItems = [
    ...(historyFilter === "all" || historyFilter === "schedule"
      ? scheduleChanges.map((change) => ({ type: "schedule" as const, at: change.created_at, change })) : []),
    ...(historyFilter !== "schedule" || doseEvents.some((event) => event.kind === "schedule_cancelled")
      ? doseEvents.filter((event) => historyFilter === "all"
        || historyFilter === "schedule" && event.kind === "schedule_cancelled"
        || historyFilter === "handoff" && handoffKinds.has(event.kind)
        || historyFilter === "dose" && !handoffKinds.has(event.kind) && event.kind !== "schedule_cancelled")
        .map((event) => ({ type: "dose" as const, at: event.occurred_at, event })) : []),
  ].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  const today = group && data ? localDay(data.now, group.timezone) : "";
  const lastAvailableDay = today ? offsetCalendarDay(today, 1) : "";
  const scheduleDay = selectedDay || today;
  const isToday = scheduleDay === today;
  const scheduleDate = new Date(`${scheduleDay}T00:00:00Z`);
  const scheduledDoses = doses.filter(
    (d) =>
      !d.cancelled &&
      group &&
      localDay(d.scheduled_at, group.timezone) === scheduleDay,
  );
  const done = scheduledDoses.filter((d) => d.outcome === "given").length;
  const showDoseFilter = scheduledDoses.length >= minimumDosesForFilter;
  const visibleDoses = showDoseFilter && pendingOnly
    ? scheduledDoses.filter((d) => !d.outcome || d.outcome === "verify")
    : scheduledDoses;
  const chosen = doses.find((d) => d.id === selected?.id);
  const requestedMembership = data?.requests.find((request) =>
    request.household_id === group?.id && request.id === noticeTarget?.request_id);
  const notifiedActivity = (data?.schedule_changes ?? []).filter((change) =>
    change.details.patient_id === noticeTarget?.patient_id &&
    (noticeTarget?.schedule_activity_id == null || change.id === noticeTarget.schedule_activity_id));
  function changeScheduleDay(day: string) {
    setSelectedDay(day === today ? "" : day);
    setPendingOnly(false);
    setSelected(null);
  }
  function changeGroup(id: string) {
    history.replaceState(null, "", location.pathname);
    s.choose(id);
    setPanel("");
    setTab("Today");
    setPatient("");
    setPendingOnly(false);
    setSelectedDay("");
    setEditingSetupGroup("");
    setEdit("");
    setSelected(null);
  }
  function navigate(name: string) {
    if (name === "Today" && selectedDay) changeScheduleDay(today);
    setTab(name);
    setPanel("");
    setEdit("");
    setSelected(null);
    window.scrollTo(0, 0);
  }
  function openNotice(notice: Data["notifications"][number]) {
    setNoticeTarget(notice);
    if (notice.dose_id && group && data) {
      const dose = data.doses.find((row) => row.id === notice.dose_id);
      const medication = data.medications.find((row) => row.id === dose?.medication_id);
      if (dose && medication) {
        setPatient(medication.patient_id);
        navigate("Today");
        history.pushState(null, "", "#today");
        changeScheduleDay(localDay(dose.scheduled_at, group.timezone));
        setSelected({ id: dose.id });
        return;
      }
    }
    if (notice.request_id || notice.message === "Caregiver approval requested") {
      setPanel("Membership requests");
    } else if (notice.schedule_activity_id || notice.message === "Medication schedule changed") {
      setPanel("Schedule activity");
    } else if (notice.message === "Membership approved") {
      navigate("Family");
      history.pushState(null, "", "#family");
      setFamilySection("Caregivers");
    }
    window.scrollTo(0, 0);
  }
  function nav(mobile: boolean) {
    return (
      <nav
        className={mobile ? "bottom-nav" : "top-nav"}
        aria-label={t(mobile ? "Mobile" : "Main")}
      >
        {tabs.map(({ name, icon: I }) => (
          <a
            key={name}
            href={"#" + name.toLowerCase()}
            aria-current={tab === name && !panel ? "page" : undefined}
            onClick={() => navigate(name)}
          >
            <I size={19} />
            {t(name)}
          </a>
        ))}
      </nav>
    );
  }
  const wizard = group && admin && group.setup_step < 5;
  const editingGroupDetails = !!wizard && editingSetupGroup === group?.id && group?.setup_step === 2;
  const canCancelSetup = wizard && group.setup_step === 2 && !data?.patients.length &&
    !data?.invitations.length && !data?.members.some((member) => member.user_id !== user);
  function showCareGroupList() {
    setEditingSetupGroup("");
    history.pushState(null, "", careGroupsHash);
    setPanel("Switch Care Group");
    window.scrollTo(0, 0);
  }
  return (
    <>
      <header className="app-header">
        <div className="header-inner">
          <Brand />
          {group && !wizard && nav(false)}
          <div className="profile-actions">
            {group && (
              <button
                className="notice-button"
                aria-label={
                  t("Alerts, {n} unread", { n: data?.notifications.filter((n) => !n.is_read).length ?? 0 })
                }
                onClick={() => setPanel("Notifications")}
              >
                <Bell size={20} aria-hidden="true" />{t("Alerts")}
              </button>
            )}
            <details ref={profileMenu} className="profile" onKeyDown={(event) => {
              if (event.key === "Escape" && event.currentTarget.open) {
                event.currentTarget.open = false;
                event.currentTarget.querySelector("summary")?.focus();
              }
            }}>
              <summary aria-label={t("Account menu for {name}", { name: me })}>
                <AccountAvatar id={avatarId} />
                <span className="profile-name">{me}</span>
                <ChevronDown size={16} />
              </summary>
              <div className="profile-panel">
                <LanguagePicker />
                <button disabled={!data} onClick={() => {
                  if (profileMenu.current) profileMenu.current.open = false;
                  setReplay((value) => value + 1);
                }}>{t("Quick guide")}</button>
                {[
                  "My Account",
                  "Notification Preferences",
                  "Switch Care Group",
                  ...(admin ? ["Care Group Settings"] : []),
                  "Privacy and Security",
                ].map((label) => (
                  <button
                    key={label}
                    onClick={(e) => {
                      e.currentTarget
                        .closest("details")
                        ?.removeAttribute("open");
                      setPanel(label);
                    }}
                  >
                    {t(label)}
                  </button>
                ))}
                <button onClick={logout}>{t("Sign Out")}</button>
              </div>
            </details>
          </div>
        </div>
      </header>
      <main id="main" className="dashboard platform">
        {data && <OnboardingTour user={user} replay={replay} screen={!group || panel === "Switch Care Group" ? "groups" : wizard ? "setup" : "dashboard"} />}
        {(s.error || authError) && (
          <div role="alert" className="feedback">
            {t(s.error || authError)}
            <button onClick={s.refresh}>{t("Refresh")}</button>
          </div>
        )}
        {!data ? (
          s.refreshFailed ? <p className="empty">{t("Your care group could not be loaded. Use Refresh to try again.")}</p> :
          <p className="empty loading-status loading-status-centered care-group-loading" role="status"><LoadingCapsule />{t("Loading care group…")}</p>
        ) : (
          <>
            <div className="page-intro">
              <div>
                <h1 ref={pageHeading} tabIndex={-1}>
                  {t(panel ||
                    (!group
                      ? "Your care groups"
                      : wizard
                        ? "Set up your care group"
                        : tab === "Today" && !isToday ? "Daily Schedule" : tab))}
                </h1>
                {group && (
                  <p>
                    {group.name}
                  </p>
                )}
              </div>
              <span className={s.ready ? "sync-state" : "sync-state disconnected"} role="status">
                {s.ready ? <Check size={18} aria-hidden="true" /> : s.offline || s.refreshFailed ? <WifiOff size={18} aria-hidden="true" /> : <Clock3 size={18} aria-hidden="true" />}
                {t(s.ready ? "Up to date" : s.offline ? "Offline" : s.busy ? "Saving" : s.refreshFailed ? "Updates paused" : "Connecting")}
              </span>
            </div>
            {panel && panel !== "Switch Care Group" ? (
              <section className="manage-card">
                <button className="secondary" onClick={() => setPanel(
                  panel === "Membership requests" || panel === "Schedule activity" ? "Notifications" : "",
                )}>
                  {t(panel === "Membership requests" || panel === "Schedule activity" ? "Back to alerts" : "Back")}
                </button>
                {panel === "Notifications" &&
                  (data.notifications.length ? (
                    <ul className="notification-list">
                      {data.notifications.map((n) => {
                        const request = admin && data.requests.find((item) => item.id === n.request_id);
                        const activity = data.schedule_changes?.find((item) => item.id === n.schedule_activity_id);
                        const doseAvailable = n.dose_id && !wizard && data.doses.some((row) => row.id === n.dose_id);
                        const action = doseAvailable ? "Open dose"
                          : admin && (n.request_id || n.message === "Caregiver approval requested") ? (n.request_id ? "Open request" : "Open requests")
                          : n.schedule_activity_id || n.message === "Medication schedule changed" ? "View schedule activity"
                          : n.message === "Membership approved" ? "View caregivers" : null;
                        return (
                        <li className="notification-row" key={n.id}>
                          <p>{notificationText(n.message, !!n.dose_id, t, locale)}
                            {request ? <> · {request.name}</> : activity && <> · {activity.details.medication_name}</>}
                          </p>
                          <div className="notification-actions">
                            {action && <button type="button" onClick={() => openNotice(n)}>{t(action)}</button>}
                            {n.is_read ? (
                              <span className="muted">{t("Read")}</span>
                            ) : (
                              <button onClick={() => act("read", null, { notice: n.id })} disabled={!s.ready}>
                                {t("Mark read")}
                              </button>
                            )}
                          </div>
                        </li>
                        );
                      })}
                    </ul>
                  ) : (
                    <p>{t("No notifications yet.")}</p>
                  ))}
                {panel === "Membership requests" && group && admin && (
                  noticeTarget?.request_id ? (
                    requestedMembership
                      ? <MembershipRequest request={requestedMembership} act={act} zone={group.timezone} ready={s.ready} />
                      : <p>{t("This request is unavailable.")}</p>
                  ) : (
                    <div className="manage-card">
                      {data.requests.filter((request) => request.household_id === group.id && request.state === "pending")
                        .map((request) => <MembershipRequest key={request.id} request={request} act={act} zone={group.timezone} ready={s.ready} />)}
                      {!data.requests.some((request) => request.household_id === group.id && request.state === "pending")
                        && <p>{t("No pending requests.")}</p>}
                    </div>
                  )
                )}
                {panel === "Schedule activity" && group && (
                  notifiedActivity.length
                    ? notifiedActivity.map((change) => <ScheduleChangeSummary key={change.id} change={change} data={data} locale={locale} zone={group.timezone} t={t} />)
                    : <p>{t("This schedule activity is unavailable.")}</p>
                )}
                {panel === "My Account" && (
                  <>
                    <AccountDetails user={user} avatarId={avatarId} onSaved={notifySuccess} />
                    <section className="display-preferences" aria-labelledby="display-preferences-heading">
                      <h2 id="display-preferences-heading">{t("Display preferences")}</h2>
                      <label className="check">
                        <input type="checkbox" checked={showInsights} aria-describedby="ai-insights-help"
                          onChange={(event) => {
                            const visible = event.target.checked;
                            setShowInsights(visible);
                            try {
                              localStorage.setItem(insightsKey, visible ? "shown" : "hidden");
                              notifySuccess("Display preference saved.");
                            }
                            catch { /* Use the preference for this visit. */ }
                          }} />
                        {t("Show AI report insights")}
                      </label>
                      <p id="ai-insights-help" className="muted">{t("Applies to dose details on this device.")}</p>
                    </section>
                  </>
                )}
                {panel === "Privacy and Security" && (
                  <p>
                    {t("Only authorized group members can see assigned patient records. Sign out when using a shared device. Ask your Care Admin to review access or add a correction to a record.")}
                  </p>
                )}
                {panel === "Notification Preferences" && !data.patients.length &&
                  <p>{t("Reminder preferences appear here when you have patient access.")}</p>}
                {panel === "Notification Preferences" &&
                  data.patients.map((p) => (
                    <label className="check" key={p.id}>
                      <input
                        type="checkbox"
                        disabled={!s.ready}
                        checked={
                          data.preferences.find((f) => f.patient_id === p.id)
                            ?.reminders ?? true
                        }
                        onChange={(e) =>
                          act("preferences", p.id, {
                            enabled: e.target.checked,
                          })
                        }
                      />
                      {p.name} {t("reminders")}
                    </label>
                  ))}
                {panel === "Care Group Settings" && admin && (
                  <Form
                    label="Save group name"
                    disabled={!s.ready}
                    submit={async (f) => {
                      await act("settings", null, Object.fromEntries(f));
                    }}
                  >
                    <label>
                      {t("Care group name")}
                      <input name="name" required defaultValue={group?.name} />
                    </label>
                  </Form>
                )}
              </section>
            ) : !group || panel === "Switch Care Group" ? (
              <fieldset disabled={!s.ready} className="manage-grid">
                {data.groups.map((g) => (
                  <button
                    className="secondary"
                    key={g.id}
                    onClick={() => changeGroup(g.id)}
                  >
                    {g.role === "admin" && g.setup_step < 5
                      ? t("Resume setup for {group}", { group: g.name })
                      : `${g.name} · ${t(g.role === "admin" ? "Care Admin" : "Caregiver")}`}
                  </button>
                ))}
                <section className="manage-card" id="create-group">
                  <h2>{t("Create a care group")}</h2>
                  <p>{t("Step 1 of 4")}</p>
                  <GroupForm act={act} choose={changeGroup} />
                </section>
                <section className="manage-card" id="join-group">
                  <h2>{t("Join a care group")}</h2>
                  <JoinForm act={act} />
                  {data.requests
                    .filter((r) => r.user_id === user)
                    .map((r) => (
                      <p key={r.id}>{t("Membership request ·")} {t(r.state)}</p>
                    ))}
                </section>
              </fieldset>
            ) : wizard ? (
              <section className="manage-card wizard">
                <p>{t("Step")} {editingGroupDetails ? 1 : group.setup_step} {t("of 4")}</p>
                {group.setup_step !== 3 && <progress max={4} value={editingGroupDetails ? 1 : group.setup_step} aria-label={t("Care group setup progress")} />}
                {group.setup_step !== 3 && <h2>
                  {
                    t([
                      "",
                      "",
                      editingGroupDetails ? "Care group details" : "Who are you caring for?",
                      "",
                      "Invite Caregivers (optional)",
                    ][group.setup_step])
                  }
                </h2>}
                <fieldset disabled={!s.ready} className="manage-card">
                {group.setup_step === 2 && (editingGroupDetails ? (
                  <Form label="Save and continue to patient setup"
                    back={{ label: "Cancel changes", action: () => setEditingSetupGroup("") }}
                    submit={async (f) => {
                      if (await act("settings", null, Object.fromEntries(f))) setEditingSetupGroup("");
                    }}>
                    <label>{t("Care group name")}<input name="name" defaultValue={group.name} required /></label>
                    <p><strong>{t("Time zone")}</strong> · {timeZoneLabel(group.timezone, locale, data.now)}</p>
                  </Form>
                ) : <>
                    <p>{t("Create a profile for the person whose medications you’ll be managing.")}</p>
                    <PatientForm act={act} onboarding done={setPatient} />
                  </>)}
                {group.setup_step === 3 && patient && (
                  <>
                    {meds.filter(m => !m.stopped).map(m => <p key={m.id}>{m.name} &middot; {m.details.dosage}</p>)}
                    <MedicationForm key={edit + patient.id} zone={group.timezone} patient={patient} act={act} workspace={data}
                      done={() => {
                        setEdit(String(Number(edit || 0) + 1));
                      }} />
                    {meds.some(m => !m.stopped) && <button className="secondary" disabled={!s.ready}
                      onClick={() => act("continue_medications")}>{t("Continue to invitations")}</button>}
                  </>
                )}
                {group.setup_step === 4 && (
                  <>
                    <Invite act={act} data={data} group={group} />
                    <button className="secondary" disabled={!s.ready} onClick={() => act("skip")}>{t("Skip for now")}</button>
                    {data.invitations.length > 0 && <button className="primary" disabled={!s.ready} onClick={() => act("finish")}>{t("Open Today")}</button>}
                  </>
                )}
                </fieldset>
                {group.setup_step === 2 && !editingGroupDetails && (
                  <button type="button" className="secondary" disabled={s.busy}
                    onClick={() => setEditingSetupGroup(group.id)}>{t("Back to care group details")}</button>
                )}
                <div className="setup-exit">
                  <div className="confirm-actions setup-exit-actions">
                    <button type="button" className="secondary" disabled={s.busy} onClick={showCareGroupList}>{t("Finish setup later")}</button>
                    {canCancelSetup && (
                      <fieldset disabled={!s.ready}>
                        <ConfirmButton className="secondary destructive" label="Cancel setup"
                          question={t("Cancel setup for {group}? The empty group will be removed from your list.", { group: group.name })}
                          onConfirm={async () => {
                            if (await act("cancel_setup")) {
                              showCareGroupList();
                            }
                          }} />
                      </fieldset>
                    )}
                  </div>
                  <p className="muted">{t("Your saved progress will be here when you return.")}</p>
                </div>
              </section>
            ) : (
              <div className={tab === "Today" ? "workspace-content today-layout" : "workspace-content"}>
                <aside className="patient-context" aria-label={t("Patient")}>
                {tab === "Today" && patient && (
                  <div className="patient-identity">
                    <PatientPortrait patient={patient} />
                    <h2>{patient.details.preferred || patient.name}</h2>
                  </div>
                )}
                <label className="patient-select">
                  {t("Patient")}
                  <select
                    value={patient?.id ?? ""}
                    onChange={(e) => {
                      setPatient(e.target.value);
                      setPendingOnly(false);
                      setEdit("");
                      setSelected(null);
                    }}
                  >
                    {!patient && <option>{t("No patients assigned")}</option>}
                    {data.patients.map((p) => (
                      <option value={p.id} key={p.id}>
                        {p.name}
                        {p.archived ? " " + t("(archived)") : ""}
                      </option>
                    ))}
                  </select>
                </label>
                {tab === "Today" && scheduledDoses.length > 0 && (
                      <div className="patient-progress">
                        <p>
                          <strong>{done} {t("of")} {scheduledDoses.length}</strong> {t("doses recorded as given")}
                        </p>
                        <progress aria-label={t(isToday ? "Today's doses recorded as given" : "Selected day’s doses recorded as given")} max={scheduledDoses.length} value={done} />
                      </div>
                )}
                </aside>
                {tab === "Today" && (
                  <section className="daily-schedule" aria-labelledby="schedule-heading">
                    <header className="section-intro">
                    <time className="schedule-date" dateTime={scheduleDay}>
                      <span>{scheduleDate.toLocaleDateString(locale, { timeZone: "UTC", month: "short" })}</span>
                      <strong>{scheduleDate.toLocaleDateString(locale, { timeZone: "UTC", day: "numeric" })}</strong>
                    </time>
                    <div>
                    <h2 id="schedule-heading">{t("Medication schedule")}</h2>
                    <p>
                      {scheduleDate.toLocaleDateString(locale, {
                        timeZone: "UTC",
                        weekday: "long",
                      })}{" "}
                      · {timeZoneLabel(group.timezone, locale, data.now)}
                    </p>
                    </div>
                    </header>
                    <div className="schedule-date-navigation" role="group" aria-label={t("Browse schedule by date")}>
                      <button type="button" className="square" aria-label={t("Previous day")}
                        onClick={() => changeScheduleDay(offsetCalendarDay(scheduleDay, -1))}>
                        <ChevronLeft size={20} aria-hidden="true" />
                      </button>
                      <input className="schedule-date-input" type="date" aria-label={t("Schedule date")}
                        value={scheduleDay} max={lastAvailableDay}
                        onChange={(event) => {
                          if (event.currentTarget.value && event.currentTarget.validity.valid)
                            changeScheduleDay(event.currentTarget.value);
                        }} />
                      <button type="button" className="square" aria-label={t("Next day")} disabled={scheduleDay >= lastAvailableDay}
                        onClick={() => changeScheduleDay(offsetCalendarDay(scheduleDay, 1))}>
                        <ChevronRight size={20} aria-hidden="true" />
                      </button>
                      {!isToday && <button type="button" className="secondary" onClick={() => changeScheduleDay(today)}>{t("Back to today")}</button>}
                    </div>
                    {showDoseFilter && (
                      <div className="dose-filter" role="group" aria-label={t(isToday ? "Filter today’s doses" : "Filter doses for this date")}>
                        <button type="button" className="secondary" aria-pressed={!pendingOnly} onClick={() => setPendingOnly(false)}>{t("All doses")}</button>
                        <button type="button" className="secondary" aria-pressed={pendingOnly} onClick={() => setPendingOnly(true)}>{t("Pending doses")}</button>
                      </div>
                    )}
                    {scheduledDoses.length === 0 ? (
                      <div className="schedule-empty">
                        <p>{t(patient ? (isToday ? "No doses scheduled today" : "No dose records for this date") : "No patients assigned")}</p>
                        {patient && (
                          <a className="secondary" href="#medications" onClick={() => navigate("Medications")}>
                            <Pill size={18} aria-hidden="true" />{t("View medications")}
                          </a>
                        )}
                      </div>
                    ) : visibleDoses.length === 0 && (
                      <p className="schedule-empty" role="status">{t(isToday ? "No pending doses today" : "No pending doses for this date")}</p>
                    )}
                    {visibleDoses.length > 0 && <div className="schedule-columns" aria-hidden="true">
                      <span>{t("Time")}</span><span>{t("Medication")}</span><span>{t("Status")}</span>
                    </div>}
                    {visibleDoses.map((d) => {
                      const m = meds.find((m) => m.id === d.medication_id)!;
                      const claimable = !d.owner_id && !d.outcome;
                      const canReview = d.owner_id === user && !d.outcome && !d.handoff_to &&
                        Date.parse(d.scheduled_at) <= Date.parse(data.now);
                      const hasAction = claimable || canReview;
                      return (
                        <article className="schedule-row" key={d.id}>
                          <button
                            className={hasAction ? "row-body" : "row-body with-detail"}
                            onClick={() => setSelected({ id: d.id })}
                          >
                            <time id={`time-${d.id}`} dateTime={d.scheduled_at}>
                              {displayTime(d.scheduled_at, group.timezone, locale)}
                            </time>
                            <span className="dose-product" id={`medicine-${d.id}`}>
                              <strong>{m.name}</strong>
                              <small>{m.details.dosage}</small>
                            </span>
                            <DoseStatus d={d} data={data} />
                            {!hasAction && <ChevronRight className="detail-arrow" size={18} aria-hidden="true" />}
                          </button>
                          {claimable && (
                            <button
                              className="primary row-action"
                              aria-describedby={`medicine-${d.id} time-${d.id}`}
                              disabled={!s.ready}
                              onClick={() =>
                                act("claim", patient?.id, { id: d.id })
                              }
                            >
                              <Hand size={18} aria-hidden="true" />{t("I’ll handle this")}
                            </button>
                          )}
                          {canReview && (
                            <button className="secondary row-action" disabled={!s.ready}
                              aria-describedby={`medicine-${d.id} time-${d.id}`}
                              onClick={() => setSelected({ id: d.id, review: true })}>
                              <ClipboardCheck size={18} aria-hidden="true" />{t("Record as given")}
                            </button>
                          )}
                        </article>
                      );
                    })}
                    {isToday && doses.some(
                      (d) =>
                        !d.cancelled && localDay(d.scheduled_at, group.timezone) <
                          localDay(data.now, group.timezone) &&
                        (!d.outcome || d.outcome === "verify"),
                    ) && (
                      <details className="follow-up">
                        <summary>{t("Earlier doses needing follow-up")}</summary>
                        {doses
                          .filter(
                            (d) =>
                              !d.cancelled && localDay(d.scheduled_at, group.timezone) <
                                localDay(data.now, group.timezone) &&
                              (!d.outcome || d.outcome === "verify"),
                          )
                          .map((d) => (
                            <button
                              key={d.id}
                              onClick={() => setSelected({ id: d.id })}
                            >
                              {meds.find((m) => m.id === d.medication_id)?.name}{" "}
                              · {localDay(d.scheduled_at, group.timezone)}
                            </button>
                          ))}
                      </details>
                    )}
                  </section>
                )}
                {tab === "Medications" && (
                  <fieldset disabled={!s.ready} className="manage-card medication-list">
                    {admin && patient && !patient.archived && !edit && (
                      <button
                        className="primary"
                        onClick={() => setEdit("new")}
                      >
                        {t("Add medication")}
                      </button>
                    )}
                    {admin && edit && patient && !patient.archived && (
                      <>
                      <MedicationForm
                        key={edit + patient.id}
                        patient={patient}
                        med={meds.find((m) => m.id === edit)}
                        zone={group.timezone}
                        act={act}
                        workspace={data}
                        done={() => {
                          setEdit("");
                        }}
                      />
                      <button type="button" className="secondary" onClick={() => setEdit("")}>{t("Cancel medication changes")}</button>
                      </>
                    )}
                    {!meds.length && <p>{t("No medication schedules.")}</p>}
                    {meds.map((m) => (
                      <article key={m.id}>
                        <h3>
                          {m.name} {m.details.strength}
                        </h3>
                        <p className="med-directions">
                          {m.details.dosage} · {m.details.form} ·{" "}
                          {m.stopped
                            ? t("Discontinued")
                            : frequencyLabel(m.details, t)}
                        </p>
                        <p>
                          {m.details.times?.map((time) => displayScheduleTime(time, locale)).join(", ")} · {timeZoneLabel(group.timezone, locale, data.now)}
                        </p>
                        <p>{m.details.instructions}</p>
                        {m.effective_on && m.effective_on > today && <p>{t("Scheduled update")} · {m.effective_on}</p>}
                        {m.superseded_at && <p>{t(Date.parse(m.superseded_at) > Date.parse(data.now) ? "Original schedule until" : "Previous schedule ended")} · {new Date(m.superseded_at).toLocaleString(locale, { timeZone: group.timezone, hour12: true })}</p>}
                        {admin && !patient?.archived && !m.stopped && !m.superseded_at &&
                          (!m.effective_on || m.effective_on <= today) && (
                          <div className="outlined-actions">
                            <button className="secondary" onClick={() => setEdit(m.id)}>
                              {t("Edit schedule")}
                            </button>
                            <ConfirmButton className="secondary destructive" label="Discontinue"
                              question={t("Discontinue this schedule? Earlier records are preserved.")}
                              onConfirm={() => void act("stop", patient?.id, { id: m.id })} />
                          </div>
                        )}
                        {!m.superseded_at && m.series_id && scheduleChanges.some((change) =>
                          meds.some((version) => version.series_id === m.series_id && version.id === change.details.version_id),
                        ) && (
                          <details className="medication-version-history">
                            <summary>{t("Schedule version history")}</summary>
                            {scheduleChanges
                              .filter((change) => meds.some((version) => version.series_id === m.series_id && version.id === change.details.version_id))
                              .map((change) => <ScheduleChangeSummary key={change.id} change={change} data={data} locale={locale} zone={group.timezone} t={t} />)}
                          </details>
                        )}
                      </article>
                    ))}
                  </fieldset>
                )}
                {tab === "History" && (
                  <section className="manage-card">
                    <h2>{t("Patient activity")}</h2>
                    <div className="history-filters" role="group" aria-label={t("History categories")}>
                      {([
                        ["all", "All activity"], ["dose", "Dose activity"],
                        ["schedule", "Schedule changes"], ["handoff", "Handoffs"],
                      ] as const).map(([value, label]) => (
                        <button key={value} type="button" className={historyFilter === value ? "active" : ""}
                          aria-pressed={historyFilter === value} onClick={() => setHistoryFilter(value)}>{t(label)}</button>
                      ))}
                    </div>
                    {!historyItems.length && <p>{t("No activity in this category yet.")}</p>}
                    {historyItems.map((item) => item.type === "schedule" ? (
                      <ScheduleChangeSummary key={`schedule-${item.change.id}`} change={item.change} data={data} locale={locale} zone={group.timezone} t={t} />
                    ) : (
                      <button className={`history-entry ${handoffKinds.has(item.event.kind) ? "handoff-history-entry" : "dose-history-entry"}`}
                        key={`dose-${item.event.id}`} onClick={() => setSelected({ id: item.event.dose_id })}>
                        <strong>{t(eventLabel[item.event.kind] ?? item.event.kind)} · {meds.find((m) => m.id === doses.find((d) => d.id === item.event.dose_id)?.medication_id)?.name}</strong>
                        <span>{data.members.find((m) => m.user_id === item.event.actor_id)?.name ?? t("Caregiver")} · {new Date(item.event.occurred_at).toLocaleString(locale, { timeZone: group.timezone, hour12: true })}</span>
                        <span className={`history-category ${handoffKinds.has(item.event.kind) ? "handoff-category" : "dose-category"}`}>
                          {t(handoffKinds.has(item.event.kind) ? "Handoff" : item.event.kind === "schedule_cancelled" ? "Schedule change" : "Dose activity")}
                        </span>
                      </button>
                    ))}
                  </section>
                )}
                {tab === "Family" && (
                  <FamilyPanel user={user}
                    key={patient?.id}
                    data={data}
                    group={group}
                    patient={patient}
                    act={act}
                    select={setPatient}
                    ready={s.ready}
                    section={familySection}
                    setSection={setFamilySection}
                  />
                )}
                {chosen && patient && (
                  <PlatformDose
                    key={chosen.id}
                    showInsights={showInsights}
                    review={selected?.review}
                    d={chosen}
                    med={meds.find((m) => m.id === chosen.medication_id)!}
                    patient={patient}
                    group={group}
                    data={data}
                    user={user}
                    act={act}
                    ready={s.ready}
                    close={() => setSelected(null)}
                  />
                )}
              </div>
            )}
          </>
        )}
      </main>
      {group && !wizard && nav(true)}
    </>
  );
}

function PatientAccessButton({ data, patient, caregiver, act }: {
  data: Data;
  patient: Patient;
  caregiver: string;
  act: Act;
}) {
  const { t } = useLanguage();
  const assigned = data.assignments.some((a) => a.patient_id === patient.id && a.user_id === caregiver);
  return <ConfirmButton label={assigned ? "Remove patient access" : "Assign to selected patient"}
    question={assigned ? t("Remove access to this patient?") : undefined}
    onConfirm={() => void act(assigned ? "unassign" : "assign", patient.id, { target: caregiver })} />;
}

function MembershipRequest({ request, act, zone, ready }: {
  request: Data["requests"][number];
  act: Act;
  zone: string;
  ready: boolean;
}) {
  const { t, locale } = useLanguage();
  return (
    <article className="membership-request">
      <div className="request-identity">
        {avatarSource(request.avatar_id)
          ? <AccountAvatar id={request.avatar_id} size={48} />
          : <span className="request-avatar-fallback" aria-hidden="true"><UserRound size={22} /></span>}
        <div>
          <strong>{request.name}</strong>
          {request.created_at ? (
            <time dateTime={request.created_at}>
              {t("Requested {dateTime}", {
                dateTime: new Intl.DateTimeFormat(locale, {
                  timeZone: zone, dateStyle: "medium", timeStyle: "short", hour12: true,
                }).format(new Date(request.created_at)),
              })}
            </time>
          ) : <small>{t("Request time unavailable")}</small>}
        </div>
      </div>
      {request.state === "pending" ? (
        <fieldset className="outlined-actions" disabled={!ready}>
          <ConfirmButton label="Approve" question={t("Approve this membership request?")}
            onConfirm={() => void act("approve", null, { id: request.id })} />
          <ConfirmButton label="Decline" question={t("Decline this membership request?")}
            destructive onConfirm={() => void act("decline", null, { id: request.id })} />
        </fieldset>
      ) : <p className="muted">{t("Membership request ·")} {t(request.state)}</p>}
    </article>
  );
}

function FamilyPanel({
  user,
  data,
  group,
  patient,
  act,
  select,
  ready,
  section,
  setSection,
}: {
  user: string;
  data: Data;
  group: Group;
  patient?: Patient;
  act: Act;
  select: (id: string) => void;
  ready: boolean;
  section: FamilyTab;
  setSection: (section: FamilyTab) => void;
}) {
  const { t } = useLanguage();
  const [editing, setEditing] = useState("");
  const [editingRelationship, setEditingRelationship] = useState(false);
  const relationship = data.assignments.find(a => a.patient_id === patient?.id && a.user_id === user)?.relationship;
  const admin = group.role === "admin";
  const id = useId();
  const [layout, setLayout] = useState<"all" | "tabs">(() => {
    try { return localStorage.getItem(familyLayoutKey) === "tabs" ? "tabs" : "all"; }
    catch { return "all"; }
  });
  const visibleTabs = admin ? familyTabs : familyTabs.slice(0, 2);
  const selectedTab = visibleTabs.includes(section) ? section : "Overview";
  const tabbed = layout === "tabs";
  function changeLayout(next: typeof layout) {
    setLayout(next);
    try { localStorage.setItem(familyLayoutKey, next); } catch { /* This visit still uses the selected view. */ }
  }
  function panelProps(name: FamilyTab) {
    if (!tabbed) return {};
    return {
      id: `${id}-panel-${name}`,
      role: "tabpanel",
      "aria-labelledby": `${id}-tab-${name}`,
      hidden: name !== selectedTab,
      tabIndex: 0,
    };
  }
  return (
    <>
    <div className="family-layout-control" role="group" aria-label={t("Family layout")}>
      <span>{t("View")}</span>
      <button type="button" className="secondary" aria-pressed={!tabbed} onClick={() => changeLayout("all")}>{t("All sections")}</button>
      <button type="button" className="secondary" aria-pressed={tabbed} onClick={() => changeLayout("tabs")}>{t("Tabbed view")}</button>
    </div>
    {tabbed && (
      <div className="family-tabs" role="tablist" aria-label={t("Family sections")}>
        {visibleTabs.map((name, index) => (
          <button key={name} id={`${id}-tab-${name}`} type="button" role="tab"
            tabIndex={name === selectedTab ? 0 : -1}
            aria-selected={name === selectedTab} aria-controls={`${id}-panel-${name}`}
            onClick={() => setSection(name)}
            onKeyDown={(event) => {
              const last = visibleTabs.length - 1;
              let next: number;
              switch (event.key) {
                case "ArrowLeft": next = index === 0 ? last : index - 1; break;
                case "ArrowRight": next = index === last ? 0 : index + 1; break;
                case "Home": next = 0; break;
                case "End": next = last; break;
                default: return;
              }
              event.preventDefault();
              const nextTab = visibleTabs[next];
              setSection(nextTab);
              document.getElementById(`${id}-tab-${nextTab}`)?.focus();
            }}>{t(name)}</button>
        ))}
      </div>
    )}
    <fieldset disabled={!ready} className={tabbed ? "manage-grid family-tab-panels" : "manage-grid"}>
      <section className="manage-card" {...panelProps("Overview")}>
        <h2>{t("Patient profile")}</h2>
        {patient && (
          <>
            <div className="patient-identity"><PatientPortrait patient={patient} /><h3>{patient.name}</h3></div>
            {([["preferred", "Preferred name"], ["dob", "Date of birth"], ["notes", "Care notes"]] as const).map(([key, label]) =>
              patient.details[key] && <p key={key}><strong>{t(label)}</strong> · {patient.details[key]}</p>
            )}
            {relationship && <p><strong>{t("Your relationship")}</strong> · {t(relationship)}</p>}
            {editingRelationship && (
              <Form label="Save relationship" submit={async f => {
                if (await act("patient_relationship", patient.id, {relationship: f.get("relationship")})) {
                  setEditingRelationship(false);
                }
              }}>
                <RelationshipSelect value={relationship} />
              </Form>
            )}
          </>
        )}
        {((patient && !editingRelationship) || (admin && (!editing || (patient && !patient.archived)))) && (
          <div className="patient-actions">
            {patient && !editingRelationship && (
              <button onClick={() => setEditingRelationship(true)}>
                <Pencil size={18} aria-hidden="true" />{t("Edit your relationship")}
              </button>
            )}
            {admin && !editing && (
              <button onClick={() => setEditing("new")}>
                <UserRoundPlus size={18} aria-hidden="true" />{t("Add patient")}
              </button>
            )}
            {admin && patient && !editing && (
              <button onClick={() => setEditing("edit")}>
                <Pencil size={18} aria-hidden="true" />{t("Edit profile")}
              </button>
            )}
            {admin && patient && !patient.archived && (
              <ConfirmButton className="" label="Archive patient"
                question={t("Archive this patient and stop future scheduling?")}
                onConfirm={() => void act("archive", patient.id)}>
                <Archive size={18} aria-hidden="true" />{t("Archive patient")}
              </ConfirmButton>
            )}
          </div>
        )}
        {admin && editing && (
              <>
              <PatientForm
                key={editing}
                patient={editing === "edit" ? patient : undefined}
                relationship={editing === "edit" ? relationship : undefined}
                act={act}
                done={(id) => {
                  select(id);
                  setEditing("");
                }}
              />
              <button type="button" className="secondary" onClick={() => setEditing("")}>{t("Cancel patient changes")}</button>
              </>
        )}
      </section>
      <section className="manage-card" {...panelProps("Caregivers")}>
        <h2>{t("Caregivers")}</h2>
        {data.members
          .filter((m) => m.active)
          .map((m) => (
            <article key={m.user_id}>
              <h3>{m.name}</h3>
              <p>{m.role === "admin" ? t("Care Admin") : t("Caregiver")}</p>
              {admin && m.role === "caregiver" && (
                <div className="outlined-actions">
                  {patient && (
                    <PatientAccessButton data={data} patient={patient} caregiver={m.user_id} act={act} />
                  )}
                  {["transfer", "remove"].map((op) => (
                    <ConfirmButton
                      key={op}
                      label={op === "transfer" ? "Transfer ownership" : "Remove from group"}
                      question={op === "transfer"
                        ? t("Transfer administrative ownership to {name}?", { name: m.name })
                        : t("Remove {name} from this group?", { name: m.name })}
                      onConfirm={() => void act(op, null, { target: m.user_id })}
                    />
                  ))}
                </div>
              )}
            </article>
          ))}
      </section>
      {admin && (
        <>
          <section className="manage-card" {...panelProps("Invitations")}>
            <h2>{t("Invitations")}</h2>
            <Invite act={act} group={group} data={data} />
          </section>
          <section className="manage-card" {...panelProps("Requests")}>
            <h2>{t("Membership requests")}</h2>
            {!data.requests.some(
              (r) => r.household_id === group.id && r.state === "pending",
            ) && <p>{t("No pending requests.")}</p>}
            {data.requests
              .filter(
                (r) => r.household_id === group.id && r.state === "pending",
              )
              .map((request) => <MembershipRequest key={request.id} request={request} act={act} zone={group.timezone} ready={ready} />)}
          </section>
        </>
      )}
    </fieldset>
    </>
  );
}
