"use client";
import { useLanguage } from "./language";

import { useState, type FormEvent, type ReactNode } from "react";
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
}: {
  children: ReactNode;
  submit: (f: FormData) => Promise<unknown>;
  label: string;
  disabled?: boolean;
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
  return (
    <form className="care-form" onSubmit={save}>
      {children}
      {error && <p role="alert">{t(error)}</p>}
      <button className="primary" disabled={busy || disabled}>
        {t(busy ? "Saving…" : label)}
      </button>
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
        <input
          name="timezone"
          defaultValue="Asia/Manila"
          list="zones"
          required
        />
      </label>
      <datalist id="zones">
        {Intl.supportedValuesOf("timeZone").map((z) => (
          <option key={z}>{z}</option>
        ))}
      </datalist>
    </Form>
  );
}
export function JoinForm({ act }: { act: Act }) {
  const { t } = useLanguage();
  return (
    <Form
      label="Request membership"
      submit={async (f) => {
        const raw = String(f.get("code")).trim();
        const code = raw.includes("://")
          ? new URL(raw).searchParams.get("invite")
          : raw;
        if (await act("join", null, { code })) {
          history.replaceState(null, "", location.pathname);
        }
      }}
    >
      <label>
        {t("Invitation code or link")}
        <input
          name="code"
          required
          defaultValue={
            new URLSearchParams(location.search).get("invite") ?? ""
          }
        />
      </label>
      <p>{t("Or scan the invitation QR code with your phone camera.")}</p>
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
  return (
    <Form
      label={onboarding ? "Continue to Medications" : "Save patient"}
      submit={async (f) => {
        const details: Record<string, unknown> = Object.fromEntries(f);
        const image = f.get("photo") as File;
        delete details.photo;
        details.picture = patient?.details.picture ?? "";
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
      <label>
        {t("Upload Photo (optional)")}
        <input
          type="file"
          name="photo"
          accept="image/png,image/jpeg,image/webp"
        />
      </label>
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
        const url = location.origin + "/?invite=" + i.code;
        return (
          <article className="invite-card" key={i.id}>
            <QRCodeSVG
              value={url}
              size={148}
              marginSize={4}
              title={t("Join {group}", { group: group.name })}
            />
            <p>{t("Scan with your camera or share this single-use link.")}</p>
            <label>
              {t("Invitation link")}
              <input readOnly value={url} onFocus={(e) => e.target.select()} />
            </label>
            <p>
              {t("Code")} <code>{i.code}</code>
            </p>
            <small>{t("Expires")} {new Date(i.expires_at).toLocaleString(locale, { timeZone: group.timezone })}</small>
            <button
              onClick={() => {
                if (confirm(t("Revoke this invitation?")))
                  void act("revoke", null, { id: i.id });
              }}
            >
              {t("Revoke invitation")}
            </button>
          </article>
        );
      })}
    </>
  );
}
