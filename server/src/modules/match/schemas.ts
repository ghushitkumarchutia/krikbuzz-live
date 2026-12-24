const text = { type: "string" };
const number = { type: "integer" };
const flag = { type: "boolean" };
const optionalNumber = { type: ["integer", "null"] };
const optionalText = { type: ["string", "null"] };
const array = (items: object) => ({ type: "array", items });
function object(properties: Record<string, object>) {
  return {
    type: "object",
    additionalProperties: false,
    required: Object.keys(properties),
    properties,
  };
}
const target = object({ innings: number, over: number });
const board = {
  runs: number,
  wickets: number,
  legalBalls: number,
  overs: text,
  runRate: { type: ["number", "null"] },
  status: text,
};
const score = object(board);
const base = {
  innings: number,
  battingTeam: text,
  target: optionalNumber,
  score,
};
const summary = {
  ...base,
  id: text,
  teams: array(text),
  status: text,
  lastSeq: number,
  lastRev: number,
  predictionTarget: target,
  serverTimeMs: number,
};
const card = object({
  ...base,
  result: optionalText,
  extras: number,
  summaryFailed: flag,
  recap: {
    ...object({
      innings: number,
      summary: text,
      highlights: array(object({ id: text, text })),
    }),
    nullable: true,
  },
  players: array(object({ id: number, name: text, runs: number, out: flag })),
});
const delivery = {
  type: text,
  matchId: text,
  seq: number,
  innings: number,
  over: number,
  delivery: number,
  batterId: number,
  bowlerId: number,
  legal: flag,
  kind: text,
  batRuns: number,
  extras: number,
  runs: number,
  wicket: flag,
  generatedAtMs: number,
  score: object({
    ...board,
    battingTeam: text,
    target: optionalNumber,
    result: optionalText,
  }),
  predictionTarget: target,
};
const balls = array(
  object({ ...delivery, commentary: optionalText, commentaryStatus: text }),
);
export const chatMessage = object({
  id: text,
  userId: text,
  name: text,
  text,
  sentAtMs: number,
  rev: number,
});
export const rankingRows = array(
  object({ rank: number, userId: text, name: text, points: number }),
);
export const matchResponses = {
  list: { 200: object({ matches: array(object(summary)) }) },
  history: { 200: object({ balls }) },
  step: { 200: object({ ball: object(delivery) }) },
  state: {
    200: object({
      ...summary,
      balls,
      current: card,
      previous: { ...card, nullable: true },
      roster: array(object({ id: number, name: text, team: text })),
      leaderboard: rankingRows,
      chat: array(chatMessage),
    }),
  },
};
