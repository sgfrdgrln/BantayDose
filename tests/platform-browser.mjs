import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { randomUUID } from "node:crypto";
const browser = await chromium.launch({ channel: "chrome", headless: true });
const home = new URL("/", process.env.TEST_APP_URL || "http://localhost:3000");
const url = new URL("/app", home).href;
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
  schedule_changes: [],
  assignments: [],
  requests: [],
  preferences: [],
  invitations: [],
  notifications: [],
  now,
};
function recordMedicationAdded(id, details) {
  const activity = {
    id: state.schedule_changes.length + 1, action: "medication", actor: user, created_at: now,
    details: {
      patient_id: patient, version_id: id, medication_name: details.name,
      updated: { name: details.name, details }, effective_on: details.start,
    },
  };
  state.schedule_changes.unshift(activity);
  state.notifications.push({
    id: state.notifications.length + 1, message: "Medication schedule changed",
    is_read: false, patient_id: patient, schedule_activity_id: activity.id,
  });
}
const calls = [];
const pageErrors = [];
let failWorkspace = false;
let slowProfile = false;
let delayedProfiles = 0;
try {
  const context = await browser.newContext({
    viewport: { width: 360, height: 820 },
  });
  let predictionRequests = 0;
  await context.route("**/api/ml/predict", (route) => {
    predictionRequests++;
    return route.fulfill({ json: { prediction: 0, unconfirmed_probability: 0.15 } });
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
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/signup")) {
      signupRequests++;
      signupMetadata = route.request().postDataJSON().data;
    }
    if (path.endsWith("/user") && route.request().method() === "PUT") {
      signupMetadata = { ...signupMetadata, ...route.request().postDataJSON().data };
    }
    const identity = {
      id: user,
      email: "tester@example.invalid",
      aud: "authenticated",
      role: "authenticated",
      app_metadata: {},
      user_metadata: signupMetadata,
    };
    if (path.endsWith("/user")) return route.fulfill({ json: identity });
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
    if (path.endsWith("care_profiles")) {
      if (slowProfile) {
        delayedProfiles++;
        await new Promise((resolve) => setTimeout(resolve, 4500));
        return route.fulfill({ status: 503, json: { message: "Profile temporarily unavailable." } }).catch(() => {});
      }
      return route.fulfill({ json: { last_group: group, full_name: state.members[0]?.name ?? "Sam" } });
    }
    if (path.endsWith("rename_care_profile")) {
      state.members[0].name = route.request().postDataJSON().full_name_input;
      return route.fulfill({ json: {} });
    }
    if (path.endsWith("cancel_empty_care_group_setup")) {
      assert.equal(route.request().postDataJSON().g, group);
      assert.equal(state.groups[0].setup_step, 2);
      calls.push("cancel_setup");
      state.groups = [];
      state.members = [];
      return route.fulfill({ json: { id: group } });
    }
    if (!path.endsWith("care_action")) return route.fulfill({ json: {} });
    const { op, x } = route.request().postDataJSON();
    calls.push(op);
    let result = {};
    if (op === "join") {
      if (x.code === "a".repeat(32)) {
        return route.fulfill({ json: { error: "Invitation invalid, used or expired" } });
      }
      assert.equal(x.code, "0074");
      state.requests = [{ id: randomUUID(), user_id: user, household_id: group, state: "pending" }];
      result = { id: group };
    }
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
      ];
      result = { id: group };
    }
    if (op === "patient") {
      if (route.request().postDataJSON().p) {
        if (x.name === "Rejected patient name")
          return route.fulfill({ status: 400, json: { message: "Could not save the patient profile." } });
        Object.assign(state.patients[0], { name: x.name, details: x });
        return route.fulfill({ json: { id: patient } });
      }
      state.members.push({ user_id: teammate, name: "Alex", role: "caregiver", active: true });
      state.assignments = [{ user_id: teammate, patient_id: patient }];
      state.patients = [
        { id: patient, name: x.name, details: x, archived: false },
      ];
      state.groups[0].setup_step = 3;
      result = { id: patient };
    }
    if (op === "settings") state.groups[0].name = x.name;
    if (op === "decline") state.requests.find((request) => request.id === x.id).state = "declined";
    if (op === "medication") {
      if (x.id) {
        const existing = state.medications.find((item) => item.id === x.id);
        assert.ok(existing);
        assert.ok(x.effective_on);
        assert.equal(x.change_reason, "Updated prescription schedule");
        existing.series_id ??= randomUUID();
        const id = randomUUID();
        const previous = { name: existing.name, details: structuredClone(existing.details) };
        existing.superseded_at = new Date(`${x.effective_on}T00:00:00+08:00`).toISOString();
        state.medications.push({ ...existing, id, name: x.name, details: x, superseded_at: null, effective_on: x.effective_on });
        state.schedule_changes.unshift({
          id: state.schedule_changes.length + 1,
          household_id: group,
          actor: user,
          action: "schedule_revision",
          subject: id,
          created_at: new Date().toISOString(),
          details: {
            patient_id: patient,
            version_id: id,
            previous_version_id: existing.id,
            medication_name: x.name,
            previous,
            updated: { name: x.name, details: structuredClone(x) },
            effective_on: x.effective_on,
            modified_at: new Date().toISOString(),
            actor_id: user,
            reason: x.change_reason,
          },
        });
        return route.fulfill({ json: { id } });
      }
      if (state.medications.length) {
        const id = randomUUID();
        state.medications.push({
          id,
          name: x.name,
          patient_id: patient,
          details: x,
          stopped: false,
        });
        recordMedicationAdded(id, x);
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
      recordMedicationAdded(med, x);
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
      state.invitations = [{ id: randomUUID(), code: randomUUID().replaceAll("-", ""), short_code: "0074", state: "open", expires_at: new Date(Date.now() + 1800000).toISOString() }];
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
  await p.goto(home.href);
  await p.getByRole("heading", { name: "One clear medication schedule for your family." }).waitFor();
  await fits("Landing page at 360px");
  await p.setViewportSize({ width: 320, height: 820 });
  await p.locator("header select").selectOption("tl");
  await p.getByRole("heading", { name: "Isang malinaw na iskedyul ng gamot para sa pamilya." }).waitFor();
  await fits("Tagalog landing page at 320px");
  await p.locator("header select").selectOption("en");
  await p.setViewportSize({ width: 360, height: 820 });
  const demoVideo = p.locator("video");
  assert.equal(await demoVideo.locator("source").getAttribute("src"), "/BantayDose.mp4");
  assert.equal(await demoVideo.evaluate((video) => video.autoplay), false);
  await p.getByRole("link", { name: "Get started", exact: true }).click();
  await p.getByRole("heading", { name: "Create your account" }).waitFor();
  assert.equal(new URL(p.url()).pathname, "/app");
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
  await p.locator(".success-toast").getByText("Your account was created.", { exact: true }).waitFor();
  const sync = () =>
    p.getByText("Up to date", { exact: true }).waitFor({ timeout: 18000 });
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
  await p.goto(new URL("/?invite=" + "a".repeat(32), url).href);
  await p.getByText("Invitation ready. Send your request for the Care Admin to approve.").waitFor();
  assert.equal(new URL(p.url()).pathname, "/app");
  await p.getByRole("button", {name:"Request membership"}).click();
  await p.getByRole("alert").filter({hasText:"Invitation invalid, used or expired"}).waitFor();
  await p.getByRole("button", {name:"Enter a code instead"}).click();
  const joinCode = p.getByLabel("4-digit invitation code");
  await joinCode.fill("123");
  assert.equal(await joinCode.evaluate(el => el.checkValidity()), false);
  await joinCode.fill("0074");
  assert.equal(await joinCode.evaluate(el => el.checkValidity()), true);
  await p.getByRole("button", {name:"Request membership"}).click();
  await p.getByText(/Membership request · pending/i).waitFor();
  assert.equal(await p.locator(".driver-popover").count(), 0);
  await p.evaluate((id) => localStorage.removeItem("care-request-" + id), user);
  await p.getByLabel("Care group name").fill("Mistaken group");
  const timeZone = p.getByRole("combobox", { name: "Time zone", exact: true });
  assert.equal(await timeZone.inputValue(), "Asia/Manila");
  assert.ok(await timeZone.locator("option").count() > 20);
  await timeZone.selectOption("Asia/Tokyo");
  await p.getByRole("button", { name: "Create care group", exact: true }).click();
  await sync();
  assert.equal(state.groups[0].timezone, "Asia/Tokyo");
  await p.getByRole("button", { name: "Cancel setup", exact: true }).click();
  const cancelSetup = p.getByRole("dialog", { name: "Cancel setup" });
  await cancelSetup.getByRole("button", { name: "Cancel", exact: true }).click();
  assert.ok(!calls.includes("cancel_setup"));
  await p.getByRole("button", { name: "Cancel setup", exact: true }).click();
  await cancelSetup.getByRole("button", { name: "Cancel setup", exact: true }).click();
  await p.getByRole("status").filter({ hasText: "Care group setup cancelled." }).waitFor();
  await p.getByRole("button", { name: "Dismiss notification" }).click();
  await sync();
  assert.equal(await p.getByRole("button", { name: "Resume setup for Mistaken group" }).count(), 0);
  await p.getByLabel("Care group name").fill("Our family");
  assert.equal(await timeZone.inputValue(), "Asia/Manila");
  await p
    .getByRole("button", { name: "Create care group", exact: true })
    .click();
  await sync();
  await p.getByRole("heading", { name: "Who are you caring for?" }).waitFor();
  await fits("Patient setup");
  await p.getByText("Step 2 of 4", { exact: true }).waitFor();
  await p.getByRole("button", { name: "Back to care group details" }).click();
  await p.getByRole("heading", { name: "Care group details" }).waitFor();
  assert.equal(await p.getByLabel("Care group name").inputValue(), "Our family");
  await p.getByLabel("Care group name").fill("Discard this change");
  await p.getByRole("button", { name: "Cancel changes", exact: true }).click();
  assert.equal(state.groups[0].name, "Our family");
  await p.getByRole("button", { name: "Back to care group details" }).click();
  await p.getByLabel("Care group name").fill("Our family care");
  await p.getByRole("button", { name: "Save and continue to patient setup" }).click();
  await p.getByRole("heading", { name: "Who are you caring for?" }).waitFor();
  assert.equal(state.groups[0].name, "Our family care");
  await p.evaluate((id) => localStorage.removeItem("care-request-" + id), user);
  await p.getByRole("button", { name: "Finish setup later" }).click();
  await p.getByRole("button", { name: "Resume setup for Our family care" }).waitFor();
  await p.reload();
  await sync();
  await p.getByRole("button", { name: "Resume setup for Our family care" }).click();
  await p.getByRole("heading", { name: "Who are you caring for?" }).waitFor();
  assert.equal(state.groups.length, 1);
  assert.equal(calls.filter((op) => op === "create").length, 2);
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
  await p.getByText("Photo or avatar (optional)", { exact: true }).click();
  const patientAvatars = p.getByRole("group", { name: /Choose a patient avatar/ });
  assert.equal(await patientAvatars.getByRole("radio").count(), 6);
  const patientPhoto = p.getByLabel("Upload Photo (optional)");
  await patientPhoto.setInputFiles("public/avatars/girl.webp");
  await patientAvatars.getByRole("radio", { name: "Older woman" }).check();
  assert.equal(await patientPhoto.evaluate(el => el.files.length), 0);
  await fits("Patient avatar picker");
  const next = p.getByRole("button", { name: "Continue to Medications" });
  await next.click();
  assert.ok(!calls.includes("patient"));
  await p.getByLabel("I confirm that I have permission").check();
  await next.click();
  await p.locator(".success-toast").getByText("Patient profile added.", { exact: true }).waitFor();
  await p.getByRole("button", { name: "Dismiss notification" }).click();
  await p.getByLabel("Search medication").fill("diphenhydramine 12.5");
  assert.equal(await p.getByRole("button", { name: "Cancel setup", exact: true }).count(), 0);
  assert.match(state.patients[0].details.picture, /^data:image\/webp;base64,/);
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
    await p.getByLabel("Dose quantity").inputValue(),
    "",
  );
  assert.ok(
    await p
      .getByRole("button", { name: "Continue to schedule" })
      .isDisabled(),
  );
  await p.getByLabel("I verified the name").check();
  await p.getByRole("button", { name: "Continue to schedule" }).click();
  await p.locator(".med-schedule-summary").getByText("Amlodipine", { exact: true }).waitFor();
  assert.equal(await p.getByLabel("Prescribed dose unit").inputValue(), "tablet");
  assert.deepEqual(await p.getByLabel("Prescribed dose unit").locator("option").allTextContents(), ["Tablet"]);
  await p.getByLabel("Dose quantity").fill("0");
  await p.getByLabel("Specific days of the week").check();
  await p.getByLabel("Mon", { exact: true }).check();
  await p.getByLabel("Administration time 1").fill("08:00");
  await p.getByRole("button", { name: "Add Time" }).click();
  await p.getByLabel("Administration time 2").fill("19:00");
  assert.equal(await p.getByLabel("End date").count(), 0);
  await p.getByRole("button", { name: "Review medication and schedule" }).click();
  await p.getByRole("alert").filter({ hasText: "Enter a prescribed quantity greater than zero." }).waitFor();
  await p.getByLabel("Dose quantity").fill("1/0");
  await p.getByRole("button", { name: "Review medication and schedule" }).click();
  await p.getByRole("alert").filter({ hasText: "Enter a prescribed quantity greater than zero." }).waitFor();
  await p.getByLabel("Dose quantity").fill("1/2");
  await p.getByRole("button", { name: "Review medication and schedule" }).click();
  await p.locator(".med-review").getByText("1/2 tablet", { exact: true }).waitFor();
  await p.locator(".med-review").getByText("8:00 AM, 7:00 PM · Manila time", { exact: true }).waitFor();
  await p.locator(".med-review").getByText("On", { exact: true }).waitFor();
  await fits("Medication review on a phone");
  assert.equal(calls.includes("medication"), false);
  assert.equal(await p.getByText("Medication added. Schedule saved.").count(), 0);
  await p.getByRole("button", { name: "Back to schedule" }).click();
  assert.equal(await p.getByLabel("Administration time 2").inputValue(), "19:00");
  assert.equal(await p.getByLabel("Prescribed dose unit").inputValue(), "tablet");
  assert.equal(await p.getByLabel("Dose quantity").inputValue(), "1/2");
  assert.equal(await p.getByLabel("Mon", { exact: true }).isChecked(), true);
  await p.getByRole("button", { name: "Back to medication details" }).click();
  assert.equal(await p.getByLabel("I verified the name").isChecked(), true);
  await p.getByRole("button", { name: "Continue to schedule" }).click();
  await p.getByRole("button", { name: "Review medication and schedule" }).click();
  await p.getByRole("button", { name: "Confirm and save medication" }).click();
  await p.getByRole("status").filter({ hasText: "Medication added. Schedule saved." }).waitFor();
  await p.getByRole("button", { name: "Dismiss notification" }).click();
  assert.equal(await p.getByText("Medication added. Schedule saved.").count(), 0);
  await p.getByLabel("Search medication").fill("lookup failure");
  assert.equal(state.medications[0].details.dosage, "1/2 tablet");
  await p.getByRole("button", { name: "Try again", exact: true }).waitFor();
  await p.getByRole("button", { name: "Enter medication manually" }).click();
  await p.getByLabel("Medication name").fill("Manual medication");
  await p.getByLabel("Medication strength").fill("Package strength");
  await p.getByLabel("Pharmaceutical form").fill("Capsule");
  await p.getByLabel("I verified the name").check();
  await p.getByLabel("Pharmaceutical form").fill("Drops");
  assert.equal(await p.getByLabel("I verified the name").isChecked(), false);
  await p.getByLabel("I verified the name").check();
  await p.getByRole("button", { name: "Continue to schedule" }).click();
  assert.equal(await p.getByLabel("Prescribed dose unit").inputValue(), "");
  await p.getByLabel("Prescribed dose unit").selectOption("mL");
  await p.getByLabel("Dose quantity").fill("0.5");
  await p.getByLabel("Administration time 1").fill("08:00");
  await p.getByLabel("Custom interval").check();
  await p.getByLabel("Repeat every (days)").fill("2");
  await p.getByLabel("Ongoing Medication").uncheck();
  await p
    .getByLabel("End date")
    .fill(await p.getByLabel("Start date").inputValue());
  await p.getByText("Additional Options", { exact: true }).click();
  await p.getByLabel("Upcoming and overdue reminders").uncheck();
  await p.getByRole("button", { name: "Review medication and schedule" }).click();
  await p.locator(".med-review").getByText("Off", { exact: true }).waitFor();
  await p.getByRole("button", { name: "Confirm and save medication" }).click();
  await p.getByText("Manual medication · 0.5 mL").waitFor();
  await p.getByRole("button", { name: "Continue to invitations" }).click();
  await p.getByText("Step 4 of 4", { exact: true }).waitFor();
  await p.getByRole("button", { name: "Generate invitation" }).click();
  await p.locator(".invite-card input[readonly]").waitFor();
  assert.equal(await p.getByLabel("4-digit invitation code").inputValue(), "0074");
  assert.equal(await p.locator(".invite-card svg").count(), 1);
  await p.getByRole("button", { name: "Skip for now" }).click();
  await sync();
  slowProfile = true;
  await p.evaluate((id) => localStorage.removeItem("care-request-" + id), user);
  await p.reload();
  await sync();
  await p.getByRole("heading", { name: "Today", exact: true }).waitFor();
  slowProfile = false;
  assert.ok(delayedProfiles > 0, "Workspace opened after a stalled profile lookup");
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
  await p.waitForURL("**/app#family");
  await p.reload();
  await sync();
  await p.getByRole("heading", { name: "Family", exact: true }).waitFor();
  await p.locator('.patient-portrait[src^="data:image/webp;base64,"]').waitFor();
  const layout = p.getByRole("group", { name: "Family layout" });
  await layout.getByRole("button", { name: "Tabbed view" }).click();
  const familyTabs = p.getByRole("tablist", { name: "Family sections" });
  const overview = familyTabs.getByRole("tab", { name: "Overview", exact: true });
  await overview.focus();
  await p.keyboard.press("ArrowRight");
  await p.getByRole("tabpanel", { name: "Caregivers" }).waitFor();
  assert.equal(await p.getByRole("heading", { name: "Patient profile" }).count(), 0);
  await p.keyboard.press("End");
  await p.getByRole("tabpanel", { name: "Requests" }).waitFor();
  const pendingRequest = state.requests[0];
  Object.assign(pendingRequest, {
    user_id: teammate, name: "Alex Mercado", avatar_id: "man", created_at: "2026-12-28T06:50:00Z",
  });
  state.notifications.push({
    id: state.notifications.length + 1, message: "Caregiver approval requested",
    is_read: false, request_id: pendingRequest.id,
  });
  await p.reload();
  await sync();
  const alerts = p.getByRole("button", { name: /^Alerts,/ });
  await alerts.click();
  await p.locator(".notification-row").filter({ hasText: "Alex Mercado" })
    .getByRole("button", { name: "Open request", exact: true }).click();
  await p.getByRole("heading", { name: "Membership requests", exact: true }).waitFor();
  await p.locator(".membership-request").getByText("Alex Mercado", { exact: true }).waitFor();
  await p.getByRole("button", { name: "Back to alerts" }).click();
  await p.getByRole("button", { name: "Back", exact: true }).click();
  await p.getByRole("tab", { name: "Requests", exact: true }).click();
  const requestRow = p.locator(".membership-request").filter({ hasText: "Alex Mercado" });
  await requestRow.locator('img[src="/avatars/man.webp"]').waitFor();
  await requestRow.locator('time[datetime="2026-12-28T06:50:00Z"]').filter({ hasText: "2:50 PM" }).waitFor();
  const decline = requestRow.getByRole("button", { name: "Decline" });
  assert.match(await decline.getAttribute("class"), /destructive/);
  await decline.click();
  const confirmDecline = p.getByRole("dialog", { name: "Decline" }).getByRole("button", { name: "Decline" });
  assert.match(await confirmDecline.getAttribute("class"), /danger/);
  await confirmDecline.click();
  await requestRow.waitFor({ state: "detached" });
  assert.equal(pendingRequest.state, "declined");
  await p.locator(".success-toast").getByText("Membership request declined.").waitFor();
  await p.getByRole("button", { name: "Dismiss notification" }).click();
  await p.getByRole("tab", { name: "Requests", exact: true }).focus();
  await p.keyboard.press("Home");
  await p.getByRole("tabpanel", { name: "Overview" }).waitFor();
  await p.setViewportSize({ width: 320, height: 800 });
  await fits("Tabbed Family at 320px");
  await p.reload();
  await sync();
  assert.equal(await layout.getByRole("button", { name: "Tabbed view" }).getAttribute("aria-pressed"), "true");
  await layout.getByRole("button", { name: "All sections" }).click();
  await p.getByRole("heading", { name: "Membership requests" }).waitFor();
  await layout.getByRole("button", { name: "Tabbed view" }).click();
  await p.getByRole("button", { name: "Edit profile" }).click();
  await p.getByLabel("Full Name *").fill("Unsaved edit");
  await p.getByRole("button", { name: "Cancel patient changes" }).click();
  assert.equal(state.patients[0].name, "Patient One");
  await p.getByRole("button", { name: "Edit profile" }).click();
  await p.getByLabel("Full Name *").fill("Rejected patient name");
  await p.getByLabel("I confirm that I have permission").check();
  await p.getByRole("button", { name: "Save patient", exact: true }).click();
  await p.getByRole("alert").filter({ hasText: "Could not save the patient profile." }).waitFor();
  assert.equal(await p.locator(".success-toast").count(), 0);
  await p.getByLabel("Full Name *").fill("Patient One Updated");
  await p.getByRole("button", { name: "Save patient", exact: true }).click();
  await p.locator(".success-toast").getByText("Patient profile updated.", { exact: true }).waitFor();
  await p.getByRole("button", { name: "Dismiss notification" }).click();
  await p.getByRole("link", { name: "Medications" }).click();
  await p.getByText("8:00 AM, 7:00 PM · Manila time", { exact: true }).waitFor();
  await p.getByRole("button", { name: "Discontinue", exact: true }).first().click();
  const discontinueDialog = p.getByRole("dialog", { name: "Discontinue" });
  await discontinueDialog.getByText("Discontinue this schedule? Earlier records are preserved.").waitFor();
  await discontinueDialog.getByRole("button", { name: "Cancel", exact: true }).click();
  assert.equal(calls.includes("stop"), false);
  await p.getByRole("button", { name: "Add medication" }).click();
  await p.getByRole("button", { name: "Cancel medication changes" }).click();
  assert.equal(state.medications.length, 2);
  await p.getByRole("article").filter({ has: p.getByRole("heading", { name: /Manual medication/ }) })
    .getByRole("button", { name: "Edit schedule", exact: true }).click();
  assert.ok(await p.getByLabel("Medication strength").isVisible());
  assert.equal(await p.getByLabel("Dose quantity").inputValue(), "0.5");
  assert.equal(await p.getByLabel("Prescribed dose unit").inputValue(), "mL");
  assert.equal(await p.getByRole("list", { name: "Medication setup progress" }).count(), 0);
  assert.equal(await p.getByLabel("Start date", { exact: true }).getAttribute("readonly"), "");
  assert.equal(await p.getByRole("radio", { name: /^Tomorrow/ }).isChecked(), true);
  await p.getByLabel("Reason for change").fill("Updated prescription schedule");
  await p.locator('input[type="time"]').first().fill("09:30");
  await p.getByRole("radio", { name: /^Today ·/ }).check();
  await p.getByRole("button", { name: "Review changes", exact: true }).click();
  const reviewedDoses = p.getByRole("checkbox", { name: "I reviewed affected doses and confirmed when this change should take effect." });
  await reviewedDoses.waitFor();
  await p.getByRole("button", { name: "Confirm schedule update", exact: true }).click();
  assert.equal(state.medications.length, 2);
  await p.getByRole("button", { name: "Back to schedule edits", exact: true }).click();
  assert.equal(await p.getByLabel("Reason for change").inputValue(), "Updated prescription schedule");
  await p.getByRole("radio", { name: /^Tomorrow/ }).check();
  await p.getByRole("button", { name: "Review changes", exact: true }).click();
  await p.getByRole("heading", { name: "Update medication schedule" }).waitFor();
  await p.getByRole("heading", { name: "Current schedule" }).waitFor();
  assert.equal(state.medications.length, 2);
  await p.getByRole("button", { name: "Confirm schedule update", exact: true }).click();
  await p.getByRole("status").filter({ hasText: "Medication schedule updated." }).waitFor();
  await p.getByRole("button", { name: "Dismiss notification" }).click();
  assert.equal(state.medications.length, 3);
  await p.locator(".medication-version-history summary").click();
  await p.getByText("Updated prescription schedule", { exact: false }).waitFor();
  await p.getByRole("link", { name: "History", exact: true }).click();
  await p.getByRole("button", { name: "Schedule changes", exact: true }).click();
  await p.getByText("Medication schedule updated", { exact: true }).waitFor();
  assert.equal(await p.getByText("Medication added", { exact: true }).count(), 2);
  await p.getByText("Effective:", { exact: false }).waitFor();
  await p.getByText("Updated by Sam", { exact: false }).waitFor();
  await p.getByText("Updated prescription schedule", { exact: false }).waitFor();
  await p.getByText(/8:00 AM\s*→\s*9:30 AM/).waitFor();
  await alerts.click();
  await p.locator(".notification-row").filter({ hasText: "Manual medication" })
    .getByRole("button", { name: "View schedule activity" }).click();
  await p.getByRole("heading", { name: "Schedule activity", exact: true }).waitFor();
  await p.locator(".schedule-history-entry").getByText("Medication added", { exact: true }).waitFor();
  assert.equal(await p.locator(".schedule-history-entry").count(), 1);
  await p.getByRole("button", { name: "Back to alerts" }).click();
  await p.getByRole("button", { name: "Back", exact: true }).click();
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
  await p.getByRole("button", { name: "Our family care · Care Admin" }).click();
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
  const originalDoses = state.doses;
  const dateField = p.locator('input[aria-label="Schedule date"]');
  const todayValue = await dateField.inputValue();
  const earlierDose = { ...originalDoses[0], id: randomUUID(), outcome: "given",
    scheduled_at: new Date(Date.parse(state.now) - 86400000).toISOString() };
  const upcomingDose = { ...originalDoses[0], id: randomUUID(),
    scheduled_at: new Date(Date.parse(state.now) + 86400000).toISOString() };
  state.doses = [...originalDoses, earlierDose, upcomingDose];
  await p.evaluate(() => window.dispatchEvent(new Event("focus")));
  await sync();
  await p.getByRole("button", { name: "Previous day", exact: true }).click();
  await p.getByRole("heading", { name: "Daily Schedule", exact: true }).waitFor();
  await p.locator(`time[datetime="${earlierDose.scheduled_at}"]`).waitFor();
  assert.equal(await p.getByRole("link", { name: "Today", exact: true }).getAttribute("aria-current"), "page");
  await fits("Daily Schedule date controls on a phone");
  await p.getByRole("button", { name: "Back to today", exact: true }).click();
  assert.equal(await dateField.inputValue(), todayValue);
  await p.getByRole("button", { name: "Next day", exact: true }).click();
  await p.locator(`time[datetime="${upcomingDose.scheduled_at}"]`).waitFor();
  assert.ok(await p.getByRole("button", { name: "Next day", exact: true }).isDisabled());
  assert.equal(await p.getByRole("button", { name: "Record as given", exact: true }).count(), 0);
  await dateField.fill(todayValue);
  await p.getByRole("heading", { name: "Today", exact: true }).waitFor();
  state.notifications.push({
    id: state.notifications.length + 1, message: "Amlodipine · 14:50 · Due soon",
    is_read: false, patient_id: patient, dose_id: upcomingDose.id,
  });
  await p.evaluate(() => window.dispatchEvent(new Event("focus")));
  await sync();
  await alerts.click();
  await p.locator(".notification-row").filter({ hasText: "2:50 PM" })
    .getByRole("button", { name: "Open dose", exact: true }).click();
  const linkedDose = p.getByRole("dialog", { name: "Dose details" });
  await linkedDose.getByRole("button", { name: "Close", exact: true }).click();
  await p.getByRole("heading", { name: "Daily Schedule", exact: true }).waitFor();
  await p.locator(`time[datetime="${upcomingDose.scheduled_at}"]`).waitFor();
  await p.getByRole("button", { name: "Back to today", exact: true }).click();
  state.doses = [];
  await p.evaluate(() => window.dispatchEvent(new Event("focus")));
  await p.getByText("No doses scheduled today", { exact: true }).waitFor();
  assert.equal(await p.getByRole("progressbar").count(), 0);
  await p.getByRole("link", { name: "View medications", exact: true }).click();
  await p.getByRole("heading", { name: "Medications", exact: true }).waitFor();
  state.doses = [
    ...originalDoses,
    ...["given", "not_given", "given", "not_given", "verify"]
      .map((outcome) => ({ ...originalDoses[0], id: randomUUID(), outcome })),
  ];
  await p.getByRole("link", { name: "Today", exact: true }).click();
  await p.evaluate(() => window.dispatchEvent(new Event("focus")));
  const rows = p.locator(".schedule-row");
  await rows.nth(5).waitFor();
  await p.getByRole("button", { name: "Pending doses", exact: true }).click();
  assert.equal(await rows.count(), 2);
  await p.getByText("Needs verification", { exact: true }).waitFor();
  assert.equal(await p.getByRole("progressbar").getAttribute("max"), "6");
  await fits("Today with a dose filter");
  await p.getByRole("button", { name: "All doses", exact: true }).click();
  await rows.nth(5).waitFor();
  state.doses = originalDoses;
  await p.evaluate(() => window.dispatchEvent(new Event("focus")));
  await p.getByRole("button", { name: "Pending doses", exact: true }).waitFor({ state: "detached" });
  await sync();
  const openDisplayPreferences = async () => {
    await p.locator(".profile summary").click();
    await p.getByRole("button", { name: "My Account", exact: true }).click();
  };
  await openDisplayPreferences();
  const accountName = p.getByLabel("Full name", { exact: true });
  await accountName.fill("Sam Updated");
  await p.getByRole("button", { name: "Save full name" }).click();
  await p.locator(".success-toast").getByText("Your name was updated.", { exact: true }).waitFor();
  await p.getByRole("button", { name: "Dismiss notification" }).click();
  const accountAvatars = p.getByRole("group", { name: /Choose your avatar/ });
  assert.ok(await accountAvatars.getByRole("radio", { name: "Older woman" }).isChecked());
  await accountAvatars.getByRole("radio", { name: "Man", exact: true }).check();
  await p.getByRole("button", { name: "Save avatar", exact: true }).click();
  await p.locator(".success-toast").getByText("Avatar saved.", { exact: true }).waitFor();
  await p.locator('.profile summary img[src="/avatars/man.webp"]').waitFor();
  const insightsSetting = p.getByRole("checkbox", { name: "Show AI report insights" });
  assert.equal(await insightsSetting.isChecked(), true);
  await insightsSetting.uncheck();
  await p.reload();
  await sync();
  await openDisplayPreferences();
  await p.locator('.profile summary img[src="/avatars/man.webp"]').waitFor();
  assert.ok(await accountAvatars.getByRole("radio", { name: "Man", exact: true }).isChecked());
  await accountAvatars.getByRole("button", { name: "Clear selection" }).click();
  await p.getByRole("button", { name: "Remove avatar", exact: true }).click();
  await p.locator(".success-toast").getByText("Avatar removed.", { exact: true }).waitFor();
  assert.equal(await p.locator(".profile summary img").count(), 0);
  await accountAvatars.getByRole("radio", { name: "Older woman" }).check();
  await p.getByRole("button", { name: "Save avatar", exact: true }).click();
  await p.locator('.profile summary img[src="/avatars/older-woman.webp"]').waitFor();
  assert.equal(await insightsSetting.isChecked(), false);
  const predictionRequestsBeforeHiddenDose = predictionRequests;
  await p.getByRole("button", { name: "Back", exact: true }).click();
  await p.getByRole("button", { name: "I’ll handle this" }).click();
  await p.getByRole("button", { name: "Record as given", exact: true }).click();
  await p.getByRole("dialog").getByRole("heading", { name: "Check before recording" }).waitFor();
  assert.equal(await p.locator(".prediction-box").count(), 0);
  assert.equal(predictionRequests, predictionRequestsBeforeHiddenDose);
  await p.getByRole("button", { name: "Close", exact: true }).click();
  assert.equal(calls.includes("given"), false);
  await openDisplayPreferences();
  await insightsSetting.check();
  await p.getByRole("button", { name: "Back", exact: true }).click();
  await p.getByRole("button", { name: /Amlodipine/ }).click();
  await p.getByText("15%", { exact: true }).waitFor();
  assert.ok(predictionRequests > predictionRequestsBeforeHiddenDose);
  const doseDetails = p.getByRole("dialog", { name: "Dose details" });
  const dialogHeading = doseDetails.getByRole("heading", { name: "Dose details" });
  const closeDose = doseDetails.getByRole("button", { name: "Close" });
  for (const width of [320, 1200]) {
    await p.setViewportSize({ width, height: 440 });
    await doseDetails.locator(".dialog-body").evaluate((body) => { body.scrollTop = 0; });
    const headingBefore = await dialogHeading.boundingBox();
    const closeBefore = await closeDose.boundingBox();
    const position = await doseDetails.locator(".dialog-body").evaluate((body) => {
      body.scrollTop = body.scrollHeight;
      return body.scrollTop;
    });
    assert.ok(position > 0);
    assert.deepEqual(await dialogHeading.boundingBox(), headingBefore);
    assert.deepEqual(await closeDose.boundingBox(), closeBefore);
  }
  await p.setViewportSize({ width: 320, height: 568 });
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
  await p.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).click();
  await p.getByRole("button", { name: "Record as given", exact: true }).click();
  assert.ok(await p.getByRole("dialog").evaluate(el => el.scrollWidth <= el.clientWidth));
  await p.getByRole("button", { name: "Confirm as given" }).click();
  await p.getByText(/Administered /).waitFor();
  assert.ok(calls.includes("given"));
  await p.getByRole("button", { name: "Close", exact: true }).click();
  await p.getByRole("link", { name: "Medications" }).click();
  assert.equal(await p.getByRole("button", { name: "Add medication" }).count(), 0);
  await p.getByRole("link", { name: "Family" }).click();
  await p.getByRole("tab", { name: "Overview" }).waitFor();
  assert.equal(await p.getByRole("tab").count(), 2);
  assert.equal(await p.getByRole("button", { name: "Edit profile" }).count(), 0);
  assert.equal(await p.getByRole("button", { name: "Generate invitation" }).count(), 0);
  await p.locator(".profile summary").click();
  await p.getByRole("combobox", { name: "Language" }).selectOption("tl");
  await p.getByRole("button", { name: "Maikling gabay" }).click();
  await p.locator(".driver-popover-title").filter({ hasText: "Maligayang pagdating sa BantayDose" }).waitFor();
  for (let step = 0; step < 7; step++) {
    await p.getByRole("button", { name: "Susunod", exact: true }).click();
    if (step === 0) await p.locator(".driver-popover-description").filter({ hasText: "Bumalik sa ngayon" }).waitFor();
    if (step === 2) await p.locator(".driver-popover-description").filter({ hasText: "pagbabago ng iskedyul" }).waitFor();
    if (step === 4) await p.locator(".driver-popover-description").filter({ hasText: "QR code" }).waitFor();
    if (step === 5) await p.locator(".driver-popover-description").filter({ hasText: "Buksan ang abiso" }).waitFor();
  }
  await p.getByRole("button", { name: "Tapos na" }).click();
  await p.locator(".driver-popover").waitFor({ state: "detached" });
  await p.getByRole("link", { name: "Ngayon", exact: true }).click();
  await p.locator('.dose-status[data-outcome="given"]').filter({ hasText: "Naitala na ang pagbibigay" }).first().waitFor();
  await fits("Tagalog dose status on a phone");
  const selectorBounds = await p.locator(".patient-select select").boundingBox();
  assert.ok(selectorBounds && selectorBounds.width >= 160, "Patient selector has room on a 320px phone");
  await p.setViewportSize({ width: 768, height: 820 });
  await fits("Tagalog tablet header");
  const bellBounds = await p.getByRole("button", { name: /Abiso,/ }).locator("svg").boundingBox();
  assert.ok(bellBounds && bellBounds.width >= 18, "Alerts icon remains visible on a tablet");
  await p.setViewportSize({ width: 320, height: 568 });
  await p.getByRole("link", { name: "Mga gamot" }).click();
  await p.getByRole("heading", { name: "Mga gamot", exact: true }).waitFor();
  await p.getByRole("heading", { name: /Amlodipine/ }).waitFor();
  await fits("Tagalog medications on a phone");
  await p.locator(".profile summary").click();
  await p.getByRole("button", { name: "Mag-sign out", exact: true }).click();
  await p.getByLabel("Email address").fill("tester@example.invalid");
  await p.getByLabel("Password", { exact: true }).fill("test-password");
  await p.getByRole("button", { name: "Mag-sign in", exact: true }).click();
  await p.locator(".success-toast").getByText("Naka-sign in ka na.", { exact: true }).waitFor();
  console.log("PASS English/Tagalog persistence, draft preservation, optional tour, skip and replay");
  assert.deepEqual(pageErrors, []);
  console.log(
    "PASS registration, invitations, keyboard navigation, cancelled edits, sync recovery, handoffs, administration and caregiver permissions with isolated browser fixtures",
  );
} finally {
  await browser.close();
}
