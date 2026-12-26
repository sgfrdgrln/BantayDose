# BantayDose

Every dose. Every caregiver. In sync.

BantayDose coordinates a patient’s medication schedule across a care group. Supabase Auth verifies users, PostgreSQL enforces membership and patient assignments, and Supabase Realtime refreshes connected dashboards. Patients are profiles managed by their care group.

## Run locally

1. Install dependencies with Node.js 22 and `npm ci --legacy-peer-deps`.
2. For local Supabase, start Docker and run `supabase start` from this directory. For an existing project, apply outstanding files in [supabase/migrations](supabase/migrations) in filename order. Preserve existing data when upgrading.
3. Copy [.env.example](.env.example) to `.env.local` and set the project URL and publishable key. Start Next.js with `npm run dev`.
4. Register with an email address and password. Registration signs you in immediately with the local hackathon configuration. Create a care group or enter a caregiver invitation. The first group member becomes Care Admin.

## Hosted setup

- Apply the migrations and deploy the matching frontend together. The care-group migration retires the original demo RPCs. If you already applied the care-group, workspace and profiles migrations, run [the forward coordination migration](supabase/migrations/202612240005_coordination.sql) once. Keep the browser environment limited to the two public variables in the template.
- In the hosted hackathon project’s Supabase Authentication settings, allow new users to sign up and turn **Confirm email** off. Supabase automatically marks new accounts confirmed and returns a session at registration. The local `supabase/config.toml` setting controls the local stack. Restart local Supabase after changing it.
- Enable Supabase Cron (`pg_cron`) before applying the coordination migration to schedule reminders every minute. If enabled afterward, run the following once as a database administrator. In-app reminders and schedule generation also refresh while an authorized user has the app open.

```sql
select cron.schedule('bantaydose-reminders', '* * * * *', 'select care_private.tick_all()');
```

- In Vercel, select the Next.js preset, use `npm ci --legacy-peer-deps` for installation and configure the public Supabase variables before building. The migrations add the required tables to the Realtime publication.
- For production, use a project with controlled accounts. The original fictional seed contains publicly documented demo credentials. Automatic seeding is disabled. An upgraded legacy household keeps its memberships and records. A database administrator must designate its intended owner after verifying their identity. New groups assign ownership automatically.

```sql
-- For an existing ownerless legacy group only. Substitute verified UUIDs.
update public.memberships m set role = 'admin'
where m.household_id = '<group UUID>' and m.user_id = '<owner UUID>' and m.active
  and not exists (select from public.memberships a where a.household_id=m.household_id and a.active and a.role='admin');
```

## Care group workflow

The medication form searches the [PhilHealth GAMOT catalog](BantayDose_GAMOT_2026_Medication_Lookup.csv) bundled with the app. The CSV contains 249 source rows from PhilHealth Circular 2026-0018. Its 13 rows flagged for review are kept out of autofill and can be entered manually from the prescription and product label. Search by generic name and verify the suggested name, strength, and form against the prescription. The app stores the catalog ID alongside the verified details. Caregivers enter the prescribed dose and administration times themselves.

The lookup uses the bundled CSV and requires no external API key. Apply the existing [medication migration](supabase/migrations/202612250001_medication_lookup.sql) if it is still pending to support weekday recurrence and existing records.

## Optional ML follow-up estimate

The dose details dialog can request an experimental estimate during the 30-minute window after a dose's scheduled time, when it has an on-time claim and remains open. The app builds caregiver history from the authorized group snapshot and sends it through an authenticated Next.js route; predictions are not saved to Supabase and are not a substitute for checking with the caregiver.

Run the FastAPI model service separately with its `models/bantaydose_model.pkl` artifact and set `BANTAYDOSE_ML_API_URL` in `.env.local` to its server URL, such as `http://127.0.0.1:8000`. The FastAPI service must be reachable from the Next.js server. Keep it on a private network or add service-to-service authentication before exposing it publicly. Without this setting, the rest of the app works normally and the estimate request reports that the service is unavailable.

Apply the [patient profile migration](supabase/migrations/202612240006_simple_patient_profiles.sql) before deploying the four-step onboarding UI. Users paused at the former setup summary resume at **Invite Caregivers**. New and edited profiles use the reduced set of patient fields. The migration keeps previously stored profile details in place until the profile is edited. It copies a legacy relationship only when the last profile editor and their patient assignment are known.

See the [current user guide](USER_GUIDE.md). Group setup saves each completed step. Group admins enter instructions supplied by the patient’s healthcare professional. A schedule revision preserves the previous medication record and historical doses. Editing or discontinuing a schedule cancels its future open doses, including advance claims. The history records the cancellation and retains the original schedule reference.

The current owner can request a handoff to another authorized caregiver. The recipient must accept before ownership changes. Removing a caregiver or their patient assignment transfers their open responsibilities to the acting admin and records that reassignment. Existing events retain their actor IDs. Confirmations keep the caregiver-entered administration time and server submission time separately.

Notifications are available in the in-app bell. Upcoming reminders begin 15 minutes before a scheduled dose. Each caregiver can turn timing reminders on or off per patient. The clinic or care organization should review the supplied terms and privacy text for its own deployment.

## Verification

| Command                            | What it checks                                                                                                                                                                               |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run lint` and `npm run build` | React and Next.js lint rules, TypeScript, and the production bundle                                                                                                                          |
| `npm run test:db`                  | Disposable PostgreSQL, historical compatibility, concurrent claims, group roles, patient isolation, invitation use and revocation, schedule revision, handoff, removal, and retained history |
| `npm run test:browser`             | Chrome with isolated Auth, Realtime and data responses. Registration validation, the four-step wizard, minimal patient profile, dose confirmation, and navigation at 360, 768 and 1280px     |

Start the app before running the browser suite. Set `TEST_APP_URL` if the app uses a port other than 3000. The database suite creates and closes a temporary cluster on port 55439 by default. Override it with `TEST_PG_PORT`.

For deployment acceptance, verify email delivery, use two real accounts on separate devices, test live handoff and access removal, and check scheduled reminders with both browsers closed. The in-app notification center displays stored notifications when reopened.

## Research and original demo

The [ML dataset guide](ML_DATA.md) describes the synthetic CSV export. The [illustrated prototype PDF](public/BantayDose-Caregiver-Guide.pdf) documents the earlier fictional demo. Use the current user guide for registration and care groups.
