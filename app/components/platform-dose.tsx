"use client";
import { useLanguage } from "./language";

import { useEffect, useRef, useState } from "react";
import {
  Clock3,
  UserRound,
  CircleCheck,
  CircleAlert,
  ArrowRightLeft,
  CalendarDays,
  X,
} from "lucide-react";
import {
  type Act,
  type Data,
  type DoseRow,
  type Group,
  type Medication,
  type Patient,
  displayTime,
} from "../lib/platform";
import { Form } from "./care-forms";
export const eventLabel: Record<string, string> = {
  claim: "Claimed",
  confirm: "Recorded as given",
  verify: "Needs verification",
  not_given: "Not given",
  request: "Handoff requested",
  accept: "Handoff accepted",
  reject: "Handoff declined",
  reconfirmed: "Recorded after verification",
  correction: "Correction added",
  reassigned: "Responsibility reassigned",
  schedule_cancelled: "Future dose cancelled",
};
export function DoseStatus({ d, data }: { d: DoseRow; data: Data }) {
  const { t } = useLanguage();
  const owner = data.members.find((m) => m.user_id === d.owner_id)?.name;
  const past = Date.parse(d.scheduled_at) < Date.parse(data.now);
  const [Icon, label] =
    d.cancelled ? [CalendarDays,"Cancelled by schedule change"] :
    d.outcome === "given"
      ? [CircleCheck, "Recorded as given"]
      : d.outcome === "not_given"
        ? [CircleAlert, "Not given"]
        : d.outcome === "verify"
          ? [CircleAlert, "Needs verification"]
          : d.handoff_to
            ? [ArrowRightLeft, "Handoff pending"]
            : d.owner_id
              ? [UserRound, "Claimed"]
              : past
                ? [Clock3, "Unclaimed"]
                : [CalendarDays, "Upcoming · Unclaimed"];
  return (
    <span className="dose-status">
      <Icon size={18} />
      <span>
        {t(label)}
        {owner && " · " + owner}
        {!d.cancelled && past && !["given", "not_given"].includes(d.outcome ?? "") && (
          <small>{t("Overdue – Unconfirmed")}</small>
        )}
      </span>
    </span>
  );
}
export function PlatformDose({
  d,
  med,
  patient,
  data,
  group,
  user,
  act,
  ready,
  close,
}: {
  d: DoseRow;
  med: Medication;
  patient: Patient;
  data: Data;
  group: Group;
  user: string;
  act: Act;
  ready: boolean;
  close: () => void;
}) {
  const { t, locale } = useLanguage();
  const ref = useRef<HTMLDialogElement>(null);
  const [mode, setMode] = useState("");
  useEffect(() => {
    const el = ref.current;
    el?.showModal();
    return () => el?.close();
  }, []);
  const mine = d.owner_id === user,
    open = !d.cancelled && (!d.outcome || d.outcome === "verify"),
    due = Date.parse(d.scheduled_at) <= Date.parse(data.now);
  const allowed = data.members.filter(
    (m) =>
      m.active &&
      m.user_id !== user &&
      (m.role === "admin" ||
        data.assignments.some(
          (a) => a.patient_id === patient.id && a.user_id === m.user_id,
        )),
  );
  const [error, setError] = useState("");
  async function submit(op: string, x: Record<string, unknown> = {}) {
    const r = await act(op, patient.id, { id: d.id, ...x });
    if (r) {
      setMode("");
      setError("");
    } else
      setError(
        "Action unavailable. Check the refreshed status and connection.",
      );
  }
  return (
    <dialog
      ref={ref}
      className="dose-dialog"
      aria-labelledby="dose-heading"
      onCancel={close}
    >
      <div className="dialog-body">
        <div className="dialog-heading">
          <h2 id="dose-heading">
            {mode === "given" ? t("Review administration") : t("Dose details")}
          </h2>
          <button aria-label={t("Close")} className="square" onClick={close}>
            <X />
          </button>
        </div>
        <p>
          {patient.name} · {med.name} {med.details.strength}
        </p>
        <p>
          {med.details.dosage} ·{" "}
          {new Date(d.scheduled_at).toLocaleDateString(locale, {
            timeZone: group.timezone,
          })}{" "}
          {displayTime(d.scheduled_at, group.timezone, locale)} ({group.timezone})
        </p>
        <p>{med.details.instructions}</p>
        <DoseStatus d={d} data={data} />
        {d.administered_at && (
          <p>
            {t("Administered")}{" "}
            {new Date(d.administered_at).toLocaleString(locale, {
              timeZone: group.timezone,
            })}{" "}
            · {group.timezone}
          </p>
        )}
        {d.recorded_at && (
          <p>{t("Submitted")} {displayTime(d.recorded_at, group.timezone, locale)}</p>
        )}
        {d.notes && <p>{d.notes}</p>}
        <fieldset disabled={!ready} className="action-stack">
          {!d.owner_id && open && (
            <button className="primary" onClick={() => submit("claim")}>
              {t("I’ll handle this")}
            </button>
          )}
          {d.handoff_to === user && (
            <>
              <button className="primary" onClick={() => submit("accept")}>
                {t("Accept handoff")}
              </button>
              <button onClick={() => submit("reject")}>{t("Decline handoff")}</button>
            </>
          )}
          {mine && open && !mode && (
            <>
              {[
                ["given", "Record as given"],
                ["not_given", "Record not given"],
                ["verify", "Needs verification"],
              ].map(([op, label]) => (
                <button disabled={!due} key={op} onClick={() => setMode(op)}>
                  {t(label)}
                </button>
              ))}
              {!d.outcome && !d.handoff_to && allowed.length > 0 && (
                <button onClick={() => setMode("request")}>
                  {t("Request handoff")}
                </button>
              )}
            </>
          )}
          {mine && open && mode && mode !== "correct" && (
            <Form
              label={
                mode === "request"
                  ? "Send handoff request"
                  : "Confirm " + (eventLabel[mode] ?? "as given")
              }
              submit={async (f) => {
                const x: Record<string, unknown> = Object.fromEntries(f);
                if (mode === "given")
                  x.actual = new Date(String(f.get("actual"))).toISOString();
                await submit(mode, x);
              }}
            >
              {mode === "request" ? (
                <>
                  <label>
                    {t("Receiving caregiver")}
                    <select name="target" required>
                      {allowed.map((m) => (
                        <option key={m.user_id} value={m.user_id}>
                          {m.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="check">
                    <input
                      type="checkbox"
                      value="yes"
                      name="not_administered"
                      required
                    />
                    {t("I confirm this dose has not been administered.")}
                  </label>
                </>
              ) : (
                <>
                  {mode === "given" && (
                    <label>
                      {t("Actual administration time (your device time)")}
                      <input
                        type="datetime-local"
                        required
                        name="actual"
                        defaultValue={new Date(
                          Date.parse(data.now) -
                            new Date(data.now).getTimezoneOffset() * 60000,
                        )
                          .toISOString()
                          .slice(0, 16)}
                      />
                    </label>
                  )}
                  <label>
                    {t("Notes (optional)")}
                    <textarea name="notes" />
                  </label>
                </>
              )}
            </Form>
          )}
          {group.role === "admin" && d.outcome && !mode && (
            <button onClick={() => setMode("correct")}>
              {t("Add record correction")}
            </button>
          )}
          {group.role === "admin" && mode === "correct" && (
            <Form
              label="Save correction"
              submit={async (f) =>
                submit("correct", {
                  ...Object.fromEntries(f),
                  actual: f.get("actual")
                    ? new Date(String(f.get("actual"))).toISOString()
                    : null,
                })
              }
            >
              <label>
                {t("Corrected outcome")}
                <select
                  name="corrected_outcome"
                  defaultValue={d.outcome ?? "verify"}
                >
                  <option value="given">{t("Recorded as given")}</option>
                  <option value="not_given">{t("Not given")}</option>
                  <option value="verify">{t("Needs verification")}</option>
                </select>
              </label>
              <label>
                {t("Actual administration time if given (device time)")}
                <input type="datetime-local" name="actual" />
              </label>
              <label>
                {t("Reason for correction")}
                <textarea name="notes" required />
              </label>
            </Form>
          )}
          {mode && <button onClick={() => setMode("")}>{t("Cancel")}</button>}
        </fieldset>
        {error && <p role="alert">{t(error)}</p>}
        <h3>{t("Activity timeline")}</h3>
        {data.events
          .filter((e) => e.dose_id === d.id)
          .map((e) => (
            <p key={e.id}>
              {t(eventLabel[e.kind] ?? e.kind)} ·{" "}
              {data.members.find((m) => m.user_id === e.actor_id)?.name} ·{" "}
              {displayTime(e.occurred_at, group.timezone, locale)} {e.details.notes}
            </p>
          ))}
      </div>
    </dialog>
  );
}
