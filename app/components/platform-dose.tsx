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
  Activity,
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
type PredictionFeatures = {
  scheduled_hour: number;
  day_of_week: number;
  is_claimed: boolean;
  caregiver_completion_rate: number;
  caregiver_unconfirmed_count: number;
  caregiver_avg_delay: number;
};

function eventKnownAt(event: Data["events"][number]) {
  return Math.max(
    Date.parse(event.occurred_at),
    Date.parse(event.created_at ?? event.occurred_at),
  );
}

function predictionFeatures(
  dose: DoseRow,
  data: Data,
): PredictionFeatures | null {
  const scheduledAt = Date.parse(dose.scheduled_at);
  const now = Date.parse(data.now);
  if (
    dose.cancelled ||
    (dose.outcome && dose.outcome !== "verify") ||
    now < scheduledAt ||
    now > scheduledAt + 30 * 60_000
  )
    return null;

  const claim = data.events.find(
    (event) =>
      event.dose_id === dose.id &&
      event.kind === "claim" &&
      eventKnownAt(event) <= scheduledAt,
  );
  if (!claim) return null;

  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Manila",
    hour: "2-digit",
    hourCycle: "h23",
    weekday: "short",
  }).formatToParts(new Date(scheduledAt));
  const scheduledHour = Number(
    parts.find((part) => part.type === "hour")?.value,
  );
  const weekday = parts.find((part) => part.type === "weekday")?.value;
  const dayOfWeek = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(
    weekday ?? "",
  );
  if (!Number.isInteger(scheduledHour) || dayOfWeek < 0) return null;

  const history = data.doses.flatMap((pastDose) => {
    if (
      pastDose.id === dose.id ||
      pastDose.cancelled ||
      !pastDose.created_at ||
      Date.parse(pastDose.created_at) > Date.parse(pastDose.scheduled_at) ||
      Date.parse(pastDose.scheduled_at) + 30 * 60_000 >= scheduledAt
    )
      return [];

    const pastClaim = data.events.find(
      (event) =>
        event.dose_id === pastDose.id &&
        event.kind === "claim" &&
        event.actor_id === claim.actor_id &&
        eventKnownAt(event) <= Date.parse(pastDose.scheduled_at) + 30 * 60_000,
    );
    if (!pastClaim) return [];

    const confirmation = data.events.find(
      (event) => event.dose_id === pastDose.id && event.kind === "confirm",
    );
    return [{ pastDose, confirmation }];
  });

  let onTimeConfirmations = 0;
  let unconfirmedCount = 0;
  const delays: number[] = [];
  for (const { pastDose, confirmation } of history) {
    const deadline = Date.parse(pastDose.scheduled_at) + 30 * 60_000;
    const knownBeforePrediction =
      confirmation && eventKnownAt(confirmation) < scheduledAt;
    const confirmedOnTime =
      knownBeforePrediction && Date.parse(confirmation.occurred_at) <= deadline;
    if (confirmedOnTime) onTimeConfirmations++;
    if (
      !knownBeforePrediction ||
      Date.parse(confirmation.occurred_at) > deadline
    )
      unconfirmedCount++;
    if (knownBeforePrediction) {
      delays.push(
        Math.max(
          0,
          (Date.parse(confirmation.occurred_at) -
            Date.parse(pastDose.scheduled_at)) /
            60_000,
        ),
      );
    }
  }

  return {
    scheduled_hour: scheduledHour,
    day_of_week: dayOfWeek,
    is_claimed: true,
    caregiver_completion_rate: history.length
      ? onTimeConfirmations / history.length
      : 0,
    caregiver_unconfirmed_count: unconfirmedCount,
    caregiver_avg_delay: delays.length
      ? delays.reduce((total, delay) => total + delay, 0) / delays.length
      : 0,
  };
}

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
  const [Icon, label] = d.cancelled
    ? [CalendarDays, "Cancelled by schedule change"]
    : d.outcome === "given"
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
        {!d.cancelled &&
          past &&
          !["given", "not_given"].includes(d.outcome ?? "") && (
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
  const [prediction, setPrediction] = useState<{
    prediction: 0 | 1;
    unconfirmed_probability: number;
  } | null>(null);
  const [predicting, setPredicting] = useState(false);
  const [predictionError, setPredictionError] = useState("");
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
  const features = predictionFeatures(d, data);
  async function estimateRisk() {
    if (!features || predicting) return;
    setPredicting(true);
    setPredictionError("");
    setPrediction(null);
    try {
      const response = await fetch("/api/ml/predict", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(features),
      });
      const result = await response.json();
      if (!response.ok) throw new Error("Prediction service is unavailable.");
      setPrediction(result);
    } catch {
      setPredictionError(
        "Estimate unavailable. Check service configuration and try again.",
      );
    } finally {
      setPredicting(false);
    }
  }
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
          {displayTime(d.scheduled_at, group.timezone, locale)} (
          {group.timezone})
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
          <p>
            {t("Submitted")}{" "}
            {displayTime(d.recorded_at, group.timezone, locale)}
          </p>
        )}
        {d.notes && <p>{d.notes}</p>}
        {features && (
          <section className="prediction-box" aria-live="polite">
            <button
              className="secondary"
              disabled={!ready || predicting}
              onClick={estimateRisk}
            >
              <Activity size={18} />
              {t(
                predicting
                  ? "Estimating..."
                  : "Estimate unconfirmed-report risk",
              )}
            </button>
            <p>
              {t(
                "Experimental estimate for the caregiver's report; verify dose status directly.",
              )}
            </p>
            {prediction && (
              <strong>
                {t(
                  prediction.prediction === 1
                    ? "Potentially unconfirmed report"
                    : "Not flagged",
                )}
                {" · "}
                {Math.round(prediction.unconfirmed_probability * 100)}%
              </strong>
            )}
            {predictionError && <p role="alert">{t(predictionError)}</p>}
          </section>
        )}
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
              <button onClick={() => submit("reject")}>
                {t("Decline handoff")}
              </button>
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
              {displayTime(e.occurred_at, group.timezone, locale)}{" "}
              {e.details.notes}
            </p>
          ))}
      </div>
    </dialog>
  );
}
