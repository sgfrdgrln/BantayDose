"use client";
import { useLanguage } from "./language";


import { useEffect, useState } from "react";
import type { User } from "@supabase/supabase-js";
import { createClient } from "@/utils/supabase/client";
import { Brand } from "./sign-in";
import { AccountLogin } from "./account-login";
import { Platform } from "./platform";

export function Workspace() {
  const { t } = useLanguage();
  const [user, setUser] = useState<User | null | undefined>();
  const [error, setError] = useState("");
  useEffect(() => {
    if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY) return;
    const client = createClient();
    const { data } = client.auth.onAuthStateChange((_event, session) => {
      setUser(session?.user ?? null);
    });
    return () => data.subscription.unsubscribe();
  }, []);
  async function logout() {
    setError("");
    try {
      const { error } = await createClient().auth.signOut({scope: "local"});
      if (error) throw error;
      setUser(null);
      window.history.replaceState(null, "", "/");
    } catch { setError("Couldn’t sign out. Please try again."); }
  }
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY)
    return <main id="main" className="splash"><Brand/><h1>{t("Connection setup needed")}</h1><p>{t("Configure the Supabase URL and publishable key to open BantayDose.")}</p></main>;
  if (user === undefined) return <main id="main" className="splash"><Brand/><p role="status">{t("Opening your workspace…")}</p></main>;
  if (!user) return <AccountLogin/>;
  return <Platform key={user.id} user={user.id} avatarId={user.user_metadata.avatar_id} logout={logout} authError={error}/>;
}
