import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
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
    create role anon; create role authenticated; create schema auth; create schema extensions;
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
  for (const file of ["supabase/migrations/202612230001_care_schedule.sql","supabase/seed.sql"])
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
} finally {
  await Promise.all(clients.map(c => c.end()));
  if (started) await control(["-m","fast","stop"]);
  if (dirname(resolve(directory)) === resolve(tmpdir()) && basename(directory).startsWith("bantaydose-pg-"))
    await rm(directory,{ recursive:true, force:true });
}
