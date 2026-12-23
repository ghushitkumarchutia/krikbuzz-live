export const commentaryFormat = {
  type: "json_schema",
  name: "delivery_commentary",
  strict: true,
  schema: {
    type: "object",
    additionalProperties: false,
    required: ["line"],
    properties: { line: { type: "string", minLength: 1, maxLength: 140 } },
  },
};

export type Facts = {
  batter: string;
  bowler: string;
  kind: "runs" | "wide" | "no-ball" | "bowled";
  batRuns: number;
  extras: number;
  legal: boolean;
  wicket: boolean;
};

export const moderationFormat = {
  type: "json_schema",
  name: "chat_moderation",
  strict: true,
  schema: {
    type: "object",
    additionalProperties: false,
    required: ["decision", "category"],
    properties: {
      decision: { type: "string", enum: ["allow", "block"] },
      category: {
        type: "string",
        enum: ["safe", "harassment", "slur", "threat", "abuse", "manipulation"],
      },
    },
  },
};

export const wordings = {
  leaders: [
    "{names} · {runs} at the top of the batting table.",
    "Leading with {runs} — {names}.",
  ],
  score: ["{team} are {score}.", "{team} have scored {score}."],
  wickets: ["{team} have lost {wickets}.", "{wickets} down for {team}."],
  overs: ["{team} have faced {overs}.", "{overs} bowled to {team}."],
  rate: ["{team} are scoring at {rate}.", "The run rate for {team} is {rate}."],
  batter: ["{name} has scored {runs}.", "{runs} for {name}."],
  last_ball: ["Last delivery — {outcome}.", "The latest ball was {outcome}."],
  over: ["Over {over} produced {runs}.", "{runs} came from over {over}."],
  target: [
    "{team} are chasing {target}.",
    "The target for {team} is {target}.",
  ],
  needed: ["{team} need {needed} to win.", "{needed} required for {team}."],
  unsupported: ["unsupported"],
};
export type Intent = keyof typeof wordings;
export const scopes = [
  "current",
  "round",
  "first",
  "second",
  "previous",
] as const;
export type QuestionPlan = {
  intent: Intent;
  scope: (typeof scopes)[number];
  playerId: number | null;
  over: number | null;
};
export const askFormat = {
  type: "json_schema",
  name: "match_question",
  strict: true,
  schema: {
    type: "object",
    additionalProperties: false,
    required: ["intent", "scope", "playerId", "over", "wording"],
    properties: {
      intent: { type: "string", enum: Object.keys(wordings) },
      scope: { type: "string", enum: scopes },
      playerId: { type: ["integer", "null"] },
      over: { type: ["integer", "null"] },
      wording: { type: "string", enum: Object.values(wordings).flat() },
    },
  },
};
