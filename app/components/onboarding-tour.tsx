"use client";

import { useEffect, useRef } from "react";
import { driver, type DriveStep } from "driver.js";
import "driver.js/dist/driver.css";
import { useLanguage } from "./language";

export function OnboardingTour({ user, screen, replay }: {
  user: string;
  screen: "groups" | "setup" | "dashboard";
  replay: number;
}) {
  const { t } = useLanguage();
  const lastReplay = useRef(replay);
  const dismissed = useRef(false);
  useEffect(() => {
    const key = "bantaydose-tour-v1-" + user;
    let seen = dismissed.current;
    try { seen ||= localStorage.getItem(key) === "seen"; } catch { /* Session-only tour. */ }
    if (seen && replay === lastReplay.current) return;
    let cleaningUp = false;
    const step = (element: string | undefined, title: string, description: string): DriveStep => ({
      element: element && document.querySelector(element) ? element : undefined,
      popover: { title: t(title), description: t(description) },
    });
    const steps = [
      step(undefined, "Welcome to BantayDose", "Coordinate medications with your care group. You can skip this guide and open it again from your account menu."),
      ...(screen === "groups" ? [
        step("#create-group", "Create a care group", "Create a group, add a patient, then enter the schedule from their prescription."),
        step("#join-group", "Join a care group", "Enter the four digits from your Care Admin or scan their QR code. They’ll review your request."),
      ] : screen === "setup" ? [
        step(".wizard", "Set up your care group", "Add a patient and save at least one medication schedule. Continue to invitations or skip inviting caregivers. Choose Finish setup later to return to your saved progress."),
      ] : []),
      step(screen === "dashboard" ? (document.querySelector(".schedule-date-navigation") ? ".schedule-date-navigation" : ".patient-select") : undefined,
        "Today", "Choose a patient and tap I’ll handle this to claim an unclaimed dose. When it’s due, record whether it was given or needs checking. Use the date controls to browse past days or tomorrow, then choose Back to today."),
      step(undefined, "Request handoff", "Open a dose you’ve claimed and ask an assigned caregiver to take over. You’re responsible until they accept. Check the handoff in History."),
      step(undefined, "History", "Use the filters for dose activity, schedule changes, and handoffs. Schedule changes includes new medications, edits, and discontinuations."),
      step(screen === "dashboard" ? (matchMedia("(max-width:767px)").matches ? ".bottom-nav" : ".top-nav") : undefined,
        "Medications", "Care Admins verify the medication and review the prescribed schedule before saving. When editing a schedule, choose when the change takes effect."),
      step(undefined, "Family", "View patient profiles and caregivers in All sections or Tabbed view. Care Admins can invite caregivers by four-digit code or QR and approve or decline requests."),
      step(".notice-button", "Alerts", "Open an alert to go to its dose, membership request, or medication schedule activity. Use Mark read to clear its unread status."),
      step(".profile summary", "My Account", "Change your language from the account menu. In My Account, you can edit your avatar or hide AI report insights. Choose Quick guide to replay this tour."),
    ];
    const tour = driver({
      steps, allowClose: true, disableActiveInteraction: true, showProgress: true,
      animate: !matchMedia("(prefers-reduced-motion: reduce)").matches,
      popoverClass: "bantaydose-tour", stageRadius: 14,
      nextBtnText: t("Next"), prevBtnText: t("Back"), doneBtnText: t("Done"),
      progressText: t("{{current}} of {{total}}"), closeBtnLabel: t("Skip guide"),
      onPopoverRender(popover) { popover.closeButton.textContent = t("Skip guide"); },
      onDestroyed() {
        if (cleaningUp) return;
        dismissed.current = true;
        try { localStorage.setItem(key, "seen"); } catch { /* Remember in memory. */ }
      },
    });
    const timer = window.setTimeout(() => {
      lastReplay.current = replay;
      tour.drive();
    }, 0);
    return () => {
      cleaningUp = true;
      clearTimeout(timer);
      if (tour.isActive()) tour.destroy();
    };
  }, [user, screen, replay, t]);
  return null;
}
