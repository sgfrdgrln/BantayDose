"use client";

import Image from "next/image";
import { useState, type FormEvent } from "react";
import { ArrowRight, UsersRound, Mail, ChevronDown, HeartHandshake } from "lucide-react";
import { createClient } from "@/utils/supabase/client";

export function Brand() {
  return <Image src="/BantayDose-Logo.svg" width={178} height={36} alt="BantayDose" priority className="brand" />;
}

export function SignIn() {
  const [emailForm, setEmailForm] = useState(false);
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");
  async function login(email: string, password: string, label: string) {
    if (pending) return;
    setPending(label);
    setError("");
    try {
      const { error } = await createClient().auth.signInWithPassword({ email, password });
      if (error) setError(error.status === 400
        ? "Sign-in failed. Check your credentials or ask the demo organizer to set up the accounts."
        : "Can’t reach sign-in right now. Check your connection and try again.");
    } catch { setError("Can’t reach sign-in right now. Check your connection and try again."); }
    finally { setPending(""); }
  }
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    void login(String(f.get("email")).trim(), String(f.get("password")), "email");
  }
  return <div className="welcome">
    <header className="welcome-header"><Brand /></header>
    <main id="main" className="welcome-main">
      <section className="welcome-art">
        <div className="welcome-copy"><span className="care-symbol"><HeartHandshake size={25} /></span>
          <h1>Every dose.<br/>Every caregiver.<br/><em>In sync.</em></h1>
          <p>One shared medication schedule for the people caring for your family.</p>
        </div>
        <Image src="/caregiver-garden.webp" width={494} height={245} alt="" priority className="welcome-portrait" />
      </section>
      <section className="login-card">
        <span className="login-icon"><UsersRound size={26}/></span>
        <h2>Caregiver sign-in</h2>
        <p>Choose a caregiver to enter the fictional demo household.</p>
        <div className="account-list">{["Ana","Nico"].map(name =>
          <button key={name} className="account-option" disabled={!!pending} onClick={() => login(name.toLowerCase() + "@bantaydose.example", "BantayDemo2026!", name)}>
            <Avatar name={name}/><span>{pending === name ? "Signing in…" : "Sign in as " + name}</span><ArrowRight size={19}/>
          </button>)}</div>
        <div className="or"><span>or</span></div>
        <button aria-expanded={emailForm} className="email-toggle" onClick={() => setEmailForm(!emailForm)}><Mail size={18}/> Sign in with email <ChevronDown size={16}/></button>
        {emailForm && <form onSubmit={submit} className="email-form">
          <label>Email address<input name="email" type="email" autoComplete="username" required /></label>
          <label>Password<input name="password" type="password" autoComplete="current-password" required /></label>
          <button className="primary" disabled={!!pending}>{pending === "email" ? "Signing in…" : "Sign in"}</button>
        </form>}
        {error && <p role="alert" className="error-text">{error}</p>}
      </section>
    </main>
  </div>;
}

export function Avatar({name}: {name: string}) {
  return name === "Ana" ? <Image className="avatar" src="/ana.webp" alt="" width={40} height={40}/>
    : <span aria-hidden="true" className="avatar initial">{name.slice(0,1).toUpperCase()}</span>;
}
