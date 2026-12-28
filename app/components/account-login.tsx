"use client";
import { useLanguage, LanguagePicker } from "./language";
import Image from "next/image";
import Link from "next/link";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { KeyRound } from "lucide-react";
import { Form } from "./care-forms";
import { Brand } from "./sign-in";
import { AvatarPicker, avatarSource } from "./account-avatar";
import { LoadingCapsule } from "./loading-capsule";
import { createClient } from "@/utils/supabase/client";
export function AccountDetails({ user, avatarId, onSaved }: {
  user: string;
  avatarId: unknown;
  onSaved: (message: string) => void;
}) {
  const { t } = useLanguage();
  const [profile, setProfile] = useState<{ name: string; email: string }>(),
    [message, setMessage] = useState("");
  const currentAvatar = typeof avatarId === "string" && avatarSource(avatarId) ? avatarId : "";
  const [avatarDraft, setAvatarDraft] = useState<string>();
  const selectedAvatar = avatarDraft ?? currentAvatar;
  useEffect(() => {
    let active = true;
    const c = createClient();
    Promise.all([
      c.auth.getUser(),
      c.from("care_profiles").select("full_name").eq("user_id", user).single(),
    ]).then(([auth, record]) => {
      if (active) {
        if (record.error || auth.error)
          setMessage("Could not load account details.");
        else
          setProfile({
            name: record.data.full_name,
            email: auth.data.user?.email ?? "",
          });
      }
    });
    return () => {
      active = false;
    };
  }, [user]);
  return (
    <>
      {profile && (
        <Form
          label="Save full name"
          submit={async (f) => {
            const { error } = await createClient().rpc("rename_care_profile", {
              full_name_input: f.get("name"),
            });
            if (error) throw Error(error.message);
            onSaved("Your name was updated.");
          }}
        >
          <p>{profile.email}</p>
          <label>
            {t("Full name")}
            <input
              name="name"
              defaultValue={profile.name}
              maxLength={150}
              required
            />
          </label>
        </Form>
      )}
      <Form label={currentAvatar && !selectedAvatar ? "Remove avatar" : "Save avatar"} disabled={selectedAvatar === currentAvatar}
        submit={async () => {
          const { error } = await createClient().auth.updateUser({
            data: { avatar_id: selectedAvatar || null },
          });
          if (error) throw new Error("Could not save your avatar. Try again.");
          setAvatarDraft(undefined);
          onSaved(selectedAvatar ? "Avatar saved." : "Avatar removed.");
        }}>
        <AvatarPicker selection={{
          value: selectedAvatar,
          change: setAvatarDraft,
        }} />
      </Form>
      <p role="status">{t(message)}</p>
    </>
  );
}
export type DemoLogin = { email: string; password: string };

