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
        step("#join-group", "Join a care group", "Have an invitation? Use its code or link and wait for the group administrator to approve your request."),
      ] : screen === "setup" ? [
        step(".wizard", "Set up your care group", "Create a group, add a patient, then enter the schedule from their prescription."),
      ] : []),
      step(screen === "dashboard" && document.querySelector(".patient-select") ? ".patient-select" : undefined, "Today", "On Today, choose a patient and claim a scheduled dose. Record the outcome after checking what happened."),
      step(undefined, "Request handoff", "If another caregiver needs to take over, request a handoff. You remain responsible until they accept."),
      step(screen === "dashboard" ? (matchMedia("(max-width:767px)").matches ? ".bottom-nav" : ".top-nav") : undefined, "History", "Review medication schedules, then open History to see who recorded each action."),
      step(".profile summary", "My Account", "Choose your language or replay this guide from the account menu."),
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
