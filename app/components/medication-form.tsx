"use client";
import { useLanguage } from "./language";


import { useEffect, useRef, useState } from "react";
import { LoaderCircle, Plus, Search, X } from "lucide-react";
import type { GamotProduct } from "../lib/gamot-catalog";
import { type Act, type Medication, localDay } from "../lib/platform";
import { Form } from "./care-forms";

const weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
type Lookup = { term: string; results: GamotProduct[]; reviewRequired?: number; error?: string };
type Frequency = "daily" | "weekdays" | "interval";

async function lookup<T>(
  params: Record<string, string>,
  signal: AbortSignal,
): Promise<T> {
  const response = await fetch(
    "/api/medications/lookup?" + new URLSearchParams(params),
    { signal },
  );
  const data = await response.json();
  if (!response.ok)
    throw new Error(data.error || "Medication lookup is unavailable.");
  return data;
}

export function frequencyLabel(details: Medication["details"], t: ReturnType<typeof useLanguage>["t"]) {
  if (details.frequency === "weekdays")
    return (details.weekdays ?? []).map((day) => t(weekdays[day])).join(", ");
  const interval = Number(details.interval || 1);
  return interval === 1 ? t("Every day") : t("Every {n} days", { n: interval });
}

export function MedicationForm({
  patient,
  med,
  act,
  done,
  zone,
}: {
  patient: string;
  med?: Medication;
  act: Act;
  done: () => void;
  zone: string;
}) {
  const { t } = useLanguage();
  const [manual, setManual] = useState(!!med && !med.details.gamot_catalog_id);
  const [query, setQuery] = useState("");
  const [searchResult, setSearchResult] = useState<Lookup>();
  const [retry, setRetry] = useState(0);
  const [drug, setDrug] = useState({
    catalogId: med?.details.gamot_catalog_id ?? "",
    name: med?.name ?? "",
    strength: med?.details.strength ?? "",
    form: med?.details.form ?? "",
  });
  const [verified, setVerified] = useState(false);
  const [frequency, setFrequency] = useState<Frequency>(
    med?.details.frequency ??
      (Number(med?.details.interval || 1) > 1 ? "interval" : "daily"),
  );
  const [times, setTimes] = useState(() =>
    (med?.details.times?.length ? med.details.times : [""]).map(
      (value, id) => ({ id, value }),
    ),
  );
  const timeId = useRef(times.length);
  const [start, setStart] = useState(
    () => med?.details.start || localDay(new Date().toISOString(), zone),
  );
  const [ongoing, setOngoing] = useState(!med?.details.end);
  const [end, setEnd] = useState(med?.details.end ?? "");
  const term = query.trim();
  const searching =
    !manual && !drug.catalogId && term.length >= 3 && searchResult?.term !== term;

  useEffect(() => {
    if (manual || drug.catalogId || term.length < 3) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const { results, reviewRequired } = await lookup<{ results: GamotProduct[]; reviewRequired: number }>(
          { q: term },
          controller.signal,
        );
        if (!controller.signal.aborted) setSearchResult({ term, results, reviewRequired });
      } catch (error) {
        if (!controller.signal.aborted)
          setSearchResult({
            term,
            results: [],
            error:
              error instanceof Error ? error.message : "Lookup unavailable.",
          });
      }
    }, 350);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [term, manual, drug.catalogId, retry]);
  function resetLookup(useManual: boolean) {
    setManual(useManual);
    setDrug({
      catalogId: "",
      name: useManual ? drug.name || query.trim() : "",
      strength: useManual ? drug.strength : "",
      form: useManual ? drug.form : "",
    });
    setVerified(false);
  }

  return (
    <Form
      label="Save medication schedule"
      disabled={!manual && (!drug.catalogId || !verified)}
      submit={async (form) => {
        const schedule = times.map((t) => t.value);
        if (new Set(schedule).size !== schedule.length)
          throw new Error("Choose a different time for each administration.");
        const selectedDays = form.getAll("weekday").map(Number);
        if (frequency === "weekdays" && !selectedDays.length)
          throw new Error("Choose at least one weekday.");
        const fields = {
          id: med?.id,
          name: drug.name,
          strength: drug.strength,
          form: drug.form,
          dosage: form.get("dosage"),
          frequency,
          interval: frequency === "interval" ? Number(form.get("interval")) : 1,
          weekdays: frequency === "weekdays" ? selectedDays : [],
          times: schedule.sort(),
          start,
          end: ongoing ? "" : end,
          instructions: form.get("instructions"),
          remind: form.get("remind") ?? "no",
          ...(drug.catalogId
            ? { gamot_catalog_id: drug.catalogId, gamot_verified: verified ? "yes" : "no" }
            : med?.details.rxcui && drug.name === med.name &&
                drug.strength === med.details.strength && drug.form === med.details.form
              ? { rxcui: med.details.rxcui, rx_verified: "yes" }
              : {}),
        };
        if (await act("medication", patient, fields)) done();
      }}
    >
      <p>{t("Follow the patient’s existing prescription.")}</p>
      {!manual && !drug.catalogId && (
        <div className="drug-search">
          <label htmlFor="medication-search">{t("Search medication")}</label>
          <div className="search-field">
            <Search size={19} aria-hidden="true" />
            <input
              id="medication-search"
              type="search"
              placeholder={t("Generic name, e.g., Amlodipine")}
              maxLength={80}
              value={query}
              autoComplete="off"
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <p className="muted">
            {t("Search the PhilHealth GAMOT catalog by generic name.")}
          </p>
          {searching && (
            <p role="status">
              <LoaderCircle size={16} aria-hidden="true" />{" "}
              {t("Searching PhilHealth GAMOT")}
            </p>
          )}
          {searchResult?.term === term && term.length >= 3 && (
            <>
              {searchResult.error ? (
                <p role="status">
                  {t(searchResult.error)}{" "}
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => {
                      setSearchResult(undefined);
                      setRetry((n) => n + 1);
                    }}
                  >
                    {t("Try again")}
                  </button>
                </p>
              ) : searchResult.results.length ? (
                <ul
                  aria-label={t("Medication search results")}
                  className="drug-results"
                >
                  {searchResult.results.map((item) => (
                    <li key={item.catalogId}>
                      <button
                        type="button"
                        onClick={() => {
                          setDrug(item);
                          setVerified(false);
                        }}
                      >
                        {item.label}
                      </button>
                    </li>
                  ))}
                </ul>
              ) : !searchResult.reviewRequired ? (
                <p role="status">
                  {t("No products found. Try another name or enter the medication manually.")}
                </p>
              ) : null}
              {!!searchResult.reviewRequired && (
                <p role="status">{t("Some matching entries need source review. Enter those products manually using the prescription and product label.")}</p>
              )}
            </>
          )}
          <button
            type="button"
            className="secondary"
            onClick={() => resetLookup(true)}
          >
            {t("Enter medication manually")}
          </button>
        </div>
      )}
      {(manual || drug.catalogId) && (
        <fieldset className="med-options">
          <legend>{t("Medication details")}</legend>
          {(["name", "strength", "form"] as const).map((key) => (
            <label key={key}>
              {
                t({
                  name: "Medication name",
                  strength: "Medication strength",
                  form: "Pharmaceutical form",
                }[key])
              }
              <input
                value={drug[key]}
                placeholder={
                  { name: undefined, strength: t("e.g., 500 mg"), form: t("e.g., Tablet") }[key]
                }
                required
                maxLength={250}
                onChange={(e) => {
                  setDrug({ ...drug, [key]: e.target.value });
                  setVerified(false);
                }}
              />
            </label>
          ))}
          {drug.catalogId && (
            <label className="check">
              <input
                type="checkbox"
                checked={verified}
                required
                onChange={(e) => setVerified(e.target.checked)}
              />
              {t("I verified the name, strength and form against the prescription.")}
            </label>
          )}
          <button
            type="button"
            className="secondary"
            onClick={() => resetLookup(false)}
          >
            {manual ? t("Search PhilHealth GAMOT instead") : t("Choose a different product")}
          </button>
          {!manual && (
            <button
              type="button"
              className="secondary"
              onClick={() => resetLookup(true)}
            >
              {t("Enter medication manually")}
            </button>
          )}
        </fieldset>
      )}
      <label>
        {t("Prescribed dose per administration")}
        <input
          name="dosage"
          placeholder={t("e.g., 1 tablet (as prescribed)")}
          required
          defaultValue={med?.details.dosage}
          maxLength={250}
        />
      </label>
      <fieldset className="med-options">
        <legend>{t("Frequency")}</legend>
        {(
          [
            ["daily", "Every day"],
            ["weekdays", "Specific days of the week"],
            ["interval", "Custom interval"],
          ] as const
        ).map(([value, label]) => (
          <label className="check" key={value}>
            <input
              type="radio"
              name="frequency"
              value={value}
              checked={frequency === value}
              onChange={() => setFrequency(value)}
            />
            {t(label)}
          </label>
        ))}
        {frequency === "weekdays" && (
          <div className="weekdays">
            {weekdays.map((day, i) => (
              <label className="check" key={day}>
                <input
                  type="checkbox"
                  name="weekday"
                  value={i}
                  defaultChecked={med?.details.weekdays?.includes(i)}
                />
                {t(day)}
              </label>
            ))}
          </div>
        )}
        {frequency === "interval" && (
          <label>
            {t("Repeat every (days)")}
            <input
              name="interval"
              type="number"
              min="1"
              max="365"
              required
              defaultValue={med?.details.interval || 1}
            />
          </label>
        )}
      </fieldset>
      <fieldset className="med-options">
        <legend>{t("Scheduled times")}</legend>
        {times.map(({ id, value }, i) => (
          <div className="time-row" key={id}>
            <label>
              <span className="sr-only">{t("Administration time")} {i + 1}</span>
              <input
                type="time"
                required
                value={value}
                onChange={(e) => {
                  setTimes(
                    times.map((t) =>
                      t.id === id ? { ...t, value: e.target.value } : t,
                    ),
                  );
                }}
              />
            </label>
            {times.length > 1 && (
              <button
                type="button"
                className="square"
                aria-label={t("Remove time") + " " + (i + 1)}
                onClick={() => setTimes(times.filter((t) => t.id !== id))}
              >
                <X size={18} />
              </button>
            )}
          </div>
        ))}
        <button
          type="button"
          className="secondary"
          disabled={times.length >= 24}
          onClick={() =>
            setTimes([...times, { id: timeId.current++, value: "" }])
          }
        >
          <Plus size={18} /> {t("Add Time")}
        </button>
      </fieldset>
      <label>
        {t("Start date")}
        <input
          type="date"
          required
          value={start}
          onChange={(e) => setStart(e.target.value)}
        />
      </label>
      <label className="check">
        <input
          type="checkbox"
          checked={ongoing}
          onChange={(e) => setOngoing(e.target.checked)}
        />
        {t("Ongoing Medication")}
      </label>
      {!ongoing && (
        <label>
          {t("End date")}
          <input
            type="date"
            min={start}
            required
            value={end}
            onChange={(e) => setEnd(e.target.value)}
          />
        </label>
      )}
      <details className="med-extra">
        <summary>{t("Additional Options")}</summary>
        <label>
          {t("Special instructions")}
          <textarea
            name="instructions"
            defaultValue={med?.details.instructions}
            maxLength={1500}
          />
        </label>
        <label className="check">
          <input
            type="checkbox"
            name="remind"
            value="yes"
            defaultChecked={med ? med.details.remind === "yes" : true}
          />
          {t("Upcoming and overdue reminders")}
        </label>
      </details>
    </Form>
  );
}
