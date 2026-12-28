"use client";
import { useLanguage } from "./language";
import { ConfirmButton } from "./confirm-button";
import { AvatarPicker, avatarSource } from "./account-avatar";
import { PatientPortrait } from "./patient-portrait";
import { LoadingCapsule } from "./loading-capsule";

import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { QRCodeSVG } from "qrcode.react";
import {
  type Act,
  type Data,
  type Group,
  type Patient,
} from "../lib/platform";
export function Form({
  children,
  submit,
  label,
  disabled = false,
  back,
}: {
  children: ReactNode;
  submit: (f: FormData) => Promise<unknown>;
  label: string;
  disabled?: boolean;
  back?: { label: string; action: () => void };
}) {
  const { t } = useLanguage();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    setError("");
    try {
      await submit(f);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to save");
    } finally {
      setBusy(false);
    }
  }
  const submitButton = <button className="primary" disabled={busy || disabled}>
    {busy && <LoadingCapsule />}
    {t(busy ? "Saving…" : label)}
  </button>;
  return (
    <form className="care-form" onSubmit={save}>
      {children}
      {error && <p role="alert">{t(error)}</p>}
      {back ? (
        <div className="outlined-actions">
          <button type="button" className="secondary" disabled={busy} onClick={() => {
            setError("");
            back.action();
          }}>{t(back.label)}</button>
          {submitButton}
        </div>
      ) : submitButton}
    </form>
  );
}
function Field({
  name,
  label,
  initial = "",
  required = false,
  type = "text",
}: {
  name: string;
  label: string;
  initial?: string;
  required?: boolean;
  type?: string;
}) {
  const { t } = useLanguage();
  return (
    <label>
      {t(label)}
      <input
        name={name}
        type={type}
        defaultValue={initial}
        required={required}
        maxLength={1500}
      />
    </label>
  );
}
const defaultZone = "Asia/Manila";
const fallbackZones = [
  "Africa/Johannesburg", "America/Chicago", "America/Los_Angeles", "America/New_York",
  "America/Sao_Paulo", "America/Toronto", "Asia/Bangkok", "Asia/Dubai", "Asia/Hong_Kong",
  "Asia/Kolkata", "Asia/Seoul", "Asia/Singapore", "Asia/Tokyo", "Australia/Perth",
  "Australia/Sydney", "Europe/Berlin", "Europe/London", "Europe/Paris", "Pacific/Auckland",
];
const otherTimeZones = [...new Set(Intl.supportedValuesOf?.("timeZone") ?? fallbackZones)]
  .filter((zone) => zone !== defaultZone && zone !== "UTC")
  .sort();

export function GroupForm({
  act,
  choose,
}: {
  act: Act;
  choose: (id: string) => void;
}) {
  const { t } = useLanguage();
  return (
    <Form
      label="Create care group"
      submit={async (f) => {
        const r = await act("create", null, Object.fromEntries(f));
        if (r?.id) choose(r.id);
      }}
    >
      <Field name="name" label="Care group name" required />
      <label>
        {t("Time zone")}
        <select name="timezone" defaultValue={defaultZone} required>
          <option value={defaultZone}>Asia/Manila</option>
          <option value="UTC">UTC</option>
          {otherTimeZones.map((zone) => (
            <option value={zone} key={zone}>{zone.replaceAll("_", " ")}</option>
          ))}
        </select>
      </label>
    </Form>
  );
}
export function JoinForm({ act }: { act: Act }) {
  const { t } = useLanguage();
  const inviteParam = new URLSearchParams(location.search).get("invite") ?? "";
  const [useScan, setUseScan] = useState(true);
  const scanned = useScan && /^[a-f0-9]{32}$/i.test(inviteParam);
  return (
    <Form
      label="Request membership"
      submit={async (f) => {
        const code = scanned ? inviteParam : String(f.get("code")).trim();
        if (await act("join", null, { code })) {
          history.replaceState(null, "", location.pathname);
        }
      }}
    >
      {scanned ? (
        <>
          <p>{t("Invitation ready. Send your request for the Care Admin to approve.")}</p>
          <button className="secondary" type="button" onClick={() => setUseScan(false)}>{t("Enter a code instead")}</button>
        </>
      ) : (
        <>
          <label>
            {t("4-digit invitation code")}
            <input name="code" type="text" inputMode="numeric" pattern="[0-9]{4}"
              maxLength={4} minLength={4} autoComplete="off" required
              defaultValue={/^[0-9]{4}$/.test(inviteParam) ? inviteParam : ""} />
          </label>
          <p>{t("Or scan the invitation QR code with your phone camera.")}</p>
        </>
      )}
    </Form>
  );
}
export function RelationshipSelect({ value }: { value?: string | null }) {
  const { t } = useLanguage();
  return (
    <label>
      {t("Relationship to Patient (optional)")}
      <select name="relationship" defaultValue={value ?? ""}>
        <option value="">{t("Select a relationship")}</option>
        {["Parent", "Grandparent", "Spouse", "Child", "Sibling", "Relative", "Friend", "Other"].map(option => (
          <option key={option} value={option}>{t(option)}</option>
        ))}
      </select>
    </label>
  );
}

