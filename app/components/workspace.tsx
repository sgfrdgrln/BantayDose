"use client";
import { useLanguage } from "./language";


import { useEffect, useRef, useState } from "react";
import { CircleCheck, X } from "lucide-react";
import type { User } from "@supabase/supabase-js";
import { createClient } from "@/utils/supabase/client";
import { Brand } from "./sign-in";
import { AccountLogin, type DemoLogin } from "./account-login";
import { Platform } from "./platform";
import { LoadingCapsule } from "./loading-capsule";

export function Workspace({ demoLogin }: { demoLogin?: DemoLogin }) {
  const { t } = useLanguage();
  const [user, setUser] = useState<User | null | undefined>();
  const [error, setError] = useState("");
  const [sessionDelayed, setSessionDelayed] = useState(false);
  const [success, setSuccess] = useState<{ message: string } | null>(null);
  const toastRef = useRef<HTMLDivElement>(null);
  function notifySuccess(message: string) {
    setSuccess({ message });
  }
  useEffect(() => {
    if (!success) return;
    const timeout = window.setInterval(() => {
      if (!toastRef.current?.matches(":hover, :focus-within")) setSuccess(null);
    }, 8000);
    return () => window.clearInterval(timeout);
  }, [success]);

  useEffect(() => {
    if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY) return;
    const timer = window.setTimeout(() => setSessionDelayed(true), 15000);
    try {
      const { data } = createClient().auth.onAuthStateChange((event, session) => {
        window.clearTimeout(timer);
        setUser(session?.user ?? null);
        if (event === "SIGNED_OUT") setSuccess(null);
      });
      return () => {
        window.clearTimeout(timer);
        data.subscription.unsubscribe();
      };
    } catch {
      window.clearTimeout(timer);
      const failure = window.setTimeout(() => setSessionDelayed(true), 0);
      return () => window.clearTimeout(failure);
    }
  }, []);
  async function logout() {
    setError("");
    try {
      const { error } = await createClient().auth.signOut({scope: "local"});
      if (error) throw error;
      setUser(null);
      notifySuccess("You’re signed out.");
      window.history.replaceState(null, "", window.location.pathname);
    } catch { setError("Couldn’t sign out. Please try again."); }
  }
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY)
    return <main id="main" className="splash"><Brand/><h1>{t("Connection setup needed")}</h1><p>{t("Configure the Supabase URL and publishable key to open BantayDose.")}</p></main>;
  if (user === undefined) return (
    <main id="main" className={sessionDelayed ? "splash" : "splash splash-loading"}>
      <Brand />
      {sessionDelayed ? (
        <>
          <p role="alert">{t("We couldn’t open your workspace. Check your connection and try again.")}</p>
          <button className="primary" onClick={() => window.location.reload()}>{t("Try again")}</button>
        </>
      ) : <p className="loading-status loading-status-centered" role="status"><LoadingCapsule />{t("Opening your workspace…")}</p>}
    </main>
  );
  return (
    <>
      {user
        ? <Platform key={user.id} user={user.id} avatarId={user.user_metadata.avatar_id}
            logout={logout} authError={error} notifySuccess={notifySuccess} />
        : <AccountLogin onSuccess={notifySuccess} demoLogin={demoLogin} />}
      <div ref={toastRef} className={success ? "success-toast" : "sr-only"}>
        <p role="status" aria-atomic="true">
          {success && <><CircleCheck size={20} aria-hidden="true" />{t(success.message)}</>}
        </p>
        {success && (
          <button className="square" type="button" aria-label={t("Dismiss notification")} onClick={() => setSuccess(null)}>
            <X size={18} aria-hidden="true" />
          </button>
        )}
      </div>
    </>
  );
}
