export type GamotProduct = {
  catalogId: string;
  name: string;
  strength: string;
  form: string;
  label: string;
};

function readRow(row: string): string[] {
  // Each record in the GAMOT export occupies one line. Quoted fields may contain commas.
  const fields = /(?:"((?:[^"]|"")*)"|([^",]*))(,|$)/gy;
  const values: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = fields.exec(row))) {
    values.push(match[1] === undefined ? match[2] : match[1].replaceAll('""', '"'));
    if (match[3] === "") return values;
  }
  throw new Error("Invalid GAMOT CSV record");
}

export function searchGamot(csv: string, query: string) {
  const [header, ...rows] = csv.trim().split(/\r?\n/);
  const names = readRow(header);
  const columns = ["source_row", "generic_name", "strength", "dosage_form", "lookup_label", "review_required"]
    .map(name => names.indexOf(name));
  if (columns.includes(-1)) throw new Error("Missing GAMOT CSV columns");
  const words = query.trim().toLowerCase().split(/\s+/);
  const results: GamotProduct[] = [];
  let reviewRequired = 0;
  for (const row of rows) {
    const cells = readRow(row);
    if (cells.length !== names.length) throw new Error("Invalid GAMOT CSV field count");
    const [sourceRow, name, strength, form, label, review] = columns.map(column => cells[column]);
    if (!/^\d+$/.test(sourceRow) || !name || !label || !["true", "false"].includes(review))
      throw new Error("Invalid GAMOT catalog row");
    const searchable = [name, strength, form, label].join(" ").toLowerCase();
    if (!words.every(word => searchable.includes(word))) continue;
    if (review === "true" || !strength || !form) {
      reviewRequired++;
      continue;
    }
    // Preserve the identifiers saved by the five-entry sample catalog.
    results.push({catalogId: "gamot-2026-0018-a2-" + sourceRow, name, strength, form, label});
  }
  return { results, reviewRequired };
}
