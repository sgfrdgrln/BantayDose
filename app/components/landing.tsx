"use client";

import Link from "next/link";
import { useEffect } from "react";
import { ArrowRight, CalendarDays, ClipboardCheck, Hand, Play } from "lucide-react";
import { LanguagePicker, useLanguage } from "./language";
import { Brand } from "./sign-in";
import styles from "./landing.module.css";

const steps = [
  {
    icon: CalendarDays,
    title: "Set up your family’s schedule",
    description: "Create a care group, add the medications as prescribed, and invite the family members who help.",
  },
  {
    icon: Hand,
    title: "Let everyone know who’s on it",
    description: "Claim a scheduled dose so everyone can see who’s responsible. Request a handoff when someone else needs to take over.",
  },
  {
    icon: ClipboardCheck,
    title: "Record what happened",
    description: "Record whether a dose was given, and use alerts and history to follow up when a dose still needs checking.",
  },
];

const oldWorkspaceHashes = new Set(["today", "medications", "history", "family", "care-groups"]);

export function Landing() {
  const { t } = useLanguage();
  useEffect(() => {
    const fragment = window.location.hash.slice(1);
    const callback = new URLSearchParams(fragment);
    if (oldWorkspaceHashes.has(fragment) || callback.has("access_token") || callback.has("error_code")) {
      window.location.replace("/app" + window.location.search + window.location.hash);
    }
  }, []);

  return (
    <div className={styles.landing}>
      <header className={styles.header}>
        <div className={styles.headerInner}>
          <Link href="/" prefetch={false} className={styles.brandLink}><Brand /></Link>
          <nav className={styles.navigation} aria-label={t("Main")}>
            <a href="#how-it-works">{t("How it works")}</a>
            <a href="#demo">{t("Watch the demo")}</a>
          </nav>
          <div className={styles.headerActions}>
            <LanguagePicker />
            <Link href="/app" prefetch={false} className={styles.signIn}>{t("Sign in")}</Link>
          </div>
        </div>
      </header>

      <main id="main">
        <section className={styles.hero} aria-labelledby="landing-title">
          <div className={styles.heroCopy}>
            <h1 id="landing-title">{t("One clear medication schedule for your family.")}</h1>
            <p>{t("See what’s due, who’s handling it, and what’s been recorded. Everyone in your care group follows the same schedule.")}</p>
            <div className={styles.actions}>
              <Link href="/app?register=1" prefetch={false} className="primary">
                {t("Get started")} <ArrowRight size={18} aria-hidden="true" />
              </Link>
              <a className="secondary" href="#demo">
                <Play size={17} aria-hidden="true" /> {t("Watch the demo")}
              </a>
            </div>
          </div>

          <figure id="demo" className={styles.showcase} aria-labelledby="demo-title">
            <video
              className={styles.video} controls playsInline preload="none"
              width={1080} height={1920}
              poster="/bantaydose-video-poster.webp"
              aria-labelledby="demo-title"
            >
              <source src="/BantayDose.mp4" type="video/mp4" />
              <a href="/BantayDose.mp4">{t("Open the BantayDose video")}</a>
            </video>
            <figcaption className={styles.caption}>
              <strong id="demo-title">{t("BantayDose in action")}</strong>
              <span>{t("53 seconds")}</span>
            </figcaption>
            <details className={styles.overview}>
              <summary>{t("Video overview")}</summary>
              <p>{t("The demo follows a fictional family as they check one schedule, claim a dose, and record what happened. It shows how alerts prompt a follow-up for an unconfirmed dose and how History tracks caregiver activity.")}</p>
            </details>
          </figure>
        </section>

        <section id="how-it-works" className={styles.workflow} aria-labelledby="workflow-title">
          <div className={styles.workflowInner}>
            <h2 id="workflow-title">{t("How it works")}</h2>
            <ul className={styles.steps}>
              {steps.map(({ icon: Icon, title, description }) => (
                <li key={title}>
                  <Icon size={24} aria-hidden="true" />
                  <h3>{t(title)}</h3>
                  <p>{t(description)}</p>
                </li>
              ))}
            </ul>
          </div>
        </section>
      </main>

      <footer className={styles.footer}>
        <span>BantayDose</span>
        <p>{t("Every dose. Every caregiver. In sync.")}</p>
      </footer>
    </div>
  );
}
