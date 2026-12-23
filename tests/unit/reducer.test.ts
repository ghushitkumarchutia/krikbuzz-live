import { test } from "node:test";
import assert from "node:assert/strict";
import { sequence } from "../../web/src/features/match/matchReducer.ts";
import type { Snapshot } from "../../shared/contract.ts";
import type { Ball } from "../../shared/events.ts";

const score = {
  status: "active" as const,
  overs: "0.0",
  runs: 0,
  wickets: 0,
  legalBalls: 0,
  runRate: null,
};
const card = {
  innings: 1,
  target: null,
  battingTeam: "RIV",
  score,
  result: null,
  extras: 0,
  players: [],
};
const initial: Snapshot = {
  ...card,
  id: "demo",
  teams: ["RIV", "HIL"],
  status: "live",
  lastSeq: 0,
  lastRev: 0,
  current: card,
  previous: null,
  predictionTarget: { innings: 1, over: 1 },
  leaderboard: [],
  roster: [],
  serverTimeMs: 0,
  balls: [],
  chat: [],
};
function delivery(seq: number): Ball {
  return {
    type: "ball",
    matchId: "demo",
    seq,
    delivery: seq,
    innings: 1,
    over: 1,
    legal: false,
    batRuns: 0,
    extras: 1,
    runs: 1,
    batterId: 1,
    bowlerId: 20,
    kind: "wide",
    wicket: false,
    generatedAtMs: 1000 + seq,
    score: {
      ...score,
      runs: seq,
      battingTeam: "RIV",
      result: null,
      target: null,
    },
    predictionTarget: { innings: 1, over: 2 },
  };
}
test("reducer drains holes, ignores duplicates and applies delayed commentary without replacing scores", () => {
  const seen: number[] = [];
  const stream = sequence(initial, (_, e) => {
    if (e.type === "ball") seen.push(e.seq);
  });
  assert.equal(stream.receive(delivery(3)), "gap");
  stream.receive(delivery(1));
  stream.receive(delivery(1));
  assert.equal(stream.current().lastSeq, 1);
  stream.receive(delivery(2));
  assert.deepEqual(seen, [1, 2, 3]);
  const update = {
    type: "commentary" as const,
    matchId: "demo",
    throughSeq: 3,
    rev: 1,
    payload: { ballSeq: 1, line: "Valid line" },
  };
  assert.equal(stream.receive({ ...update, rev: 2 }), "reconnect");
  assert.equal(stream.receive({ ...update, throughSeq: 5 }), "reconnect");
  stream.receive(update);
  assert.equal(stream.current().balls[0]?.commentary, "Valid line");
  assert.equal(stream.current().score.runs, 3);
  for (let i = 4; i <= 70; i++) stream.receive(delivery(i));
  assert.equal(stream.current().balls.length, 60);
  assert.equal(stream.current().lastSeq, 70);
});
test("excess future records force reconnect from last contiguous sequence", () => {
  const stream = sequence(initial, () => {});
  for (let i = 2; i <= 129; i++)
    assert.equal(stream.receive(delivery(i)), "gap");
  assert.equal(stream.receive(delivery(130)), "reconnect");
  assert.equal(stream.current().lastSeq, 0);
});

test("chat revisions are bounded and deduplicated without moving the delivery cursor", () => {
  const stream = sequence(initial, () => {});
  for (let i = 1; i <= 55; i++) {
    const message = {
      id: String(i),
      rev: i,
      name: "Fan",
      text: "Great play",
      sentAtMs: i,
      userId: "u",
    };
    const event = {
      type: "chat" as const,
      matchId: "demo",
      rev: i,
      throughSeq: 0,
      payload: message,
    };
    assert.equal(stream.receive(event), "ok");
    assert.equal(stream.receive(event), "ok");
  }
  assert.equal(stream.current().lastSeq, 0);
  assert.equal(stream.current().lastRev, 55);
  assert.equal(stream.current().chat.length, 50);
  assert.equal(stream.current().chat[0]?.id, "6");
});
