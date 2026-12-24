import type { Ball, Board, Target, Result, ChatMessage } from "./events.ts";
import type { Bucket } from "./cricket.ts";

export type PickRequest = Target & { bucket: Bucket };
export type Prediction = PickRequest & {
  state: "pending" | "scored" | "void";
  points: number | null;
};
export type Ranking = {
  rank: number;
  userId: string;
  name: string;
  points: number;
};
export type Delivery = Ball & {
  commentary: string | null;
  commentaryStatus: "ready" | "pending" | "failed";
};
export type Card = {
  innings: number;
  battingTeam: string;
  target: number | null;
  score: Board;
  result: Result;
  extras: number;
  recap?: import("./events.ts").Recap | null;
  summaryFailed?: boolean;
  players: { id: number; name: string; runs: number; out: boolean }[];
};
export type Match = {
  id: string;
  teams: [string, string];
  status: "live";
  lastSeq: number;
  lastRev: number;
  innings: number;
  battingTeam: string;
  target: number | null;
  score: Board;
  predictionTarget: Target;
  serverTimeMs: number;
};
export type Snapshot = Match & {
  current: Card;
  previous: Card | null;
  balls: Delivery[];
  chat: ChatMessage[];
  leaderboard: Ranking[];
  roster: { id: number; name: string; team: string }[];
};

export type HealthResponse = { status: "ok" };

export type Role = "fan" | "admin";
export type User = { id: string; name: string; email: string; role: Role };
export type LoginRequest = { email: string; password: string };
export type SignupRequest = LoginRequest & { name: string };
export type AuthResponse = { token: string; user: User };
