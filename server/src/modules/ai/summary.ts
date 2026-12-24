import type { Pool } from "pg";
import { output, ProviderError } from "./provider.ts";

export async function evidence(pool: Pool, id: string, innings: number) {
  const {
    rows: [r],
  } = await pool.query(
    `SELECT i.*, b.score->>'result' AS result,
    top_bat.name,top_bat.contribution, best.over_no,best.total, play.seq, play.wicket,play.bat_runs
    FROM innings i JOIN balls b ON b.match_id=i.match_id AND b.seq=i.last_seq
    JOIN LATERAL (SELECT p.name,sum(d.bat_runs)::int AS contribution FROM balls d
      JOIN players p ON p.match_id=d.match_id AND p.player_id=d.batter_id
      WHERE d.match_id=i.match_id AND d.innings=i.innings
      GROUP BY p.player_id,p.name ORDER BY contribution DESC,p.player_id LIMIT 1) top_bat ON true
    JOIN LATERAL (SELECT over_no,sum(runs)::int AS total FROM balls
      WHERE match_id=i.match_id AND innings=i.innings GROUP BY over_no ORDER BY total DESC,over_no LIMIT 1) best ON true
    LEFT JOIN LATERAL (SELECT seq,wicket,bat_runs FROM balls
      WHERE match_id=i.match_id AND innings=i.innings AND (wicket OR bat_runs>=4)
      ORDER BY wicket DESC,bat_runs DESC,seq LIMIT 1) play ON true
    WHERE i.match_id=$1 AND i.innings=$2 AND i.status='closed'`,
    [id, innings],
  );
  if (!r) throw new ProviderError("invalid_output");
  const team = r.batting_team;
  const facts: Record<string, string[]> = {
    total: [
      `${team} finished on ${r.runs}/${r.wickets}.`,
      `${team} closed at ${r.runs} for ${r.wickets}.`,
    ],
    balls: [
      `Legal balls faced: ${r.legal_balls}.`,
      `The legal delivery count was ${r.legal_balls}.`,
    ],
    extras: [`Extras contributed ${r.extras}.`, `Extras: ${r.extras}.`],
    wickets: [
      `Wickets lost: ${r.wickets}.`,
      `The bowling side took ${r.wickets} wicket${r.wickets === 1 ? "" : "s"}.`,
    ],
    over: [
      `Over ${r.over_no} yielded ${r.total}, the highest over total.`,
      `Best over by runs: over ${r.over_no} (${r.total}).`,
    ],
  };
  if (r.contribution > 0)
    facts.batter = [
      `${r.name} posted a top score of ${r.contribution}.`,
      `Top batting contribution: ${r.name} with ${r.contribution}.`,
    ];
  if (r.seq)
    facts.delivery = [
      r.wicket
        ? `A wicket fell on delivery #${r.seq}.`
        : `Delivery #${r.seq} went for ${r.bat_runs}.`,
    ];
  if (r.target != null)
    facts.result = [
      r.result === "chase-won"
        ? `${team} reached the target of ${r.target}.`
        : r.result === "tie"
          ? "The scores finished level."
          : `The target of ${r.target} was defended.`,
    ];
  return facts;
}

type Facts = Awaited<ReturnType<typeof evidence>>;
function invalid(): never {
  throw new ProviderError("invalid_output");
}
export function verifySummary(facts: Facts, value: unknown) {
  if (
    !value ||
    typeof value !== "object" ||
    Object.keys(value).length !== 2 ||
    !("summary" in value) ||
    !("highlights" in value)
  )
    return invalid();
  const { summary, highlights } = value;
  if (
    typeof summary !== "string" ||
    !Array.isArray(highlights) ||
    highlights.length !== 3
  )
    return invalid();
  const used = new Set<string>();
  const checked = highlights.map((item) => {
    if (
      !item ||
      typeof item.id !== "string" ||
      typeof item.text !== "string" ||
      Object.keys(item).length !== 2 ||
      used.has(item.id) ||
      !Object.hasOwn(facts, item.id) ||
      !facts[item.id]?.includes(item.text)
    )
      return invalid();
    used.add(item.id);
    return { id: item.id as string, text: item.text as string };
  });
  if (!headlines(facts).includes(summary)) return invalid();
  return { summary, highlights: checked };
}
function headlines(facts: Facts) {
  const endings = facts.result ?? [
    ...facts.over!,
    ...(facts.batter ?? []),
    ...facts.balls!,
  ];
  return facts.total!.flatMap((start) =>
    endings.map((end) => start + " " + end),
  );
}

export async function summarize(key: string, model: string, facts: Facts) {
  const response = await output(key, "summary", {
    model,
    store: false,
    reasoning: { effort: "none" },
    max_output_tokens: 320,
    instructions:
      "Write a concise innings recap in the supplied controlled language. Compose a headline from the allowed summaries. Select three distinct, informative highlights, prioritizing decisive plays and avoiding repetition. Use the exact corresponding wording for each fact ID.",
    input: JSON.stringify(facts),
    text: {
      format: {
        name: "innings",
        type: "json_schema",
        strict: true,
        schema: {
          type: "object",
          additionalProperties: false,
          required: ["summary", "highlights"],
          properties: {
            summary: { type: "string", enum: headlines(facts) },
            highlights: {
              type: "array",
              minItems: 3,
              maxItems: 3,
              items: {
                type: "object",
                additionalProperties: false,
                required: ["id", "text"],
                properties: {
                  id: { type: "string", enum: Object.keys(facts) },
                  text: { type: "string", enum: Object.values(facts).flat() },
                },
              },
            },
          },
        },
      },
    },
  });
  return { ...verifySummary(facts, response.value), model: response.model };
}
