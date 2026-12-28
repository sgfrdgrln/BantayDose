import type { Metadata } from "next";
import { Workspace } from "../components/workspace";

export const metadata: Metadata = {
  title: "Sign in | BantayDose",
  robots: { index: false },
};

export default function CareWorkspace() {
  const { DEMO_PROJECT, DEMO_EMAIL, DEMO_PASSWORD, NEXT_PUBLIC_SUPABASE_URL } = process.env;
  const demoLogin = DEMO_PROJECT && DEMO_PROJECT === NEXT_PUBLIC_SUPABASE_URL && DEMO_EMAIL && DEMO_PASSWORD
    ? { email: DEMO_EMAIL, password: DEMO_PASSWORD }
    : undefined;
  return <Workspace demoLogin={demoLogin} />;
}
