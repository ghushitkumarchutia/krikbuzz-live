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
