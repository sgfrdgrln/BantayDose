"use client";
import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import {
  Bell,
  CalendarDays,
  History,
  Pill,
  UsersRound,
  Radio,
  WifiOff,
  ChevronDown,
} from "lucide-react";
import { Brand } from "./sign-in";
import { AccountDetails } from "./account-login";
import { AccountAvatar } from "./account-avatar";
import {
  type Data,
  type Act,
  type Group,
  type Patient,
  usePlatform,
  displayTime,
  localDay,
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
function tabFromUrl() {
  return tabs.find((t) => "#" + t.name.toLowerCase() === location.hash)?.name ?? "Today";
}
export function Platform({
  user,
  avatarId,
  logout,
  authError,
}: {
  user: string;
  avatarId: unknown;
  logout: () => Promise<void>;
  authError: string;
}) {
  const s = usePlatform(user);
  const { data, act } = s;
  const group = data?.groups.find((g) => g.id === s.group);
  const profileMenu = useRef<HTMLDetailsElement>(null);
  const [tab, setTab] = useState(tabFromUrl),
    [panel, setPanel] = useState(() =>
      new URLSearchParams(location.search).has("invite")
        ? "Switch Care Group"
        : "",
    ),
    [patientId, setPatient] = useState(""),
    [selected, setSelected] = useState("");
  const [edit, setEdit] = useState("");
  useEffect(() => {
    const changed = () => {
      if (!new URLSearchParams(location.search).has("invite")) setPanel("");
      setTab(tabFromUrl());
      setEdit("");
      setSelected("");
    };
    const hash = () => {
      if (location.hash === "#main") return;
      setTab(tabFromUrl());
      setPanel("");
      setSelected("");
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
  const today = doses.filter(
    (d) =>
      !d.cancelled &&
      group &&
      data &&
      localDay(d.scheduled_at, group.timezone) ===
        localDay(data.now, group.timezone),
  );
  const done = today.filter((d) => d.outcome === "given").length;
  const chosen = doses.find((d) => d.id === selected);
  function changeGroup(id: string) {
    history.replaceState(null, "", location.pathname);
    s.choose(id);
    setPanel("");
    setTab("Today");
    setPatient("");
    setEdit("");
    setSelected("");
  }
  function navigate(name: string) {
    setTab(name);
    setPanel("");
    setEdit("");
    setSelected("");
    window.scrollTo(0, 0);
  }
  function nav(mobile: boolean) {
    return (
      <nav
        className={mobile ? "bottom-nav" : "top-nav"}
        aria-label={mobile ? "Mobile" : "Main"}
      >
        {tabs.map(({ name, icon: I }) => (
          <a
            key={name}
            href={"#" + name.toLowerCase()}
            aria-current={tab === name && !panel ? "page" : undefined}
            onClick={() => navigate(name)}
          >
            <I size={19} />
            {name}
          </a>
        ))}
      </nav>
    );
  }
  const wizard = group && admin && group.setup_step < 5;
  return (
    <>
      <header className="app-header">
        <div className="header-inner">
          <Brand />
          {group && !wizard && nav(false)}
          <div className="profile-actions">
            {group && (
              <button
                className="square"
                aria-label={
                  "Notifications, " +
                  data?.notifications.filter((n) => !n.is_read).length +
                  " unread"
                }
                onClick={() => setPanel("Notifications")}
              >
                <Bell size={20} />
              </button>
            )}
            <details ref={profileMenu} className="profile" onKeyDown={(event) => {
              if (event.key === "Escape" && event.currentTarget.open) {
                event.currentTarget.open = false;
                event.currentTarget.querySelector("summary")?.focus();
              }
            }}>
              <summary aria-label={`Account menu for ${me}`}>
                <AccountAvatar id={avatarId} />
                <span className="profile-name">{me}</span>
                <ChevronDown size={16} />
              </summary>
              <div className="profile-panel">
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
                    {label}
                  </button>
                ))}
                <button onClick={logout}>Sign Out</button>
              </div>
            </details>
          </div>
        </div>
      </header>
      <main id="main" className="dashboard platform">
        {(s.error || authError) && (
          <div role="alert" className="feedback">
            {s.error || authError}
            <button onClick={s.refresh}>Refresh</button>
          </div>
        )}
        {!data ? (
          s.refreshFailed ? <p className="empty">Your care group could not be loaded. Use Refresh to try again.</p> :
          <div className="empty" aria-busy="true">
            Loading care group…
            <span aria-hidden="true" className="loading-card" />
            <span aria-hidden="true" className="loading-card" />
          </div>
        ) : (
          <>
            <div className="page-intro">
              <div>
                <h1>
                  {panel ||
                    (!group
                      ? "Your care groups"
                      : wizard
                        ? "Set up your care group"
                        : tab)}
                </h1>
                {group && (
                  <p>
                    {group.name} · {admin ? "Care Admin" : "Caregiver"}
                  </p>
                )}
              </div>
              <span className={s.ready ? "sync-pill" : "sync-pill disconnected"} role="status">
                {s.ready ? <Radio size={16} /> : <WifiOff size={16} />}{" "}
                {s.ready ? "Live sync" : s.busy ? "Saving" : s.offline ? "Offline" : s.refreshFailed ? "Sync paused" : "Connecting"}
              </span>
            </div>
            {panel && panel !== "Switch Care Group" ? (
              <section className="manage-card">
                <button className="secondary" onClick={() => setPanel("")}>
                  Back
                </button>
                {panel === "Notifications" &&
                  (data.notifications.length ? (
                    data.notifications.map((n) => (
                      <p key={n.id}>
                        {n.message} ·{" "}
                        {n.dose_id && n.patient_id && <button onClick={()=>{
                          setPatient(n.patient_id!);setTab("Today");setPanel("");setSelected(n.dose_id!);
                        }}>Open dose</button>}
                        {n.is_read ? (
                          "Read"
                        ) : (
                          <button
                            onClick={() => act("read", null, { notice: n.id })}
                            disabled={!s.ready}
                          >
                            Mark read
                          </button>
                        )}
                      </p>
                    ))
                  ) : (
                    <p>No notifications yet.</p>
                  ))}
                {panel === "My Account" && <AccountDetails user={user} />}
                {panel === "Privacy and Security" && (
                  <p>
                    Only authorized group members can see assigned patient
                    records. Sign out when using a shared device. Ask your Care
                    Admin to review access or add a correction to a record.
                  </p>
                )}
                {panel === "Notification Preferences" && !data.patients.length &&
                  <p>Reminder preferences appear here when you have patient access.</p>}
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
                      {p.name} reminders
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
                      Care group name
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
                    {g.name} · {g.role === "admin" ? "Care Admin" : "Caregiver"}
                  </button>
                ))}
                <section className="manage-card">
                  <h2>Create a care group</h2>
                  <p>Step 1 of 4</p>
                  <GroupForm act={act} choose={changeGroup} />
                </section>
                <section className="manage-card">
                  <h2>Join a care group</h2>
                  <JoinForm act={act} />
                  {data.requests
                    .filter((r) => r.user_id === user)
                    .map((r) => (
                      <p key={r.id}>Membership request · {r.state}</p>
                    ))}
                </section>
              </fieldset>
            ) : wizard ? (
              <fieldset disabled={!s.ready} className="manage-card wizard">
                <p>Step {group.setup_step} of 4</p>
                <progress max={4} value={group.setup_step} aria-label="Care group setup progress" />
                <h2>
                  {
                    [
                      "",
                      "",
                      "Who are you caring for?",
                      "Add Medications",
                      "Invite Caregivers (optional)",
                    ][group.setup_step]
                  }
                </h2>
                {group.setup_step === 2 && (
                  <>
                    <p>Create a profile for the person whose medications you’ll be managing.</p>
                    <PatientForm act={act} done={setPatient} onboarding />
                  </>
                )}
                {group.setup_step === 3 && patient && (
                  <>
                    {meds.filter(m => !m.stopped).map(m => <p key={m.id}>{m.name} &middot; {m.details.dosage}</p>)}
                    <MedicationForm key={edit} zone={group.timezone} patient={patient.id} act={act}
                      done={() => setEdit(String(Number(edit || 0) + 1))} />
                    {meds.some(m => !m.stopped) && <button className="secondary" disabled={!s.ready}
                      onClick={() => act("continue_medications")}>Continue to invitations</button>}
                  </>
                )}
                {group.setup_step === 4 && (
                  <>
                    <Invite act={act} data={data} group={group} />
                    <button className="secondary" disabled={!s.ready} onClick={() => act("skip")}>Skip for now</button>
                    {data.invitations.length > 0 && <button className="primary" disabled={!s.ready} onClick={() => act("finish")}>Open Today</button>}
                  </>
                )}
              </fieldset>
            ) : (
              <>
                <label className="patient-select">
                  Patient
                  <select
                    value={patient?.id ?? ""}
                    onChange={(e) => {
                      setPatient(e.target.value);
                      setEdit("");
                      setSelected("");
                    }}
                  >
                    {!patient && <option>No patients assigned</option>}
                    {data.patients.map((p) => (
                      <option value={p.id} key={p.id}>
                        {p.name}
                        {p.archived ? " (archived)" : ""}
                      </option>
                    ))}
                  </select>
                </label>
                {tab === "Today" && (
                  <>
                    <section className="patient-banner">
                      <div className="patient-copy">
                        <h2>
                          {patient?.details.preferred ||
                            patient?.name ||
                            "No assigned patient"}
                        </h2>
                        <p>
                          {done} of {today.length} doses recorded as given
                        </p>
                        <progress aria-label="Today's doses recorded as given" max={today.length || 1} value={done} />
                      </div>
                      <Image
                        className="patient-art"
                        src="/caregiver-garden.webp"
                        width={494}
                        height={245}
                        alt=""
                      />
                    </section>
                    <h2>Medication schedule</h2>
                    <p>
                      {new Date(data.now).toLocaleDateString(undefined, {
                        timeZone: group.timezone,
                        dateStyle: "full",
                      })}{" "}
                      · {group.timezone}
                    </p>
                    {today.length === 0 && (
                      <p className="empty">No doses scheduled today</p>
                    )}
                    {today.map((d) => {
                      const m = meds.find((m) => m.id === d.medication_id)!;
                      return (
                        <article className="schedule-row" key={d.id}>
                          <button
                            className="row-body"
                            onClick={() => setSelected(d.id)}
                          >
                            <Pill />
                            <strong>
                              {displayTime(d.scheduled_at, group.timezone)}
                            </strong>
                            <span>
                              {m.name}
                              <small>{m.details.dosage}</small>
                            </span>
                            <DoseStatus d={d} data={data} />
                          </button>
                          {!d.owner_id && !d.outcome && (
                            <button
                              className="primary row-action"
                              disabled={!s.ready}
                              onClick={() =>
                                act("claim", patient?.id, { id: d.id })
                              }
                            >
                              I’ll handle this
                            </button>
                          )}
                        </article>
                      );
                    })}
                    {doses.some(
                      (d) =>
                        !d.cancelled && localDay(d.scheduled_at, group.timezone) <
                          localDay(data.now, group.timezone) &&
                        (!d.outcome || d.outcome === "verify"),
                    ) && (
                      <details>
                        <summary>Earlier doses needing follow-up</summary>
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
                              onClick={() => setSelected(d.id)}
                            >
                              {meds.find((m) => m.id === d.medication_id)?.name}{" "}
                              · {localDay(d.scheduled_at, group.timezone)}
                            </button>
                          ))}
                      </details>
                    )}
                  </>
                )}
                {tab === "Medications" && (
                  <fieldset disabled={!s.ready} className="manage-card">
                    {admin && patient && !patient.archived && !edit && (
                      <button
                        className="primary"
                        onClick={() => setEdit("new")}
                      >
                        Add medication
                      </button>
                    )}
                    {admin && edit && patient && !patient.archived && (
                      <>
                      <MedicationForm
                        key={edit}
                        patient={patient.id}
                        med={meds.find((m) => m.id === edit)}
                        zone={group.timezone}
                        act={act}
                        done={() => setEdit("")}
                      />
                      <button type="button" onClick={() => setEdit("")}>Cancel medication changes</button>
                      </>
                    )}
                    {!meds.length && <p>No medication schedules.</p>}
                    {meds.map((m) => (
                      <article key={m.id}>
                        <h3>
                          {m.name} {m.details.strength}
                        </h3>
                        <p>
                          {m.details.dosage} · {m.details.form} ·{" "}
                          {m.stopped
                            ? "Discontinued"
                            : frequencyLabel(m.details)}
                        </p>
                        <p>
                          {m.details.times?.join(", ")} · {group.timezone}
                        </p>
                        <p>{m.details.instructions}</p>
                        {admin && !patient?.archived && !m.stopped && (
                          <>
                            <button onClick={() => setEdit(m.id)}>
                              Edit schedule
                            </button>
                            <button
                              onClick={() => {
                                if (
                                  confirm(
                                    "Discontinue this schedule? Earlier records are preserved.",
                                  )
                                )
                                  void act("stop", patient?.id, { id: m.id });
                              }}
                            >
                              Discontinue
                            </button>
                          </>
                        )}
                      </article>
                    ))}
                  </fieldset>
                )}
                {tab === "History" && (
                  <section className="manage-card">
                    <h2>Patient activity</h2>
                    {!data.events.some((e) =>
                      doses.some((d) => d.id === e.dose_id),
                    ) && <p>No recorded activity.</p>}
                    {data.events
                      .filter((e) => doses.some((d) => d.id === e.dose_id))
                      .map((e) => (
                        <button
                          className="history-entry"
                          key={e.id}
                          onClick={() => setSelected(e.dose_id)}
                        >
                          <strong>
                            {eventLabel[e.kind] ?? e.kind} ·{" "}
                            {
                              meds.find(
                                (m) =>
                                  m.id ===
                                  doses.find((d) => d.id === e.dose_id)
                                    ?.medication_id,
                              )?.name
                            }
                          </strong>
                          <span>
                            {
                              data.members.find((m) => m.user_id === e.actor_id)
                                ?.name
                            }{" "}
                            ·{" "}
                            {new Date(e.occurred_at).toLocaleString(undefined, {
                              timeZone: group.timezone,
                            })}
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
                  />
                )}
                {chosen && patient && (
                  <PlatformDose
                    d={chosen}
                    med={meds.find((m) => m.id === chosen.medication_id)!}
                    patient={patient}
                    group={group}
                    data={data}
                    user={user}
                    act={act}
                    ready={s.ready}
                    close={() => setSelected("")}
                  />
                )}
              </>
            )}
          </>
        )}
      </main>
      {group && !wizard && nav(true)}
    </>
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
}: {
  user: string;
  data: Data;
  group: Group;
  patient?: Patient;
  act: Act;
  select: (id: string) => void;
  ready: boolean;
}) {
  const [editing, setEditing] = useState("");
  const [editingRelationship, setEditingRelationship] = useState(false);
  const relationship = data.assignments.find(a => a.patient_id === patient?.id && a.user_id === user)?.relationship;
  const admin = group.role === "admin";
  return (
    <fieldset disabled={!ready} className="manage-grid">
      <section className="manage-card">
        <h2>Patient profile</h2>
        {patient && (
          <>
            <h3>{patient.name}</h3>
            {patient.details.picture && (
              <Image
                unoptimized
                width={80}
                height={80}
                alt="Patient profile"
                src={patient.details.picture}
              />
            )}
            {([["preferred", "Preferred name"], ["dob", "Date of birth"], ["notes", "Care notes"]] as const).map(([key, label]) =>
              patient.details[key] && <p key={key}><strong>{label}</strong> · {patient.details[key]}</p>
            )}
            {relationship && <p><strong>Your relationship</strong> · {relationship}</p>}
            {editingRelationship ? (
              <Form label="Save relationship" submit={async f => {
                if (await act("patient_relationship", patient.id, {relationship: f.get("relationship")})) setEditingRelationship(false);
              }}>
                <RelationshipSelect value={relationship} />
              </Form>
            ) : <button onClick={() => setEditingRelationship(true)}>Edit your relationship</button>}
          </>
        )}
        {admin && (
          <>
            {!editing && <button onClick={() => setEditing("new")}>Add patient</button>}
            {patient && (
              <>
                {!editing && <button onClick={() => setEditing("edit")}>Edit profile</button>}
                {!patient.archived && (
                  <button
                    onClick={() => {
                      if (
                        confirm(
                          "Archive this patient and stop future scheduling?",
                        )
                      )
                        void act("archive", patient.id);
                    }}
                  >
                    Archive patient
                  </button>
                )}
              </>
            )}
            {editing && (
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
              <button type="button" onClick={() => setEditing("")}>Cancel patient changes</button>
              </>
            )}
          </>
        )}
      </section>
      <section className="manage-card">
        <h2>Caregivers</h2>
        {data.members
          .filter((m) => m.active)
          .map((m) => (
            <article key={m.user_id}>
              <h3>{m.name}</h3>
              <p>{m.role === "admin" ? "Care Admin" : "Caregiver"}</p>
              {admin && m.role === "caregiver" && (
                <>
                  {patient && (
                    <button
                      onClick={() => {
                        const assigned = data.assignments.some(
                          (a) =>
                            a.patient_id === patient.id &&
                            a.user_id === m.user_id,
                        );
                        if (
                          !assigned ||
                          confirm("Remove access to this patient?")
                        )
                          void act(
                            assigned ? "unassign" : "assign",
                            patient.id,
                            { target: m.user_id },
                          );
                      }}
                    >
                      {data.assignments.some(
                        (a) =>
                          a.patient_id === patient.id &&
                          a.user_id === m.user_id,
                      )
                        ? "Remove patient access"
                        : "Assign to selected patient"}
                    </button>
                  )}
                  {["transfer", "remove"].map((op) => (
                    <button
                      key={op}
                      onClick={() => {
                        if (
                          confirm(
                            op === "transfer"
                              ? "Transfer administrative ownership to " +
                                  m.name +
                                  "?"
                              : "Remove " + m.name + " from this group?",
                          )
                        )
                          void act(op, null, { target: m.user_id });
                      }}
                    >
                      {op === "transfer"
                        ? "Transfer ownership"
                        : "Remove from group"}
                    </button>
                  ))}
                </>
              )}
            </article>
          ))}
      </section>
      {admin && (
        <>
          <section className="manage-card">
            <h2>Invitations</h2>
            <Invite act={act} group={group} data={data} />
          </section>
          <section className="manage-card">
            <h2>Membership requests</h2>
            {!data.requests.some(
              (r) => r.household_id === group.id && r.state === "pending",
            ) && <p>No pending requests.</p>}
            {data.requests
              .filter(
                (r) => r.household_id === group.id && r.state === "pending",
              )
              .map((r) => (
                <article key={r.id}>
                  <strong>{r.name}</strong>
                  {["approve", "decline"].map((op) => (
                    <button
                      key={op}
                      onClick={() => {
                        if (confirm(op + " this membership request?"))
                          void act(op, null, { id: r.id });
                      }}
                    >
                      {op === "approve" ? "Approve" : "Decline"}
                    </button>
                  ))}
                </article>
              ))}
          </section>
        </>
      )}
    </fieldset>
  );
}
