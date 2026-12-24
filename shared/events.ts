export type Target = { innings: number; over: number };
export type Board = {
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number | null;
  status: "active" | "closed";
};
export type Result = "chase-won" | "tie" | "defended" | null;
export type Ball = Target & {
  type: "ball";
  matchId: string;
  seq: number;
  delivery: number;
  legal: boolean;
  kind: "wide" | "no-ball" | "runs" | "bowled";
  batterId: number;
  bowlerId: number;
  batRuns: number;
  extras: number;
  runs: number;
  wicket: boolean;
  generatedAtMs: number;
  score: Board & { battingTeam: string; target: number | null; result: Result };
  predictionTarget: Target;
};
export type ChatMessage = {
  id: string;
  userId: string;
  name: string;
  text: string;
  sentAtMs: number;
  rev: number;
};
export type Recap = {
  innings: number;
  summary: string;
  highlights: { id: string; text: string }[];
};
export type Update = { matchId: string; rev: number; throughSeq: number } & (
  | { type: "summary"; payload: Recap }
  | { type: "chat"; payload: ChatMessage }
  | { type: "leaderboard"; payload: Target }
  | { type: "commentary"; payload: { ballSeq: number; line: string } }
);
export type Heads = { matchId: string; lastSeq: number; lastRev: number };
export type Notify = (head: Heads) => void;