export function PatientForm({
  patient,
  act,
  done,
  onboarding = false,
  relationship,
}: {
  patient?: Patient;
  act: Act;
  done: (id: string) => void;
  onboarding?: boolean;
  relationship?: string | null;
}) {
  const { t } = useLanguage();
  const [avatar, setAvatar] = useState("");
  const photoInput = useRef<HTMLInputElement>(null);
  return (
    <Form
      label={onboarding ? "Continue to Medications" : "Save patient"}
      submit={async (f) => {
        const details: Record<string, unknown> = Object.fromEntries(f);
        let image: Blob | null = f.get("photo") as File | null;
        delete details.photo;
        delete details.avatar;
        details.picture = patient?.details.picture ?? "";
        const source = avatarSource(avatar);
        if (source) {
          try {
            const response = await fetch(source, { signal: AbortSignal.timeout(8000) });
            if (!response.ok) throw new Error();
            image = await response.blob();
          } catch {
            throw new Error("Could not load the avatar. Try again or choose another.");
          }
          if (!image.size || image.type !== "image/webp")
            throw new Error("Could not load the avatar. Try again or choose another.");
        }
        if (image?.size) {
          if (
            image.size > 150000 ||
            !["image/png", "image/jpeg", "image/webp"].includes(image.type)
          )
            throw Error("Choose a JPG, PNG or WebP image under 150 KB.");
          details.picture = await new Promise<string>((resolve, reject) => {
            const r = new FileReader();
            r.onload = () => resolve(String(r.result));
            r.onerror = reject;
            r.readAsDataURL(image);
          });
        }
        const r = await act("patient", patient?.id, details);
        if (r?.id) done(r.id);
      }}
    >
      <details className="patient-image-options">
        <summary>{t("Photo or avatar (optional)")}</summary>
        {patient?.details.picture && (
          <div className="patient-identity"><PatientPortrait patient={patient} />{t("Current profile image")}</div>
        )}
        <label>
          {t("Upload Photo (optional)")}
          <input ref={photoInput} type="file" name="photo" accept="image/png,image/jpeg,image/webp"
            onChange={(event) => { if (event.currentTarget.files?.length) setAvatar(""); }} />
        </label>
        <AvatarPicker label="Choose a patient avatar" selection={{
          value: avatar,
          change(value) {
            setAvatar(value);
            if (value && photoInput.current) photoInput.current.value = "";
          },
        }} />
      </details>
      <Field name="name" label="Full Name *" initial={patient?.name} required />
      <Field name="preferred" label="Preferred Name (optional)" initial={patient?.details.preferred} />
      <RelationshipSelect value={relationship} />
      <details open={patient?.details.dob || patient?.details.notes ? true : undefined}>
        <summary>{t("Additional Information")}</summary>
        <Field name="dob" label="Date of birth (optional)" type="date" initial={patient?.details.dob} />
        <label>{t("Care notes (optional)")}<textarea name="notes" maxLength={1500} defaultValue={patient?.details.notes} /></label>
      </details>
      <label className="check">
        <input type="checkbox" name="authorized" value="yes" required />
        {t("I confirm that I have permission or authority to manage this person’s information.")}
      </label>
    </Form>
  );
}
export function Invite({
  act,
  data,
  group,
}: {
  act: Act;
  data: Data;
  group: Group;
}) {
  const { t, locale } = useLanguage();
  const open = data.invitations.filter(
    (i) =>
      i.state === "open" && Date.parse(i.expires_at) > Date.parse(data.now),
  );
  return (
    <>
      <Form
        label="Generate invitation"
        submit={async (f) => {
          await act("invite", String(f.get("patient")) || null);
        }}
      >
        <label>
          {t("Patient access after approval")}
          <select name="patient">
            <option value="">{t("Assign later")}</option>
            {data.patients
              .filter((p) => !p.archived)
              .map((p) => (
                <option value={p.id} key={p.id}>
                  {p.name}
                </option>
              ))}
          </select>
        </label>
      </Form>
      {open.map((i) => {
        const url = location.origin + "/app?invite=" + encodeURIComponent(i.code);
        return (
          <article className="invite-card" key={i.id}>
            {i.short_code && (
              <label>
                {t("4-digit invitation code")}
                <input className="invitation-digits" readOnly value={i.short_code} onFocus={(e) => e.target.select()} />
              </label>
            )}
            <p>{t(i.short_code ? "Share this code or let the caregiver scan the QR code. Each invitation works once." : "Scan this QR code to request membership.")}</p>
            <QRCodeSVG
              value={url}
              size={148}
              marginSize={4}
              title={t("Join {group}", { group: group.name })}
            />
            <small>{t("Expires")} {new Date(i.expires_at).toLocaleString(locale, { timeZone: group.timezone, hour12: true })}</small>
            <ConfirmButton label="Revoke invitation" question={t("Revoke this invitation?")}
              onConfirm={() => void act("revoke", null, { id: i.id })} />
          </article>
        );
      })}
    </>
  );
}
