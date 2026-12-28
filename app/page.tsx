import { Workspace } from "./components/workspace";

export default function Home() {
  const { DEMO_PROJECT, DEMO_EMAIL, DEMO_PASSWORD, NEXT_PUBLIC_SUPABASE_URL } = process.env;
  // Supplying the dedicated presentation credentials explicitly enables the public demo login.
  const demoLogin = DEMO_PROJECT && DEMO_PROJECT === NEXT_PUBLIC_SUPABASE_URL && DEMO_EMAIL && DEMO_PASSWORD
    ? { email: DEMO_EMAIL, password: DEMO_PASSWORD }
    : undefined;
  return <Workspace demoLogin={demoLogin} />;
}
