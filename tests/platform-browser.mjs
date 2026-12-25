import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { randomUUID } from "node:crypto";
const browser = await chromium.launch({ channel: "chrome", headless: true });
const url = process.env.TEST_APP_URL || "http://localhost:3000";
const user = randomUUID(),
  teammate = randomUUID(),
  group = randomUUID(),
  patient = randomUUID(),
  med = randomUUID(),
  dose = randomUUID();
const now = new Date().toISOString();
const state = {
  groups: [],
  patients: [],
  members: [],
  medications: [],
  doses: [],
  events: [],
  assignments: [],
  requests: [],
  preferences: [],
  invitations: [],
  notifications: [],
  now,
};
const calls = [];
const pageErrors = [];
let failWorkspace = false;
try {
  const context = await browser.newContext({
    viewport: { width: 360, height: 820 },
  });
  await context.route("**/api/medications/lookup?*", async (route) => {
    const query = new URL(route.request().url()).searchParams;
    if (query.get("q") === "lookup failure")
      return route.fulfill({
        status: 502,
        json: { error: "Medication lookup is unavailable." },
      });
    return route.continue();
  });
  // Only local browser fixtures are intercepted. PostgreSQL authorization and races
  // are exercised separately by test:db.
  let signupRequests = 0;
  let signupMetadata = {};
  await context.route("**/auth/v1/**", async (route) => {
    if (new URL(route.request().url()).pathname.endsWith("/signup")) {
      signupRequests++;
      signupMetadata = route.request().postDataJSON().data;
    }
    const identity = {
      id: user,
      email: "tester@example.invalid",
      aud: "authenticated",
      role: "authenticated",
      app_metadata: {},
      user_metadata: signupMetadata,
    };
    const token = [
      "header",
      Buffer.from(
        JSON.stringify({
          sub: user,
          exp: Math.floor(Date.now() / 1000) + 3600,
        }),
      ).toString("base64url"),
      "fixture",
    ].join(".");
    await route.fulfill({
      json: {
        user: identity,
        access_token: token,
        refresh_token: "fixture",
        expires_in: 3600,
        token_type: "bearer",
      },
    });
  });
  await context.routeWebSocket("**/realtime/**", (ws) => {
    ws.onMessage((raw) => {
      if (typeof raw !== "string") return;
      const msg = JSON.parse(raw);
      const array = Array.isArray(msg);
      const [join, ref, topic, event, payload] = array
        ? msg
        : [msg.join_ref, msg.ref, msg.topic, msg.event, msg.payload];
      const response =
        event === "phx_join"
          ? {
              postgres_changes: (payload.config?.postgres_changes || []).map(
                (v, i) => ({ ...v, id: i + 1 }),
              ),
            }
          : {};
      const result = { status: "ok", response };
      ws.send(
        JSON.stringify(
          array
            ? [join, ref, topic, "phx_reply", result]
            : {
                ref,
                join_ref: join,
                topic,
                event: "phx_reply",
                payload: result,
              },
        ),
      );
    });
  });
  await context.route("**/rest/v1/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("group_workspace")) {
      if (failWorkspace) return route.fulfill({ status: 503, json: { message: "Workspace temporarily unavailable." } });
      return route.fulfill({ json: state });
    }
    if (path.endsWith("care_profiles"))
      return route.fulfill({ json: { last_group: group } });
    if (!path.endsWith("care_action")) return route.fulfill({ json: {} });
    const { op, x } = route.request().postDataJSON();
    calls.push(op);
    let result = {};
    if (op === "create") {
      state.groups = [
        {
          id: group,
          name: x.name,
          timezone: x.timezone,
          role: "admin",
          setup_step: 2,
        },
      ];
      state.members = [
        { user_id: user, name: "Sam", role: "admin", active: true },
        { user_id: teammate, name: "Alex", role: "caregiver", active: true },
      ];
      result = { id: group };
    }
    if (op === "patient") {
      state.assignments = [{ user_id: teammate, patient_id: patient }];
      state.patients = [
        { id: patient, name: x.name, details: x, archived: false },
      ];
      state.groups[0].setup_step = 3;
      result = { id: patient };
    }
    if (op === "medication") {
      if (state.medications.length) {
        state.medications.push({
          id: randomUUID(),
          name: x.name,
          patient_id: patient,
          details: x,
          stopped: false,
        });
        return route.fulfill({ json: result });
      }
      assert.equal(x.gamot_catalog_id, "gamot-2026-0018-a2-5");
      assert.equal(x.gamot_verified, "yes");
      assert.equal(x.frequency, "weekdays");
      assert.deepEqual(x.weekdays, [1]);
      assert.deepEqual(x.times, ["08:00", "19:00"]);
      state.medications = [
        {
          id: med,
          name: x.name,
          patient_id: patient,
          details: x,
          stopped: false,
        },
      ];
      state.doses = [
        {
          id: dose,
          medication_id: med,
          owner_id: null,
          handoff_to: null,
          outcome: null,
          scheduled_at: now,
        },
      ];
    }
    if (op === "continue_medications") state.groups[0].setup_step = 4;
    if (op === "invite") {
      state.invitations = [{ id: randomUUID(), code: "FAMILY123", state: "open", expires_at: new Date(Date.now() + 86400000).toISOString() }];
    }
    if (op === "skip") state.groups[0].setup_step = 6;
    if (op === "finish") state.groups[0].setup_step = 6;
    if (op === "claim") state.doses[0].owner_id = user;
    if (op === "request") {
      assert.equal(x.target, teammate);
      assert.equal(x.not_administered, "yes");
      state.doses[0].handoff_to = teammate;
    }
    if (op === "accept") {
      assert.equal(state.doses[0].handoff_to, user);
      Object.assign(state.doses[0], { owner_id: user, handoff_to: null });
    }
    if (op === "given")
      Object.assign(state.doses[0], {
        outcome: "given",
        administered_at: x.actual,
        recorded_at: now,
      });
    await route.fulfill({ json: result });
  });
  const p = await context.newPage();
  p.on("pageerror", (error) => pageErrors.push(error.message));
  async function fits(screen) {
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), screen + " overflows the viewport");
  }
  await p.goto(url);
  await p.keyboard.press("Tab");
  assert.equal(await p.locator(":focus").textContent(), "Skip to main content");
  await p.getByRole("combobox", { name: "Language" }).selectOption("tl");
  await p.getByRole("heading", { name: "Maligayang pagbabalik" }).waitFor();
  await p.reload();
  await p.getByRole("heading", { name: "Maligayang pagbabalik" }).waitFor();
  assert.equal(await p.locator("html").getAttribute("lang"), "tl");
  await p.getByRole("combobox", { name: "Wika" }).selectOption("en");
  await p.getByRole("button", { name: "Create an account" }).click();
  const avatarOptions = p.getByRole("group", { name: "Choose your avatar" });
  assert.equal(await avatarOptions.getByRole("radio").count(), 6);
  for (const width of [320, 768, 1280, 360]) {
    await p.setViewportSize({ width, height: 820 });
    await fits("Registration at " + width);
  }
  assert.equal(await avatarOptions.locator(":checked").count(), 0);
  for (const img of await avatarOptions.locator("img").all()) {
    await img.evaluate((element) => element.decode());
  }
  await avatarOptions.getByRole("radio", { name: "Girl", exact: true }).check();
  await avatarOptions.getByRole("button", { name: "Clear selection" }).click();
  assert.equal(await avatarOptions.locator(":checked").count(), 0);
  await avatarOptions.getByRole("radio", { name: "Older woman" }).check();
  await p.getByLabel("Full name").fill("Sam");
  await p.getByLabel("Email address").fill("tester@example.invalid");
  await p.getByLabel("Password", { exact: true }).fill("test-password");
  await p.getByLabel("Confirm password").fill("different");
  await p.getByRole("checkbox").check();
  await p.getByRole("button", { name: "Register", exact: true }).click();
  await p.getByText("Passwords must match.").waitFor();
  assert.equal(signupRequests, 0);
  await p.getByLabel("Confirm password").fill("test-password");
  await p.getByRole("button", { name: "Register", exact: true }).click();
  const sync = () =>
    p.getByText("Live sync", { exact: true }).waitFor({ timeout: 18000 });
  await sync();
  assert.equal(signupRequests, 1);
  assert.equal(signupMetadata.avatar_id, "older-woman");
  await p.getByRole("button", { name: "Next", exact: true }).click();
  await p.locator(".driver-popover-title").filter({ hasText: "Create a care group" }).waitFor();
  await p.getByRole("button", { name: "Skip guide" }).click();
  await p.locator('.profile summary img[src="/avatars/older-woman.webp"]').waitFor();
  await p.reload();
  await p.locator('.profile summary img[src="/avatars/older-woman.webp"]').waitFor();
  await p.getByRole("heading", { name: "Your care groups" }).waitFor();
  assert.equal(await p.locator(".driver-popover").count(), 0);
  await p.getByLabel("Care group name").fill("Our family");
  await p
    .getByRole("button", { name: "Create care group", exact: true })
    .click();
  await sync();
  await p.getByRole("heading", { name: "Who are you caring for?" }).waitFor();
  await fits("Patient setup");
  await p.getByText("Step 2 of 4", { exact: true }).waitFor();
  assert.equal(
    await p.getByLabel("Date of birth (optional)").isVisible(),
    false,
  );
  assert.deepEqual(
    await p.locator('select[name="relationship"] option').allTextContents(),
    [
      "Select a relationship",
      "Parent",
      "Grandparent",
      "Spouse",
      "Child",
      "Sibling",
      "Relative",
      "Friend",
      "Other",
    ],
  );
  await p.getByLabel("Full name").fill("Patient One");
  await p.locator(".profile summary").click();
  await p.getByRole("combobox", { name: "Language" }).selectOption("tl");
  await p.keyboard.press("Escape");
  await p.getByRole("heading", { name: "Sino ang inaalagaan mo?" }).waitFor();
  assert.equal(await p.getByLabel("Buong pangalan *").inputValue(), "Patient One");
  await p.getByRole("combobox", { name: "Relasyon sa pasyente (opsyonal)" }).selectOption({ label: "Magulang" });
  assert.equal(await p.locator('select[name="relationship"]').inputValue(), "Parent");
  await p.locator(".profile summary").click();
  await p.getByRole("combobox", { name: "Wika" }).selectOption("en");
  await p.keyboard.press("Escape");
  const next = p.getByRole("button", { name: "Continue to Medications" });
  await next.click();
  assert.ok(!calls.includes("patient"));
  await p.getByLabel("I confirm that I have permission").check();
  await next.click();
  await p.getByLabel("Search medication").fill("diphenhydramine 12.5");
  await p.getByText(/Some matching entries need source review/).waitFor();
  assert.equal(await p.getByRole("button", { name: /Diphenhydramine.*30 mL/ }).count(), 0);
  await p.getByRole("button", { name: /Diphenhydramine.*60 mL/ }).waitFor();
  await fits("Medication search results");
  await p.getByLabel("Search medication").fill("amlod");
  await p.getByRole("button", { name: /Amlodipine.*5 mg/ }).click();
  assert.equal(
    await p.getByLabel("Medication strength").inputValue(),
    "5 mg (as besilate/camsylate)",
  );
  assert.equal(
    await p.getByLabel("Prescribed dose per administration").inputValue(),
    "",
  );
  assert.ok(
    await p
      .getByRole("button", { name: "Save medication schedule" })
      .isDisabled(),
  );
  await p.getByLabel("I verified the name").check();
  await p
    .getByLabel("Prescribed dose per administration")
    .fill("Recorded instructions");
  await p.getByLabel("Specific days of the week").check();
  await p.getByLabel("Mon", { exact: true }).check();
  await p.getByLabel("Administration time 1").fill("08:00");
  await p.getByRole("button", { name: "Add Time" }).click();
  await p.getByLabel("Administration time 2").fill("19:00");
  assert.equal(await p.getByLabel("End date").count(), 0);
  await p.getByRole("button", { name: "Save medication schedule" }).click();
  await p.getByLabel("Search medication").fill("lookup failure");
  await p.getByRole("button", { name: "Try again", exact: true }).waitFor();
  await p.getByRole("button", { name: "Enter medication manually" }).click();
  await p.getByLabel("Medication name").fill("Manual medication");
  await p.getByLabel("Medication strength").fill("Package strength");
  await p.getByLabel("Pharmaceutical form").fill("Capsule");
  await p
    .getByLabel("Prescribed dose per administration")
    .fill("Recorded instructions");
  await p.getByLabel("Administration time 1").fill("08:00");
  await p.getByLabel("Custom interval").check();
  await p.getByLabel("Repeat every (days)").fill("2");
  await p.getByLabel("Ongoing Medication").uncheck();
  await p
    .getByLabel("End date")
    .fill(await p.getByLabel("Start date").inputValue());
  await p.getByRole("button", { name: "Save medication schedule" }).click();
  await p.getByText("Manual medication · Recorded instructions").waitFor();
  await p.getByRole("button", { name: "Continue to invitations" }).click();
  await p.getByText("Step 4 of 4", { exact: true }).waitFor();
  await p.getByRole("button", { name: "Generate invitation" }).click();
  const invitation = await p.getByLabel("Invitation link").inputValue();
  assert.equal(new URL(invitation).searchParams.get("invite"), "FAMILY123");
  assert.equal(new URL(invitation).origin, new URL(url).origin);
  await p.getByRole("button", { name: "Skip for now" }).click();
  await sync();
  // An unbroken name stresses the banner, menu, and patient selector at narrow widths.
  state.members[0].name = "Sam" + "a".repeat(65);
  state.patients[0].details.preferred = "Rosa" + "b".repeat(65);
  await p.evaluate(() => window.dispatchEvent(new Event("focus")));
  await p.getByRole("heading", { name: state.patients[0].details.preferred }).waitFor();
  for (const width of [320, 360, 600, 768, 960, 961, 1080, 1081, 1280]) {
    await p.setViewportSize({ width, height: 850 });
    for (const tab of ["Today", "Medications", "History", "Family"]) {
      await p.getByRole("link", { name: tab, exact: true }).click();
      assert.ok(
        await p.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        tab + " overflow at " + width,
      );
    }
    console.log("PASS authenticated layout at " + width + "px");
  }
  await p.reload();
  await p.getByRole("heading", { name: "Family", exact: true }).waitFor({ timeout: 6000 });
  await p.getByRole("button", { name: "Edit profile" }).click();
  await p.getByLabel("Full Name *").fill("Unsaved edit");
  await p.getByRole("button", { name: "Cancel patient changes" }).click();
  assert.equal(state.patients[0].name, "Patient One");
  await p.getByRole("link", { name: "Medications" }).click();
  await p.getByRole("button", { name: "Add medication" }).click();
  await p.getByRole("button", { name: "Cancel medication changes" }).click();
  assert.equal(state.medications.length, 2);
  await p.setViewportSize({ width: 667, height: 320 });
  await p.locator(".profile summary").click();
  const signOut = p.getByRole("button", { name: "Sign Out" });
  await signOut.scrollIntoViewIfNeeded();
  const signOutBounds = await signOut.boundingBox();
  assert.ok(signOutBounds && signOutBounds.y + signOutBounds.height <= 320);
  await p.keyboard.press("Escape");
  await p.locator(".profile summary").focus();
  await p.keyboard.press("Enter");
  await p.keyboard.press("Escape");
  assert.equal(await p.locator(".profile[open]").count(), 0);
  await p.locator(".profile summary").click();
  await p.getByRole("button", { name: "Switch Care Group" }).click();
  await p.getByRole("button", { name: "Our family · Care Admin" }).click();
  await sync();
  await p.getByRole("heading", { name: "Today", exact: true }).waitFor();
  await p.getByRole("link", { name: "Today", exact: true }).click();
  await context.setOffline(true);
  await p.getByText("Offline", { exact: true }).waitFor();
  assert.ok(await p.getByRole("button", { name: "I’ll handle this" }).isDisabled());
  await context.setOffline(false);
  await sync();
  failWorkspace = true;
  await p.evaluate(() => window.dispatchEvent(new Event("focus")));
  await p.getByRole("alert").filter({ hasText: "Workspace temporarily unavailable" }).waitFor();
  assert.ok(await p.getByRole("button", { name: "I’ll handle this" }).isDisabled());
  failWorkspace = false;
  await p.getByRole("button", { name: "Refresh", exact: true }).click();
  await sync();
  await p.setViewportSize({ width: 320, height: 568 });
  await p.getByRole("button", { name: "I’ll handle this" }).click();
  await p.getByRole("button", { name: /Amlodipine/ }).click();
  await p.keyboard.press("Escape");
  assert.equal(await p.getByRole("dialog").count(), 0);
  await p.getByRole("button", { name: /Amlodipine/ }).click();
  await p.getByRole("button", { name: "Request handoff" }).click();
  await p.getByRole("button", { name: "Send handoff request" }).click();
  assert.equal(calls.includes("request"), false);
  await p.getByLabel("I confirm this dose has not been administered").check();
  await p.getByRole("button", { name: "Send handoff request" }).click();
  await p.getByRole("dialog").getByText(/Handoff pending/).waitFor();
  assert.equal(state.doses[0].owner_id, user);
  // Exercise the receiving caregiver's screen with a pending incoming handoff.
  Object.assign(state.doses[0], { owner_id: teammate, handoff_to: user });
  state.groups[0].role = "caregiver";
  state.members[0].role = "caregiver";
  await p.evaluate(() => window.dispatchEvent(new Event("focus")));
  await p.getByRole("button", { name: "Accept handoff" }).click();
  await p.getByRole("button", { name: "Record as given" }).click();
  assert.ok(await p.getByRole("dialog").evaluate(el => el.scrollWidth <= el.clientWidth));
  await p.getByRole("button", { name: "Confirm as given" }).click();
  await p.getByText(/Administered /).waitFor();
  assert.ok(calls.includes("given"));
  await p.getByRole("button", { name: "Close", exact: true }).click();
  await p.getByRole("link", { name: "Medications" }).click();
  assert.equal(await p.getByRole("button", { name: "Add medication" }).count(), 0);
  await p.getByRole("link", { name: "Family" }).click();
  assert.equal(await p.getByRole("button", { name: "Edit profile" }).count(), 0);
  assert.equal(await p.getByRole("button", { name: "Generate invitation" }).count(), 0);
  await p.locator(".profile summary").click();
  await p.getByRole("combobox", { name: "Language" }).selectOption("tl");
  await p.getByRole("button", { name: "Maikling gabay" }).click();
  await p.locator(".driver-popover-title").filter({ hasText: "Maligayang pagdating sa BantayDose" }).waitFor();
  for (let step = 0; step < 4; step++) {
    await p.getByRole("button", { name: "Susunod", exact: true }).click();
  }
  await p.getByRole("button", { name: "Tapos na" }).click();
  await p.locator(".driver-popover").waitFor({ state: "detached" });
  await p.getByRole("link", { name: "Mga gamot" }).click();
  await p.getByRole("heading", { name: "Mga gamot", exact: true }).waitFor();
  await p.getByRole("heading", { name: /Amlodipine/ }).waitFor();
  await fits("Tagalog medications on a phone");
  console.log("PASS English/Tagalog persistence, draft preservation, optional tour, skip and replay");
  assert.deepEqual(pageErrors, []);
  console.log(
    "PASS registration, invitations, keyboard navigation, cancelled edits, sync recovery, handoffs, administration and caregiver permissions with isolated browser fixtures",
  );
} finally {
  await browser.close();
}