export function AccountLogin({ onSuccess, demoLogin }: {
  onSuccess: (message: string) => void;
  demoLogin?: DemoLogin;
}) {
  const { t } = useLanguage();
  const [register, setRegister] = useState(() => new URLSearchParams(window.location.search).get("register") === "1"),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false);
  const emailInput = useRef<HTMLInputElement>(null);
  const passwordInput = useRef<HTMLInputElement>(null);
  const submitButton = useRef<HTMLButtonElement>(null);
  const demoDialog = useRef<HTMLDialogElement>(null);
  const demoTitle = useId();
  const demoDescription = useId();

  function fillDemoLogin() {
    if (!demoLogin || !emailInput.current || !passwordInput.current) return;
    emailInput.current.value = demoLogin.email;
    passwordInput.current.value = demoLogin.password;
    setMessage("");
    demoDialog.current?.close();
    submitButton.current?.focus();
  }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setMessage("");
    const f = new FormData(e.currentTarget);
    const email = String(f.get("email")).trim(),
      password = String(f.get("password"));
    if (register && password !== f.get("confirm")) {
      setMessage("Passwords must match.");
      return;
    }
    setBusy(true);
    try {
      const auth = createClient().auth;
      const returnUrl = new URL(location.href);
      returnUrl.hash = "";
      returnUrl.searchParams.delete("register");
      const r = register
        ? await auth.signUp({
            email,
            password,
            options: {
              emailRedirectTo: returnUrl.href,
              data: {
                full_name: String(f.get("name")).trim(),
                ...(f.has("avatar") ? { avatar_id: f.get("avatar") } : {}),
                terms_version: "1",
                privacy_version: "1",
                accepted_at: new Date().toISOString(),
              },
            },
          })
        : await auth.signInWithPassword({ email, password });
      if (r.error) throw r.error;
      if (r.data.session) {
        if (new URLSearchParams(location.search).has("register")) history.replaceState(null, "", returnUrl);
        onSuccess(register ? "Your account was created." : "You’re signed in.");
      } else if (register) {
        setMessage(
          "Check your email and open the verification link to continue.",
        );
      }
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Sign-in unavailable.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="welcome">
      <header className="welcome-header">
        <Link href="/" prefetch={false}><Brand /></Link>
        <LanguagePicker />
      </header>
      <main id="main" className={demoLogin && !register ? "welcome-main has-demo-login" : "welcome-main"}>
        <section className="login-card">
          <header className="login-heading">
            <h1>{register ? t("Create your account") : t("Welcome back")}</h1>
            <Image src="/caregiver-garden.webp" width={116} height={58} alt="" />
          </header>
          <form className="email-form" onSubmit={submit}>
            {register && (
              <>
                <label>
                  {t("Full name")}
                  <input required name="name" autoComplete="name" />
                </label>
                <AvatarPicker />
              </>
            )}
            <label>
              {t("Email address")}
              <input ref={emailInput} required name="email" type="email" autoComplete="email" />
            </label>
            <label>
              {t("Password")}
              <input
                ref={passwordInput}
                required
                name="password"
                type="password"
                minLength={register ? 8 : 1}
                autoComplete={register ? "new-password" : "current-password"}
              />
            </label>
            {register && (
              <>
                <label>
                  {t("Confirm password")}
                  <input
                    required
                    name="confirm"
                    type="password"
                    autoComplete="new-password"
                  />
                </label>
                <details>
                  <summary>{t("Terms and Privacy Policy")}</summary>
                  <p>
                    {t("Use BantayDose to coordinate care you are authorized to provide. Follow instructions from the patient’s healthcare professional. Your group stores profile details, medication schedules and activity in its Supabase database. Group administrators manage access. Assigned caregivers can see the patient’s records. Care activity stays in the group history after a caregiver leaves.")}
                  </p>
                </details>
                <label className="check">
                  <input required type="checkbox" />{t("I accept the Terms and Privacy Policy.")}
                </label>
              </>
            )}
            <button ref={submitButton} className="primary" disabled={busy}>
              {busy && <LoadingCapsule />}
              {busy ? t(register ? "Creating account…" : "Signing in…") : register ? t("Register") : t("Sign in")}
            </button>
          </form>
          <button
            className="email-toggle"
            onClick={() => {
              if (!register && demoLogin) {
                if (emailInput.current?.value === demoLogin.email) emailInput.current.value = "";
                if (passwordInput.current?.value === demoLogin.password) passwordInput.current.value = "";
              }
              const url = new URL(location.href);
              if (register) url.searchParams.delete("register");
              else url.searchParams.set("register", "1");
              history.replaceState(null, "", url);
              setRegister(!register);
              setMessage("");
            }}
          >
            {register ? t("Already registered? Sign in") : t("Create an account")}
          </button>
          {message && <p role="status">{t(message)}</p>}
        </section>
      </main>
      {demoLogin && !register && (
        <>
          <button type="button" className="primary demo-login-button" disabled={busy}
            aria-haspopup="dialog" onClick={() => demoDialog.current?.showModal()}>
            <KeyRound size={18} aria-hidden="true" />
            {t("Demo account")}
          </button>
          <dialog ref={demoDialog} className="dose-dialog"
            aria-labelledby={demoTitle} aria-describedby={demoDescription}>
            <div className="dialog-body">
              <h2 id={demoTitle}>{t("Demo account")}</h2>
              <p id={demoDescription}>{t("Try BantayDose with fictional patient and caregiver data.")}</p>
              <p><strong>{t("Email address")}</strong><br />{demoLogin.email}</p>
              <div className="confirm-actions">
                <button type="button" className="secondary" autoFocus onClick={() => demoDialog.current?.close()}>
                  {t("Cancel")}
                </button>
                <button type="button" className="primary" onClick={fillDemoLogin}>{t("Use demo credentials")}</button>
              </div>
            </div>
          </dialog>
        </>
      )}
    </div>
  );
}
