import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { tmpdir } from "node:os";
import { join } from "node:path";

const url = process.env.TEST_APP_URL || "http://localhost:3000";
const browser = await chromium.launch({
  channel: process.env.CHROME_PATH ? undefined : "chrome",
  executablePath: process.env.CHROME_PATH || undefined,
  headless:true,
});
const pages = [];
async function widthCheck(page) {
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const nav = page.getByRole("navigation").filter({visible:true});
  assert.equal(await nav.count(),1);
}
async function login(name,width) {
  const context = await browser.newContext({viewport:{width,height:850}});
  const p = await context.newPage();
  pages.push(p);
  await p.goto(url);
  assert.equal(await p.getByText("Lola Rosa",{exact:true}).count(),0);
  await p.getByRole("button",{name:"Sign in as "+name}).click();
  await p.getByText("Live sync",{exact:true}).waitFor({timeout:35000});
  await widthCheck(p);
  await p.screenshot({path:join(tmpdir(),"bantaydose-"+width+".png"),fullPage:true});
  console.log("PASS "+width+"px authenticated Today, household membership and live subscription ("+name+")");
  return p;
}
try {
  const [ana,nico] = await Promise.all([login("Ana",360),login("Nico",1280)]);
  for (const p of [ana,nico]) {
    await p.getByRole("link",{name:"History",exact:true}).click();
    await p.getByRole("heading",{name:"Dose activity"}).waitFor();
    await widthCheck(p);
    await p.getByRole("link",{name:"Family",exact:true}).click();
    await p.getByRole("heading",{name:"Family caregivers"}).waitFor();
    await widthCheck(p);
    const task=p.getByRole("button",{name:/Atorvastatin/});
    if (await task.count()) {
      await task.click();
      await p.getByRole("dialog").waitFor();
      await p.keyboard.press("Escape");
    }
    await p.getByRole("link",{name:"Today",exact:true}).click();
    await p.getByRole("heading",{name:"Medication schedule"}).waitFor();
  }
  console.log("PASS both navigation layouts, History and Family task details");
  if (process.env.TEST_HANDOFF !== "1") {
    console.log("Read-only browser checks complete. Set TEST_HANDOFF=1 for the seeded demo race.");
  } else {
    // The example has one unclaimed due dose. The race scenario has three,
    // with the 8 AM dose first. Both scenarios are deliberately fictional.
    const row = ana.locator(".schedule-row").filter({has:ana.getByRole("button",{name:"I’ll handle this"})}).first();
    const med = await row.locator(".medication-name").innerText({timeout:5000});
    const doseRow = p => p.locator(".schedule-row").filter({has:p.getByText(med,{exact:true})});
    await Promise.all([ana,nico].map(p => doseRow(p).getByRole("button",{name:"I’ll handle this"}).click({timeout:6000})));
    await Promise.all([ana,nico].map(p => doseRow(p).getByText(/is handling this/).waitFor({timeout:8000})));
    const label = await doseRow(ana).locator(".dose-status").innerText();
    assert.equal(label,await doseRow(nico).locator(".dose-status").innerText());
    const [winner,other] = label.includes("Ana") ? [ana,nico] : [nico,ana];
    const details = p => doseRow(p).getByRole("button",{name:new RegExp("^View ")});
    await Promise.all([details(winner).click(),details(other).click()]);
    assert.equal(await other.getByRole("button",{name:"Record as given"}).count(),0);
    console.log("PASS two authenticated sessions converge on a single owner and only the owner sees confirmation");
    await other.context().setOffline(true);
    await other.keyboard.press("Escape");
    await other.getByText("Offline",{exact:true}).waitFor();
    await winner.getByRole("button",{name:"Record as given"}).click();
    await winner.getByRole("button",{name:"Cancel",exact:true}).click();
    await winner.getByRole("button",{name:"Record as given"}).click();
    await winner.getByRole("button",{name:"Confirm as given"}).click();
    await winner.getByRole("dialog").getByText(/recorded this as given at/).waitFor();
    await other.context().setOffline(false);
    await other.getByText("Live sync",{exact:true}).waitFor({timeout:35000});
    await doseRow(other).getByText(/Recorded by/).waitFor();
    assert.equal(await doseRow(winner).locator(".dose-status").innerText(),await doseRow(other).locator(".dose-status").innerText());
    console.log("PASS cancel preserves ownership, confirmation saved and reconnect restores server state");
    await winner.keyboard.press("Escape");
    for (const p of [winner,other]) {
      await p.getByRole("link",{name:"History",exact:true}).click();
      const history = p.locator(".activity-list button").filter({hasText:med});
      assert.equal(await history.count(),2);
      await history.first().click();
      assert.equal(await p.locator(".timeline li").count(),2);
      await p.keyboard.press("Escape");
    }
    console.log("PASS matching claim and confirmation timeline on both devices");
  }
  // Exercise boundary states without changing the real household membership
  // or deleting the family's schedule. Auth remains a real Supabase session.
  const snapshotRoute = "**/rest/v1/rpc/care_snapshot";
  await ana.route(snapshotRoute, route => route.fulfill({json:null}));
  await ana.reload();
  await ana.getByRole("heading",{name:"No family linked"}).waitFor();
  assert.equal(await ana.getByText("Lola Rosa",{exact:true}).count(),0);
  await ana.unroute(snapshotRoute);
  await ana.route(snapshotRoute, route => route.abort("failed"));
  await ana.reload();
  await ana.getByRole("heading",{name:"Schedule unavailable"}).waitFor();
  await ana.unroute(snapshotRoute);
  await ana.route(snapshotRoute, async route => {
    const response = await route.fetch();
    const snapshot = await response.json();
    await route.fulfill({response,json:{...snapshot,doses:[],events:[]}});
  });
  await ana.getByRole("button",{name:"Retry",exact:true}).click();
  await ana.getByRole("link",{name:"Today",exact:true}).click();
  await ana.getByText("No doses scheduled today",{exact:true}).waitFor();
  await ana.unroute(snapshotRoute);
  console.log("PASS unlinked, failed-read, retry and empty-day UI with controlled snapshot responses");
  // Simulate an interrupted write response and hold the reconciliation read.
  // The real backend receives no mutation during this fault-injection check.
  let release;
  const delayedRead = new Promise(resolve => { release = resolve; });
  let interrupted = false;
  await ana.route(snapshotRoute, async route => {
    const response = await route.fetch();
    const snapshot = await response.json();
    const dose = snapshot.doses[0];
    if (interrupted) await delayedRead;
    dose.owner_id = interrupted ? snapshot.members.find(m => m.name === "Nico").user_id : null;
    dose.recorded_at = null;
    snapshot.now = dose.scheduled_at;
    await route.fulfill({response,json:snapshot});
  });
  await ana.route("**/rest/v1/rpc/dose_handoff", async route => {
    interrupted = true;
    await route.abort("timedout");
  });
  await ana.reload();
  const simulatedRow = ana.locator(".schedule-row").first();
  const claim = simulatedRow.getByRole("button",{name:"I’ll handle this"});
  await ana.getByText("Live sync",{exact:true}).waitFor();
  await ana.context().setOffline(true);
  await ana.getByText("Offline",{exact:true}).waitFor();
  assert.equal(await claim.isDisabled(),true);
  await ana.context().setOffline(false);
  await ana.getByText("Live sync",{exact:true}).waitFor();
  await claim.click();
  await ana.getByText(/response was interrupted/).waitFor();
  assert.equal(await claim.isDisabled(),true);
  release();
  await simulatedRow.getByText("Nico is handling this").waitFor();
  assert.equal(await claim.count(),0);
  console.log("PASS offline writes disabled and interrupted write reconciled before retry");
  for (const p of pages) {
    await p.getByLabel(/Account menu for/).click();
    await p.getByRole("button",{name:"Sign out",exact:true}).click();
    await p.getByRole("heading",{name:"Caregiver sign-in"}).waitFor();
  }
  console.log("PASS account menu and sign-out");
} finally { await browser.close(); }
