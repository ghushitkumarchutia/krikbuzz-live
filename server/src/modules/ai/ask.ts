import type { Pool } from "pg";
import { normalized } from "./moderation.ts";
import { askInstructions } from "./prompts.ts";
import {
  askFormat,
  scopes,
  wordings,
  type QuestionPlan,
  type Intent,
} from "./schemas.ts";
import { ProviderError, type Respond } from "./provider.ts";
import { resolveFacts, type Snapshot, type Player } from "./facts.ts";

export const refusal = "I can’t answer that from the stored match data.";

const phrases: [Intent, RegExp][] = [
  [
    "leaders",
    /^(?:(?:who (?:is|was)|show me) )?(?:the )?(?:current )?(?:top|highest|leading)(?: run)?[- ]scorer(?:s)?$|^who (?:has |had )?(?:scored|made|got|has) (?:the )?most runs$|^who (?:is )?leads?(?:ing)? (?:the )?(?:scoring|batting)$/,
  ],
  [
    "score",
    /^(?:(?:the |our )?(?:current |live |match |team |total )?(?:score|runs|score and wickets)|how many runs (?:have (?:we|they)|has the team) scored|how many runs (?:are )?on the board)$/,
  ],
  [
    "wickets",
    /^(?:how many )?(?:the )?wickets(?: (?:are |have |have been )?(?:down|fallen|lost))?$/,
  ],
  [
    "overs",
    /^(?:how many )?(?:the )?(?:current )?overs(?: (?:are |have been |have )?(?:bowled|completed|played|gone|done))?$/,
  ],
  ["rate", /^(?:the )?(?:current )?(?:run[- ]?rate|crr)$/],
  [
    "last_ball",
    /^(?:(?:what happened (?:on |in )?)|(?:describe ))?(?:the )?(?:last|latest|previous) (?:ball|delivery)$/,
  ],
  [
    "over",
    /^(?:(?:how many runs (?:were (?:scored |made )?|came |did we score )?(?:in|from|off) )|(?:the (?:total|runs|score) (?:in|for|from) ))?(?:the )?(?:last|previous) (?:completed |complete |full )?over(?: total)?$/,
  ],
  [
    "needed",
    /^(?:how many (?:more )?runs (?:do (?:we|they) (?:still )?need|(?:are )?(?:needed|required|left))|(?:the )?runs (?:needed|required))(?: to win)?$/,
  ],
  [
    "target",
    /^(?:the )?(?:chase |winning |run )?target(?: (?:to win|score))?$|^what are (?:we|they) chasing$/,
  ],
];

export function interpret(
  question: string,
  roster: Player[],
): QuestionPlan | null {
  let q = normalized(question)
    .replace(/[’]/g, "'")
    .replace(/^(who|what)'s /, "$1 is ")
    .replace(/[?.!]$/, "")
    .trim();
  q = q
    .replace(
      /^(?:please |can you |could you )?(?:tell me |show me |give me )?/,
      "",
    )
    .replace(/^what (?:is|was) /, "")
    .replace(/ (?:so far|right now|now)$/, "");
  if (!q || /[?;:{}/!]/u.test(q)) return null;
  let scope: QuestionPlan["scope"] | undefined;
  const qualifier = q.match(
    / (?:in |of |for |during |from )?(?:the )?(?:(current|this|first|1st|second|2nd|last|previous) innings|innings (1|2)|(?:this |the |current )?(match|round))$/,
  );
  if (qualifier) {
    const token = qualifier[1] ?? qualifier[2] ?? "round";
    scope = ["1", "1st", "first"].includes(token)
      ? "first"
      : ["2", "2nd", "second"].includes(token)
        ? "second"
        : ["previous", "last"].includes(token)
          ? "previous"
          : token === "round"
            ? "round"
            : "current";
    q = q.slice(0, -qualifier[0].length);
  }
  function plan(
    intent: Intent,
    playerId: number | null = null,
    over: number | null = null,
  ): QuestionPlan | null {
    const batting = intent === "leaders" || intent === "batter";
    if (scope === "round" && !batting) return null;
    return {
      intent,
      scope: scope ?? (batting ? "round" : "current"),
      playerId,
      over,
    };
  }
  for (const [intent, pattern] of phrases)
    if (pattern.test(q)) return plan(intent);
  const numbered = q.match(
    /^(?:how many runs (?:were scored |came )?(?:in|from|off) |(?:the )?(?:total|runs) (?:in|for) )?(?:the )?(?:over ([1-5])|(first|second|third|fourth|fifth) over)(?: total)?$/,
  );
  if (numbered)
    return plan(
      "over",
      null,
      numbered[1]
        ? Number(numbered[1])
        : ["first", "second", "third", "fourth", "fifth"].indexOf(
            numbered[2]!,
          ) + 1,
    );
  const named = q.match(
    /^how many runs (?:did (.+) (?:score|make)|has (.+) (?:scored|made)|does (.+) have)$|^(.+)'s (?:score|runs|batting total)$|^(?:runs (?:for|by)|(?:the )?score of) (.+)$/,
  );
  const name = named?.slice(1).find(Boolean);
  if (name) {
    const players = roster.filter((p) => normalized(p.name) === name);
    if (players.length === 1) return plan("batter", players[0]!.id);
  }
  return null;
}

function validated(value: unknown, expected: QuestionPlan) {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).length !== 5
  )
    throw new ProviderError("invalid_output");
  const result = value as QuestionPlan & { wording: string };
  if (
    !Object.hasOwn(wordings, result.intent) ||
    !scopes.includes(result.scope) ||
    typeof result.wording !== "string" ||
    ![result.playerId, result.over].every(
      (v) => v === null || Number.isSafeInteger(v),
    )
  )
    throw new ProviderError("invalid_output");
  if (
    result.intent !== expected.intent ||
    result.scope !== expected.scope ||
    result.playerId !== expected.playerId ||
    result.over !== expected.over
  )
    return null;
  if (!wordings[expected.intent].includes(result.wording))
    throw new ProviderError("invalid_output");
  return result.wording;
}

export async function ask(
  pool: Pool,
  snapshot: Snapshot,
  question: string,
  respond: Respond,
) {
  const expected = interpret(question, snapshot.roster);
  if (!expected) return refusal;
  const response = await respond(
    "ask",
    askInstructions,
    { question, roster: snapshot.roster, wordings },
    askFormat,
  );
  const wording = validated(response, expected);
  if (!wording) return refusal;
  const facts = await resolveFacts(pool, snapshot, expected);
  if (!facts) return refusal;
  const sentence = wording.replace(/\{([a-z]+)\}/g, (_, slot: string) => {
    const value = facts.fields[slot];
    if (value === undefined) throw new ProviderError("invalid_output");
    return value;
  });
  return facts.label + " · through ball #" + facts.seq + ". " + sentence;
}
