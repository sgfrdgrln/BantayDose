"use client";

import { useEffect, useState } from "react";
import { createClient } from "@/utils/supabase/client";
import { Brand, SignIn } from "./sign-in";
import { Dashboard } from "./dashboard";

export function Workspace() {
  const [user, setUser] = useState<string | null | undefined>();
  const [error, setError] = useState("");
  useEffect(() => {
    if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY) return;
    const client = createClient();
    const { data } = client.auth.onAuthStateChange((_event, session) => {
      setUser(session?.user.id ?? null);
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
    return <main id="main" className="splash"><Brand/><h1>Connection setup needed</h1><p>Configure the Supabase URL and publishable key to open BantayDose.</p></main>;
  if (user === undefined) return <main id="main" className="splash"><Brand/><p role="status">Opening your workspace…</p></main>;
  if (!user) return <SignIn/>;
  return <Dashboard key={user} userId={user} logout={logout} authError={error}/>;
}
