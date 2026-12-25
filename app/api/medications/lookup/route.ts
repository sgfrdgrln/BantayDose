import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { searchGamot } from "@/app/lib/gamot-catalog";

export async function GET(request: Request) {
  const query = (new URL(request.url).searchParams.get("q") ?? "").trim();
  if (query.length < 3 || query.length > 80) {
    return Response.json({ error: "Enter a medication name to search." }, { status: 400 });
  }
  try {
    const csv = await readFile(join(process.cwd(), "BantayDose_GAMOT_2026_Medication_Lookup.csv"), "utf8");
    return Response.json(searchGamot(csv, query));
  } catch {
    return Response.json(
      { error: "The PhilHealth GAMOT lookup is unavailable. Try again or enter the medication manually." },
      { status: 503 },
    );
  }
}
