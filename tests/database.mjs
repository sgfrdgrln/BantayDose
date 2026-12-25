import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import EmbeddedPostgres from "embedded-postgres";

// A disposable PostgreSQL instance, with the small portion of the Supabase
// Auth schema consumed by the migration. Independent clients simulate JWT roles.
const directory = await mkdtemp(join(tmpdir(), "bantaydose-pg-"));
const port = Number(process.env.TEST_PG_PORT || 55439);
assert.ok(Number.isInteger(port) && port > 0 && port <= 65535);
const platform = process.platform === "win32" ? "windows" : process.platform;
const { pg_ctl } = await import("@embedded-postgres/" + platform + "-" + process.arch);
function control(args) {
  return new Promise((resolve,reject) => {
    const child = spawn(pg_ctl, ["-D",directory,"-w",...args], {windowsHide:true,stdio:"ignore"});
    child.once("error",reject);
    child.once("exit",code => code === 0 ? resolve() : reject(new Error("pg_ctl exited with " + code)));
  });
}
let started = false;
const database = new EmbeddedPostgres({
  databaseDir: directory, port, persistent: true,
  password: randomUUID(), postgresFlags: ["-c", "wal_level=logical"],
  initdbFlags: ["--encoding=UTF8"], onLog() {},
});
const clients = [];
async function connect(id) {
  const c = database.getPgClient();
  await c.connect();
  clients.push(c);
  if (id) {
    await c.query("set role authenticated");
    await c.query("select set_config('request.jwt.claim.sub', $1, false)", [id]);
  }
  return c;
}
async function scalar(c, sql, args = []) {
  const result = await c.query({ text: sql, values: args, rowMode: "array" });
  return result.rows[0][0];
}
const anaId = "aa000000-0000-4000-8000-000000000001";
const nicoId = "aa000000-0000-4000-8000-000000000002";
const handoff = (c, id, action) => scalar(c, "select public.dose_handoff($1,$2)", [id,action]);
const snapshot = c => scalar(c, "select public.care_snapshot()");
try {
  await database.initialise();
  await control(["-l", join(directory,"server.log"), "-o", "-p " + port + " -c wal_level=logical", "start"]);
  started = true;
  const admin = await connect();
  await admin.query(`
    create role anon; create role authenticated; create role service_role bypassrls; create schema auth; create schema extensions;
    create publication supabase_realtime;
    create function auth.uid() returns uuid language sql stable as
      $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    grant usage on schema auth to authenticated;
    create table auth.users(instance_id uuid,id uuid primary key,aud text,role text,email text unique,
      encrypted_password text,email_confirmed_at timestamptz,raw_app_meta_data jsonb,raw_user_meta_data jsonb,
      created_at timestamptz,updated_at timestamptz,confirmation_token text,recovery_token text,email_change text,email_change_token_new text);
    create table auth.identities(id uuid primary key,user_id uuid references auth.users,provider_id text,identity_data jsonb,
      provider text,last_sign_in_at timestamptz,created_at timestamptz,updated_at timestamptz,unique(provider_id,provider));
  `);
  for (const file of ["supabase/migrations/202612230001_care_schedule.sql","supabase/migrations/202612240001_ml_dataset.sql","supabase/seed.sql"])
    await admin.query(await readFile(file, "utf8"));
  const ana = await connect(anaId), nico = await connect(nicoId);
  const example = await snapshot(ana);
  assert.equal(example.patient,"Lola Rosa");
  assert.equal(example.doses.length,3);
  assert.equal(example.doses.filter(d => d.recorded_at).length,1);
  assert.equal(example.events.length,3);
  assert.deepEqual(example,await snapshot(nico));
  console.log("PASS example schedule, shared history, Manila clock and progress");
  const evening = example.doses[2].id;
  assert.equal(await handoff(ana,evening,"confirm"),false);
  assert.equal((await snapshot(ana)).events.length,3);
  console.log("PASS early confirmation rejected");
  await admin.query("select care_private.reset_demo('race')");
  const morning = (await snapshot(ana)).doses[0].id;
  // Hold the row while both requests arrive, then release them together.
  await admin.query("begin");
  await admin.query("select id from public.doses where id=$1 for update",[morning]);
  const race = Promise.all([handoff(ana,morning,"claim"),handoff(nico,morning,"claim")]);
  let waiters = 0;
  for (let i=0; i<100 && waiters<2; i++) {
    await admin.query("select pg_stat_clear_snapshot()");
    waiters = Number(await scalar(admin,"select count(*) from pg_stat_activity where wait_event_type='Lock' and query like 'select public.dose_handoff%'"));
    if (waiters<2) await new Promise(resolve => setTimeout(resolve, 10));
  }
  await admin.query("commit");
  const winners = await race;
  assert.equal(waiters,2);
  assert.equal(winners.filter(Boolean).length,1);
  const winner = winners[0] ? ana : nico, other = winners[0] ? nico : ana;
  const won = await snapshot(winner);
  assert.equal(won.events.length,1);
  assert.equal(won.doses[0].owner_id,winners[0] ? anaId : nicoId);
  console.log("PASS simultaneous claims produce one owner and one event");
  assert.equal(await handoff(other,morning,"confirm"),false);
  console.log("PASS non-owner confirmation rejected");
  await admin.query("update public.households set demo_clock=demo_clock + interval '10 minutes'");
  const late = await snapshot(other);
  assert.equal(late.doses[0].owner_id,won.doses[0].owner_id);
  assert.equal(late.doses[0].recorded_at,null);
  assert.ok(Date.parse(late.doses[0].scheduled_at)<Date.parse(late.now));
  console.log("PASS overdue claim retains ownership");
  assert.equal(await handoff(winner,morning,"confirm"),true);
  assert.equal(await handoff(winner,morning,"confirm"),false);
  const done = await snapshot(other);
  assert.equal(done.events.filter(e => e.kind==="confirm").length,1);
  assert.deepEqual(done,await snapshot(winner));
  console.log("PASS repeat confirmation produces one event and matching timelines");
  const unrelated = await connect(randomUUID());
  assert.equal(await snapshot(unrelated),null);
  for (const t of ["households","memberships","patients","medications","doses","dose_events"])
    assert.equal(Number(await scalar(unrelated,"select count(*) from public."+t)),0);
  assert.equal(await handoff(unrelated,done.doses[1].id,"claim"),false);
  assert.equal(await handoff(unrelated,morning,"confirm"),false);
  await assert.rejects(unrelated.query("update public.doses set recorded_at=now()"),{code:"42501"});
  await assert.rejects(ana.query("select care_private.reset_demo('race')"),{code:"42501"});
  console.log("PASS unrelated account cannot read or change the household; reset restricted");
  await admin.query(await readFile("tests/synthetic-history.sql","utf8"));
  const dataset = await ana.query("select * from public.ml_dose_dataset where scheduled_datetime < '2026-01-01' order by scheduled_datetime");
  assert.equal(dataset.rowCount,540);
  assert.equal(Number(await scalar(unrelated,"select count(*) from public.ml_dose_dataset")),0);
  assert.equal(Number(await scalar(unrelated,"select count(*) from public.ml_activity")),0);
  for (const row of dataset.rows) {
    const delay = row.confirmation_datetime ? row.confirmation_datetime - row.scheduled_datetime : Infinity;
    assert.equal(row.unconfirmed,Number(delay > 1800000));
    assert.ok(!row.is_claimed || row.claim_datetime <= row.scheduled_datetime);
    assert.equal(row.is_claimed,Boolean(row.caregiver_id));
  }
  await admin.query("update public.households set demo_clock='2025-01-01 00:29:59Z'");
  assert.equal(Number(await scalar(ana,"select count(*) from public.ml_dose_dataset")),0);
  await admin.query("update public.households set demo_clock='2025-01-01 00:30Z'");
  assert.equal(Number(await scalar(ana,"select count(*) from public.ml_dose_dataset")),1);
  console.log("PASS ML labels, observation boundary, claim cutoff and household isolation");
  if (process.argv.includes("--export-synthetic")) {
    const columns = dataset.fields.map(f => f.name);
    const csvCell = value => value == null ? "" : value instanceof Date ? value.toISOString() : String(value);
    const lines = dataset.rows.map(row => columns.map(key => csvCell(row[key])).join(","));
    await writeFile("bantaydose_synthetic_data.csv",[columns.join(","),...lines].join("\n")+"\n");
  }
  for (const file of ["202612240002_care_groups.sql","202612240003_workspace.sql","202612240004_profiles.sql","202612240005_coordination.sql","202612240006_simple_patient_profiles.sql","202612250001_medication_lookup.sql"])
    await admin.query(await readFile("supabase/migrations/"+file,"utf8"));
  const action=(c,op,g=null,p=null,x={})=>scalar(c,"select public.care_action($1,$2,$3,$4)",[op,g,p,x]);
  const view=(c,g)=>scalar(c,"select public.group_workspace($1)",[g]);
  const {id:g}=await action(ana,"create",null,null,{name:"Care team",timezone:"Asia/Manila"});
  assert.equal((await view(ana,g)).groups.find(a=>a.id===g).role,"admin");
  const addPatient=name=>action(ana,"patient",g,null,{name,authorized:"yes"});
  await assert.rejects(action(ana,"patient",g,null,{name:"No authorization"}));
  await assert.rejects(action(ana,"patient",g,null,{name:"   ",authorized:"yes"}));
  const {id:p}=await addPatient("Patient One");
  const {id:privatePatient}=await addPatient("Patient Two");
  await action(ana,"patient",g,p,{name:"Patient One",authorized:"yes",relationship:"Parent",conditions:"ignored",allergies:"ignored"});
  await assert.rejects(action(ana,"continue_medications",g));
  await action(ana,"medication",g,p,{name:"Test medication",strength:"Test strength",dosage:"As directed",form:"Tablet",interval:1,times:["00:00","18:00"],start:"2025-01-01",remind:"yes"});
  assert.equal((await view(ana,g)).groups.find(a=>a.id===g).setup_step,3);
  await action(ana,"continue_medications",g);
  const {code}=await action(ana,"invite",g,p);
  assert.equal((await view(ana,g)).groups.find(a=>a.id===g).setup_step,4);
  await action(nico,"join",null,null,{code});
  assert.equal((await view(nico,g)).patients.length,0);
  await assert.rejects(action(nico,"join",null,null,{code}));
  const request=(await view(ana,g)).requests.find(r=>r.household_id===g);
  await action(ana,"approve",g,null,{id:request.id});
  await action(ana,"finish",g);
  assert.equal((await view(ana,g)).groups.find(a=>a.id===g).setup_step,6);
  await action(nico,"patient_relationship",g,p,{relationship:"Sibling"});
  await assert.rejects(action(nico,"patient_relationship",g,privatePatient,{relationship:"Friend"}));
  await assert.rejects(action(nico,"patient_relationship",g,p,{relationship:"Invalid"}));
  const assigned=await view(nico,g);
  assert.equal(assigned.patients.length,1);
  assert.equal(assigned.patients[0].details.conditions,undefined);
  assert.equal(assigned.patients[0].details.relationship,undefined);
  for(const [id,relationship] of [[anaId,"Parent"],[nicoId,"Sibling"]])
    assert.equal(assigned.assignments.find(a=>a.user_id===id).relationship,relationship);
  console.log("PASS minimal profile, separate authorization, relationship isolation and four-step setup");
  assert.equal(assigned.doses.length,4);
  await assert.rejects(action(nico,"archive",g,p));
  const id=assigned.doses[0].id;
  const race2=await Promise.allSettled([action(ana,"claim",g,p,{id}),action(nico,"claim",g,p,{id})]);
  assert.equal(race2.filter(r=>r.status==="fulfilled").length,1);
  const first=race2[0].status==="fulfilled"?ana:nico,second=first===ana?nico:ana;
  const to=second===ana?anaId:nicoId;
  await action(first,"request",g,p,{id,target:to,not_administered:"yes"});
  assert.notEqual((await view(second,g)).doses[0].owner_id,to);
  await action(second,"accept",g,p,{id});
  await assert.rejects(action(first,"given",g,p,{id,actual:new Date().toISOString()}));
  await action(second,"given",g,p,{id,actual:new Date().toISOString(),notes:"Test report"});
  await action(ana,"remove",g,null,{target:nicoId});
  assert.equal((await view(nico,g)).doses.length,0);
  assert.equal((await view(unrelated,g)).patients.length,0);
  assert.equal((await view(ana,g)).events.filter(e=>e.dose_id===id).length,4);
  const original=(await view(ana,g)).medications[0];
  const advance=(await view(ana,g)).doses.at(-1).id;
  await action(ana,"claim",g,p,{id:advance});
  await action(ana,"medication",g,p,{...original.details,name:"Revised schedule",dosage:"Revised instruction",id:original.id});
  const revised=await view(ana,g);
  assert.equal(revised.doses.find(d=>d.id===advance).cancelled,true);
  await assert.rejects(action(ana,"given",g,p,{id:advance,actual:new Date().toISOString()}));
  assert.equal(revised.doses.find(d=>d.id===id).medication_id,original.id);
  assert.equal(revised.medications.find(m=>m.id===original.id).details.dosage,"As directed");
  const revoked=await action(ana,"invite",g,p);
  await action(ana,"revoke",g,null,{id:(await view(ana,g)).invitations.find(i=>i.code===revoked.code).id});
  await assert.rejects(action(nico,"join",null,null,{code:revoked.code}));
  await ana.query("select public.select_care_group($1)",[g]);
  assert.equal(await scalar(ana,"select last_group from public.care_profiles where user_id=auth.uid()"),g);
  await action(ana,"correct",g,p,{id,corrected_outcome:"verify",notes:"Review requested"});
  const correction=(await view(ana,g)).events.find(e=>e.kind==="correction");
  assert.equal(correction.details.previous_outcome,"given");
  assert.ok(correction.details.previous_administered_at);
  await assert.rejects(action(ana,"request",g,p,{id,target:nicoId,not_administered:"yes"}));
  const newId=randomUUID(), newcomer=await connect(newId);
  await admin.query("insert into auth.users(id,email,raw_user_meta_data) values($1,$2,$3)",[newId,"new@example.invalid",{full_name:"New caregiver",terms_version:"1",privacy_version:"1"}]);
  await assert.rejects(action(newcomer,"create",null,null,{name:"Second family",timezone:"UTC"}));
  await admin.query("update auth.users set email_confirmed_at=now() where id=$1",[newId]);
  const secondGroup=(await action(newcomer,"create",null,null,{name:"Second family",timezone:"UTC"})).id;
  const joinOther=await action(newcomer,"invite",secondGroup);
  await action(ana,"join",null,null,{code:joinOther.code});
  await action(newcomer,"approve",secondGroup,null,{id:(await view(newcomer,secondGroup)).requests[0].id});
  await assert.rejects(action(ana,"settings",secondGroup,null,{name:"Unauthorized rename"}));
  await action(newcomer,"transfer",secondGroup,null,{target:anaId});
  await assert.rejects(action(newcomer,"settings",secondGroup,null,{name:"Former admin"}));
  assert.equal((await view(ana,secondGroup)).groups.find(h=>h.id===secondGroup).role,"admin");
  const todayDow = Number(await scalar(admin,"select extract(dow from now() at time zone 'Asia/Manila')"));
  const medication = {name:"RxNorm fixture",strength:"500 MG",form:"Tablet",dosage:"Prescribed amount",
    start:"2025-01-01",times:["08:00","19:00"],interval:1,frequency:"weekdays",weekdays:[todayDow],rxcui:"860975"};
  await assert.rejects(action(ana,"medication",g,privatePatient,medication));
  await assert.rejects(action(ana,"medication",g,privatePatient,{...medication,rx_verified:"yes",weekdays:[]}));
  await action(ana,"medication",g,privatePatient,{...medication,rx_verified:"yes"});
  const groupData=await view(ana,g);
  const rx=groupData.medications.find(m=>m.details.rxcui==="860975");
  assert.equal(rx.details.dosage,"Prescribed amount");
  assert.equal(groupData.doses.filter(d=>d.medication_id===rx.id).length,2);
  await assert.rejects(ana.query("select * from public.rxnorm_cache"),{code:"42501"});
  console.log("PASS verified RxNorm identifier, cache isolation, weekday recurrence and multiple administrations");
  console.log("PASS verified-account onboarding, independent group roles, ownership transfer and correction history");
  console.log("PASS group creation, schedules, invitations, role and patient isolation, concurrent claim, accepted handoff and removal with history");
} finally {
  await Promise.all(clients.map(c => c.end()));
  if (started) await control(["-m","fast","stop"]);
  if (dirname(resolve(directory)) === resolve(tmpdir()) && basename(directory).startsWith("bantaydose-pg-"))
    await rm(directory,{ recursive:true, force:true });
}
