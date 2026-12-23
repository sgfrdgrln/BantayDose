# BantayDose

BantayDose gives two family caregivers a shared medication schedule for Lola Rosa, a fictional patient. Ana and Nico can claim a dose in advance. Once its scheduled time arrives, its owner can review the patient, medication and time, then record it as given. Each confirmation is a caregiver’s report.

The Next.js App Router interface uses TypeScript, Tailwind CSS, self-hosted Inter and artwork from the supplied mockup. Supabase Auth, PostgreSQL and Realtime provide the shared state. The [implementation plan](IMPLEMENTATION.md) follows the five-page build brief.

## Run with the configured hosted project

1. Use Node.js 22 and install dependencies with `npm ci --legacy-peer-deps`.
2. For a fresh dedicated Supabase demo project, run [the migration](supabase/migrations/202612230001_care_schedule.sql) once in the SQL Editor, then run [the fictional seed](supabase/seed.sql). The seed creates two confirmed Auth accounts, their email identities, household membership, and the sample schedule. Running it again resets that fictional household’s dose history.
3. Copy [.env.example](.env.example) to `.env.local` and enter the project URL and publishable key. An existing `.env` with both values also works. The frontend uses only the publishable key.
4. Start the app with `npm run dev` and open `http://localhost:3000`. Select **Sign in as Ana** in one browser profile and **Sign in as Nico** in a separate profile or device. Tabs in one profile share a session.

The email sign-in form accepts the seeded addresses `ana@bantaydose.example` and `nico@bantaydose.example`. Their public demo password is `BantayDemo2026!`. Keep this household fictional. A signed-in account without membership sees **No family linked**.

## Run with local Supabase

Install Docker and the Supabase CLI. From the repository root, run `supabase start`. To rebuild a disposable local database from the migration and seed, use `supabase db reset --local`. This replaces the local project’s database contents. Run `supabase status` and put its API URL and publishable key in `.env.local`, then restart Next.js. [Supabase local development](https://supabase.com/docs/guides/local-development/cli/getting-started)

For two physical phones, both the app and Supabase endpoints must be reachable from each phone. A Vercel deployment with a hosted Supabase project provides a shared HTTPS address.

## Demo clock and reset

Both clients use the database’s clock. The seed freezes the shared demo clock at noon on the current Manila date. Nico has recorded Vitamin D at 8:05 AM, Metformin is unclaimed, and Ana owns the 6 PM Atorvastatin task. All persisted timestamps use `timestamptz`.

Run [reset-demo.sql](supabase/reset-demo.sql) as a database administrator to prepare the simultaneous-claim demo. This clears only the seeded household’s doses and events, recreates three unclaimed doses, and sets the demo clock to 8 AM. With Ana and Nico both on Today, tap **I’ll handle this** for Vitamin D together. Both phones should show the same owner. The winner opens the dose, selects **Record as given**, reviews the details, and confirms. Open History on the other phone to inspect both events.

To restore the PDF’s example after testing, use the SQL Editor:

```sql
select care_private.reset_demo('example');
```

To demonstrate an overdue claim, advance the household clock after a claim and before confirmation:

```sql
update public.households set demo_clock = demo_clock + interval '10 minutes'
where id = 'bb000000-0000-4000-8000-000000000001';
```

Setting this household’s `demo_clock` to `null` selects real server time. Scheduled doses keep their original timestamps, so subsequent calendar days can correctly show an empty schedule.

## Data and synchronization

- The household, patient, caregivers, doses and history are read in one membership-scoped snapshot. Row-level security applies to all six public tables. Authenticated clients have read access within their household and execute access to the two public RPCs. [Supabase row-level security](https://supabase.com/docs/guides/database/postgres/row-level-security)
- A conditional PostgreSQL update selects one claim winner. Confirmation requires the same authenticated owner, a due time, and an unconfirmed dose. The event and state transition commit in the same transaction. A unique constraint enforces one event per dose and action.
- The app subscribes to household, dose and event changes. It fetches current state after Realtime notifications, writes, focus and reconnection. A 15-second refresh also picks up clock or membership changes. The UI pauses writes while disconnected or reconciling an uncertain response. [Supabase Postgres Changes](https://supabase.com/docs/guides/realtime/postgres-changes)

## Deploy to Vercel

Import the repository as a Next.js project, select Node.js 22, set the install command to `npm ci --legacy-peer-deps`, and use the default Next.js build settings. Add both variables from the environment template to the deployment environments that use the demo database. Apply the migration and seed to that database before signing in. Set Supabase Auth’s Site URL to your deployed HTTPS origin. Redeploy after changing a public environment variable. [Next.js on Vercel](https://vercel.com/docs/frameworks/full-stack/nextjs)

## Test commands

| Command | Coverage |
| --- | --- |
| `npm run lint` | ESLint and React/Next.js rules |
| `npm run build` | Production build and TypeScript checks |
| `npm run test:db` | Disposable PostgreSQL cluster, real locking, role permissions, atomic events and reset scenarios |
| `npm run test:browser` | Two Chrome sessions against a running app, responsive navigation, auth and boundary states |

The PostgreSQL suite uses an available local port (default 55439, override with `TEST_PG_PORT`) and a temporary data directory. It supplies the Auth tables and session identity function used by the migration. Browser tests use the actual Supabase Auth and Realtime services. Install Google Chrome or set `CHROME_PATH` to a Chromium executable. Set `TEST_APP_URL` if the app is served somewhere other than `http://localhost:3000`.

The default browser test leaves the schedule intact. Set `TEST_HANDOFF=1` to exercise simultaneous claims, confirmation and offline recovery against a freshly reset **race** or **example** scenario. That test records the selected fictional dose. Viewport screenshots are written to the OS temporary directory.

## Acceptance results

| Check | Result |
| --- | --- |
| 360px and 1280px layouts | Passed in Chrome. Both layouts showed the intended navigation without horizontal overflow. |
| Two concurrent claims | Passed with two PostgreSQL connections contending on the same locked row. Exactly one owner and one claim event persisted. Both hosted browser sessions agreed on the winner. |
| Early and non-owner confirmation | PostgreSQL rejected both. The other caregiver’s dialog omitted the confirmation control. |
| Repeat confirmation | Passed. The database kept one confirmation event. |
| Overdue assignment | Passed. Advancing the clock preserved the owner and left the dose unconfirmed. |
| Cancel, confirm and reconnect | Passed against hosted Supabase. Cancel preserved the claim. The offline session recovered the confirmed record and matching two-event timeline after reconnect. |
| Interrupted write and stale data | Passed with a simulated timeout and delayed snapshot. Offline changes were disabled and a retry stayed unavailable until the refreshed record showed its owner. |
| Unrelated account access | Passed under an unrelated authenticated identity in PostgreSQL. All six tables hid the household, handoff RPCs rejected changes, and direct writes were denied. |
| Unlinked household, failed read, retry and empty day | Passed in browser tests with controlled snapshot responses and a real Auth session. |
| Sign-in, read-only Family, History, task details and sign-out | Passed in both browser sessions. |
| Production build and lint | Passed. |

The hosted handoff test used the example’s **noon Metformin** dose. Physical-phone tapping, touch ergonomics, mobile browser suspension, and switching between Wi-Fi and cellular still need a two-handset check. The Vercel deployment instructions are provided for publishing the project.
