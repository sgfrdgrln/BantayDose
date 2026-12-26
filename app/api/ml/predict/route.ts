import { cookies } from "next/headers";
import { createClient } from "@/utils/supabase/server";

type PredictionInput = {
  scheduled_hour: number;
  day_of_week: number;
  is_claimed: boolean;
  caregiver_completion_rate: number;
  caregiver_unconfirmed_count: number;
  caregiver_avg_delay: number;
};

function validInput(value: unknown): value is PredictionInput {
  if (!value || typeof value !== "object") return false;
  const input = value as Record<string, unknown>;
  return (
    Number.isInteger(input.scheduled_hour) &&
    Number(input.scheduled_hour) >= 0 &&
    Number(input.scheduled_hour) <= 23 &&
    Number.isInteger(input.day_of_week) &&
    Number(input.day_of_week) >= 0 &&
    Number(input.day_of_week) <= 6 &&
    typeof input.is_claimed === "boolean" &&
    typeof input.caregiver_completion_rate === "number" &&
    Number.isFinite(input.caregiver_completion_rate) &&
    input.caregiver_completion_rate >= 0 &&
    input.caregiver_completion_rate <= 1 &&
    Number.isInteger(input.caregiver_unconfirmed_count) &&
    Number(input.caregiver_unconfirmed_count) >= 0 &&
    typeof input.caregiver_avg_delay === "number" &&
    Number.isFinite(input.caregiver_avg_delay) &&
    input.caregiver_avg_delay >= 0
  );
}

export async function POST(request: Request) {
  const supabase = createClient(await cookies());
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user)
    return Response.json(
      { error: "Sign in to request a prediction." },
      { status: 401 },
    );

  let input: unknown;
  try {
    input = await request.json();
  } catch {
    return Response.json(
      { error: "Invalid prediction input." },
      { status: 400 },
    );
  }
  if (!validInput(input)) {
    return Response.json(
      { error: "Invalid prediction input." },
      { status: 400 },
    );
  }

  const serviceUrl = process.env.BANTAYDOSE_ML_API_URL?.trim().replace(
    /\/$/,
    "",
  );
  if (!serviceUrl) {
    return Response.json(
      { error: "Prediction service is not configured." },
      { status: 503 },
    );
  }

  try {
    const response = await fetch(`${serviceUrl}/predict`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
      signal: AbortSignal.timeout(5000),
      cache: "no-store",
    });
    if (!response.ok) throw new Error("Prediction service returned an error.");

    const result: unknown = await response.json();
    if (
      !result ||
      typeof result !== "object" ||
      !("prediction" in result) ||
      (result.prediction !== 0 && result.prediction !== 1) ||
      !("unconfirmed_probability" in result) ||
      typeof result.unconfirmed_probability !== "number" ||
      !Number.isFinite(result.unconfirmed_probability) ||
      result.unconfirmed_probability < 0 ||
      result.unconfirmed_probability > 1
    ) {
      throw new Error("Prediction service returned an invalid response.");
    }
    return Response.json({
      prediction: result.prediction,
      unconfirmed_probability: result.unconfirmed_probability,
    });
  } catch {
    return Response.json(
      { error: "Prediction service is unavailable." },
      { status: 502 },
    );
  }
}
