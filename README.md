# BantayDose

Every dose. Every caregiver. In sync.

BantayDose coordinates a patient’s medication schedule across a care group. Supabase Auth verifies users, PostgreSQL enforces membership and patient assignments, and Supabase Realtime refreshes connected dashboards. Patients are profiles managed by their care group.

The public landing page at `/` includes the short presentation video. Select **Sign in** to open the workspace at `/app` or **Get started** to register. Older QR invitation links continue to work.

[User guide](USER_GUIDE.md) · [Illustrated PDF guide](public/BantayDose-Caregiver-Guide.pdf). In the app, open the account menu and select **Quick guide**.

## Run locally

1. Install dependencies with Node.js 22 and `npm ci --legacy-peer-deps`.
2. For local Supabase, start Docker and run `supabase start` from this directory. For an existing project, apply outstanding files in [supabase/migrations](supabase/migrations) in filename order. Preserve existing data when upgrading.
3. Copy [.env.example](.env.example) to `.env.local` and set the project URL and publishable key. Start Next.js with `npm run dev`.
4. Register with an email address and password. Registration signs you in immediately with the local hackathon configuration. Create a care group, enter a four-digit invitation code, or scan the Care Admin's QR code. A caregiver gets access after approval.

Apply the [four-digit invitation migration](supabase/migrations/202612280001_four_digit_invitations.sql) before deploying the updated invitation form. New codes expire after 30 minutes. The code and QR share one use. Previously issued QR codes and links retain their original expiration.

Apply the [empty setup cancellation migration](supabase/migrations/202612280002_cancel_empty_care_group_setup.sql) and the [effective medication schedule migration](supabase/migrations/202612280003_effective_medication_versions.sql) before deploying the matching UI.
Apply the [schedule change history migration](supabase/migrations/202612280004_schedule_change_history.sql) after the effective schedule migration. It makes every successful schedule edit available to assigned caregivers in History and the medication's version history.

Apply the [membership request details migration](supabase/migrations/202612290001_membership_request_details.sql) to display requester avatars and record submission times for new requests.
Apply the [actionable activity migration](supabase/migrations/202612290002_actionable_activity.sql) to show medication additions in History and link new approval requests and schedule alerts to their records.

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

The medication form searches the [PhilHealth GAMOT catalog](BantayDose_GAMOT_2026_Medication_Lookup.csv) by generic name. Entries flagged for source review stay out of autofill. Care Admins can enter these manually from the prescription and product label. Adding medication uses **Medication → Schedule → Review**. A supported pharmaceutical form narrows the unit options, and the Care Admin enters the actual prescribed quantity and schedule.

The lookup uses the bundled CSV and requires no external API key. Apply the existing [medication migration](supabase/migrations/202612250001_medication_lookup.sql) if it is still pending to support weekday recurrence and existing records.

## Optional ML follow-up estimate

The dose details dialog can request an experimental estimate through an authenticated Next.js route. The app uses features derived from the authorized group snapshot when available and labels the fallback as **Sample estimate**. The estimate is informational and leaves the dose status untouched. In **My Account → Display preferences**, switching off **Show AI report insights** hides the panel and skips prediction requests on that device.

Run the FastAPI model service separately with its `models/bantaydose_model.pkl` artifact and set `BANTAYDOSE_ML_API_URL` in `.env.local` to its server URL, such as `http://127.0.0.1:8000`. Set `BANTAYDOSE_API_KEY` to the same secret configured by the FastAPI service under the `x-api-key` header. The FastAPI service must be reachable from the Next.js server. Keep it on a private network and do not expose `BANTAYDOSE_API_KEY` with a `NEXT_PUBLIC_` prefix. Without these settings, the rest of the app works normally and the estimate request reports that the service is unavailable.

Apply the [patient profile migration](supabase/migrations/202612240006_simple_patient_profiles.sql) before deploying the four-step onboarding UI. Users paused at the former setup summary resume at **Invite Caregivers**. New and edited profiles use the reduced set of patient fields. The migration keeps previously stored profile details in place until the profile is edited. It copies a legacy relationship only when the last profile editor and their patient assignment are known.

Group setup saves each completed step. **Finish setup later** returns to the group list, and **Cancel setup** is available for an empty group. **Today** includes a date picker for past records and tomorrow’s generated doses. The page heading changes to **Daily Schedule** on another date. **Family** supports an optional tabbed layout.

A medication edit creates a new version with a reason and an effective date. Tomorrow is the default. Same-day changes and changes affecting claims require review. A pending handoff must be resolved or explicitly cancelled. Recorded, overdue and uncertain doses keep their original version. Cancelled doses remain in the audit history, and affected caregivers receive a notification. The History page has All activity, Dose activity, Schedule changes and Handoffs filters. Schedule edits and discontinuations show previous and updated values, effective date, modifier, timestamp and reason, and are excluded from administration and adherence totals. The current medication also has a Schedule version history disclosure.

The current owner can request a handoff to another authorized caregiver. The recipient must accept before ownership changes. Removing a caregiver or their patient assignment transfers their open responsibilities to the acting admin and records that reassignment. Existing events retain their actor IDs. Confirmations keep the caregiver-entered administration time and server submission time separately.

Notifications are available in the in-app bell. Upcoming reminders begin 15 minutes before a scheduled dose. Each caregiver can turn timing reminders on or off per patient. The clinic or care organization should review the supplied terms and privacy text for its own deployment.

## Verification

| Command                            | What it checks                                                                                                                                                                               |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run lint` and `npm run build` | React and Next.js lint rules, TypeScript, and the production bundle                                                                                                                          |
| `npm run test:db`                  | Disposable PostgreSQL, historical compatibility, concurrent claims, group roles, patient isolation, invitation use and revocation, schedule revisions and discontinuations, caregiver history visibility, handoff, removal, and retained history |
| `npm run test:browser`             | Chrome with isolated Auth, Realtime and data responses. Covers setup and cancellation, medication entry, schedule history with AM/PM times, date navigation, Quick Guide replay, profile saves and layouts from 320 to 1280px |

Start the app before running the browser suite. Set `TEST_APP_URL` if the app uses a port other than 3000. The database suite creates and closes a temporary cluster on port 55439 by default. Override it with `TEST_PG_PORT`.

For deployment acceptance, verify email delivery, use two real accounts on separate devices, test live handoff and access removal, and check scheduled reminders with both browsers closed. The in-app notification center displays stored notifications when reopened.

## Research and original demo

Start the local app with `npm run dev:demo` to show the floating **Demo account** button. Stop the current development server before switching modes. The demo uses the fictional presentation login from the gitignored `.env.presentation` file generated by `node --env-file=.env scripts/presentation-demo.mjs`. The demo project URL must match the app’s Supabase URL. The button fills the form, and the presenter chooses **Sign in**.

### Enable the demo on production

On Vercel, open the BantayDose project’s **Settings → Environment Variables** and add the values for `DEMO_PROJECT`, `DEMO_EMAIL`, and `DEMO_PASSWORD` from your local `.env.presentation` to the **Production** environment. Deploy the updated app after saving the variables. Vercel applies the variables to new deployments.

For a self-hosted production build using the local credentials file, run `npm run build:demo` followed by `npm start`. The **Demo account** button uses only the dedicated fictional account. Its login credentials are visible to visitors when the button is enabled.

The [ML dataset guide](ML_DATA.md) describes the synthetic CSV export. Rebuild the illustrated PDF from `USER_GUIDE.md` and the guide screenshots with `node scripts/build-user-guide.mjs` using installed Chrome.
