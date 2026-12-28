# BantayDose user guide

Keep track of who is handling each dose and what still needs follow-up. The screenshots use fictional patient information.

## Get started

On the BantayDose home page, choose **Watch the demo** for a short video overview or **Sign in** to open your workspace. Choose **English** or **Tagalog** from the page header or the account menu. To revisit the in-app tour, choose **Quick guide** (**Maikling gabay**).

Choose **Get started** on the home page or **Create an account** on the sign-in screen. Enter your name, email and password, then accept the Terms and Privacy Policy. An illustrated account avatar is optional. In the hackathon setup, **Register** signs you in immediately.

### Start a care group

1. **Create a care group.** Enter a name and choose a time zone. The default is **Asia/Manila**. The person who creates the group becomes its Care Admin.
2. **Add a patient.** Enter their full name and confirm you have permission to manage their information. A photo or illustrated avatar, preferred name, relationship, birth date, and care notes are optional.
3. **Add medication.** Verify the prescription details, enter the schedule, and review it before saving. Add more medications as needed, then choose **Continue to invitations**.
4. **Invite caregivers.** Generate an invitation and share the four digits or let someone scan the QR code. Choose **Open Today** or **Skip for now** to send invitations later.

In patient setup, **Back to care group details** lets you correct the group name. **Finish setup later** keeps completed steps. Open the group list and choose **Resume setup for** your group to continue. **Cancel setup** removes an empty group from your list after confirmation.

### Join a care group

Enter the four digits under **Join a care group** or scan the administrator’s QR code with your phone camera. Sign in if prompted and choose **Request membership**. New invitations are single-use and expire after 30 minutes. A Care Admin approves your request and assigns patient access.

## Use Today and Daily Schedule

![Today shows the patient selector, daily progress and date controls](docs/guide/today.png)

1. Open **Today** and choose the patient. Times use the care group’s time zone and a 12-hour AM/PM format. Use the arrows or date picker to browse past records and tomorrow’s generated doses. The heading changes to **Daily Schedule** when you leave the current date. Use **Back to today** to return.
2. Tap **I’ll handle this** next to a dose. Only one caregiver can claim it. If there are six or more doses on the selected day, **Pending doses** filters the list to items still needing action or verification.
3. When a dose is due, its responsible caregiver can tap **Record as given**. Check the patient, medication, prescribed dose, and scheduled time. Enter when it was actually given using your device’s clock, then confirm. You can add notes.
4. Open the dose and choose **Record not given** if you know it wasn’t given. Choose **Unsure if it was given** if you need to check. **Overdue – Unconfirmed** means the scheduled time passed without a final report. Contact the responsible caregiver to find out what happened.

### Hand off a dose

Open a claimed dose and choose **Request handoff**. Confirm the dose hasn’t been given, select an authorized caregiver, and send the request. The other caregiver opens the request and accepts or declines. You stay responsible until they accept.

Open **History** to check recorded actions, timestamps, and handoffs. A Care Admin can add a correction with a reason, and the original activity remains visible.

## Add or edit a medication

![Review screen showing the patient, verified medication details and schedule](docs/guide/review.png)

Care Admins can add medications during setup or from **Medications → Add medication**. Select the correct patient before you start.

1. **Medication.** Search the PhilHealth GAMOT catalog by generic name or choose **Enter medication manually**. Verify the name, strength, and pharmaceutical form against the existing prescription and product label. Choose **Continue to schedule**.
2. **Schedule.** Enter the prescribed quantity. You can enter a whole number, decimal, or fraction. A form with one supported unit preselects it. For forms with multiple options, match the prescription. Set the frequency, use **Add Time** for each administration, and check the start and end dates. Open **Additional Options** for special instructions and reminders. Reminders start on for new medications.
3. **Review.** Check the details, then choose **Confirm and save medication**. Use the back buttons to correct anything. The app keeps your entries while you move between steps.

## Review a schedule change

![Schedule revision compares the current and updated schedules](docs/guide/revision.png)

1. In **Medications**, choose **Edit schedule**. Enter the changes and a reason. The start date is locked once the schedule begins.
2. Choose when the change takes effect. **Tomorrow** is the default. Choose **Today** or a future date when the updated instructions call for it.
3. Choose **Review changes** to compare the schedules. Check affected claims with the responsible caregivers and confirm the review. Resolve pending handoffs or explicitly confirm their cancellation.
4. Choose **Confirm schedule update**. The saved change appears in **History → Schedule changes** with the previous and updated values, effective date, time, caregiver, and reason. Affected caregivers receive an alert and can claim replacement doses. Already recorded, overdue, and uncertain doses keep their original schedule. Cancelled doses remain in History.

Open **Schedule version history** under the current medication to review its earlier versions. **History → Schedule changes** includes added medications, edits, and discontinuations.

Use **Discontinue** to stop a medication’s future schedule. The action appears in **Schedule changes** with the effective date and Care Admin. Earlier administration records remain in History.

## Manage Family and account settings

![Family in Tabbed view with Overview, Caregivers, Invitations and Requests](docs/guide/family.png)

- **Family.** Choose **All sections** or **Tabbed view**. Select a patient to see their profile and use **Edit your relationship**. Care Admins can add, edit, or archive profiles, assign caregivers to patients, and manage invitations and requests.
- **Patient image.** From **Family → Edit profile → Photo or avatar**, choose an illustration or upload an image, then save the patient.
- **Alerts.** Open the bell to see reminders and updates. Use **Open dose**, **Open request**, or **View schedule activity** to see the record tied to the alert. Select **Mark read** to acknowledge it. Use **Notification Preferences** in the account menu to adjust timing reminders per patient.
- **My Account.** Update your name or choose and save an avatar. Under **Display preferences**, switch off **Show AI report insights** to hide the experimental estimate on this device. Check the actual dose record and caregiver for confirmation.
- **Switch Care Group.** Move between groups or create or join another group. Your role and patient access can differ by group.

If your connection drops, wait for **Up to date** before retrying a dose action. Check the record and History first to see if your last action was saved. Use **Sign Out** on a shared device.
