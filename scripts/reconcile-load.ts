import { readFileSync } from "node:fs";
import { database } from "../server/src/database/postgres.ts";
import assert from "node:assert/strict";

const dir = process.argv[2];
if (!dir) throw new Error("Supply the load evidence directory");
const { observations } = JSON.parse(
  readFileSync(dir + "/observations.json", "utf8"),
);
const {
  first,
  last,
  elapsedMs,
  errors,
  late,
  timingValid,
  gaps,
  duplicates,
  reordered,
} = JSON.parse(readFileSync(dir + "/summary.json", "utf8"));
const exportPath = process.argv[3];
const pool = exportPath ? undefined : database();
try {
  const result = await pool?.query(
    `SELECT seq,generated_at FROM balls WHERE match_id='demo'
    AND seq BETWEEN $1 AND $2 ORDER BY seq`,
    [first, last],
  );
  const expected = result
    ? result.rows.map((r) => [Number(r.seq), r.generated_at.getTime()])
    : readFileSync(exportPath!, "utf8")
        .trim()
        .split("\n")
        .map((line) => line.split(",").map(Number))
        .filter(([seq]) => seq! >= first && seq! <= last);
  assert.equal(expected.length, last - first + 1);
  let gap = 0;
  for (const [i, row] of expected.entries()) {
    assert.equal(row[0], first + i);
    if (i) gap = Math.max(gap, row[1]! - expected[i - 1]![1]!);
  }
  assert.equal(observations.length, 50);
  for (const { events } of observations) {
    const actual = events
      .filter((e: { seq: number }) => e.seq >= first && e.seq <= last)
      .map((e: { seq: number; generatedAtMs: number }) => [
        e.seq,
        e.generatedAtMs,
      ]);
    assert.deepEqual(actual, expected);
  }
  console.log({
    first,
    last,
    matched: expected.length * observations.length,
    maxIntervalMs: gap,
    durationMet: elapsedMs >= 600000 && expected.length >= 240,
  });
  assert.ok(
    elapsedMs >= 600000 && expected.length >= 240,
    "Insufficient steady-state sample",
  );
  assert.equal(timingValid, true, "Clock calibration failed");
  assert.equal(gaps + duplicates + reordered, 0);
  assert.equal(late, 0);
  assert.deepEqual(errors, []);
  assert.ok(gap <= 3000);
} finally {
  await pool?.end();
}
