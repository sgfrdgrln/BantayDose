# Unconfirmed-dose training data

The [synthetic CSV](bantaydose_synthetic_data.csv) contains 540 fictional scheduled doses across 180 Manila calendar days. It uses one fictional household and two caregivers. Its timing patterns exercise the pipeline. Model performance on these rows cannot establish accuracy for other families.

## Reproduce the CSV

After installing the project dependencies, run `node tests/database.mjs --export-synthetic` from the repository root. The runner creates a disposable PostgreSQL database, applies the migrations, loads synthetic activity, validates the labels and exports one row per scheduled dose. The command requires no hosted credentials.

## Historical records in Supabase

Apply [the ML migration](supabase/migrations/202612240001_ml_dataset.sql) after the original care-schedule migration. A signed-in household member can read `public.ml_dose_dataset` for completed observation windows and `public.ml_activity` for individual claimed and confirmed events. Both views use the caller’s existing household read policies. Keep real exports separate from the synthetic CSV. For large Data API exports, page through results ordered by scheduled_datetime and dose_id. Activity has one row per event; joining it directly into training data can duplicate a dose.

New doses receive creation and update timestamps. Legacy rows with unknown creation times and schedules created after their prediction cutoff are excluded from training. Stored instants use timestamptz. The CSV renders them in UTC with Z suffixes. The application displays Manila time. scheduled_hour and day_of_week use Manila time, with Sunday equal to 0.

## Prediction time and label

The initial prediction runs at the scheduled instant, so minutes_since_scheduled is always zero. The caregiver ID, claim flag and claim timestamp describe the claim known at that instant. A later claim appears in activity. Caregiver history uses only the same household’s earlier doses whose 30-minute windows had already ended and which that caregiver claimed by the deadline. Completion rate measures on-time confirmations. Average delay measures scheduled-to-confirmed minutes for historical confirmations known by prediction time, including late confirmations. With no qualifying history, the count is zero and undefined averages are blank.

The label becomes available when the observation window ends. A confirmation at exactly +30 minutes gives 0. A later or absent confirmation gives 1. A later confirmation can therefore produce dose_status=confirmed and unconfirmed=1 on the same row. The label describes the record of a caregiver’s report. Both views are read-only for caregivers and there is no model write-back path.

## Prepare features in Pandas

```python
import pandas as pd

data = pd.read_csv("bantaydose_synthetic_data.csv", parse_dates=["scheduled_datetime"])
data = data.sort_values("scheduled_datetime")
features = ["scheduled_hour", "day_of_week", "is_claimed",
            "caregiver_completion_rate", "caregiver_unconfirmed_count", "caregiver_avg_delay"]
X = data[features]
y = data["unconfirmed"]
```

Use the explicit feature list to keep identifiers, final status, confirmation timestamps, update timestamps and the target out of model inputs. Split by time and allow earlier labels to mature before the evaluation period. Fit any missing-value handling on the training partition. A future model may use its score for informational reminders.
