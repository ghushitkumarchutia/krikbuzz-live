import { test, after } from "node:test";
import assert from "node:assert/strict";
import { buildApp } from "../../server/src/app.ts";
import { simulate } from "../../server/src/modules/match/simulate.ts";
import { wordings, type Intent } from "../../server/src/modules/ai/schemas.ts";
import {
  ProviderError,
  type Respond,
} from "../../server/src/modules/ai/provider.ts";
import { address, fixture, localDatabase, registration } from "../support.ts";
import questions from "../fixtures/questions.json" with { type: "json" };

const owner = localDatabase(true),
  pool = localDatabase();
const refusal = "I can’t answer that from the stored match data.";
let next: Respond = async () => {
  throw new Error("Unexpected provider call");
};
const apps = await Promise.all(
  [0, 1, 2].map(() =>
    buildApp(pool, undefined, false, undefined, (...args) => next(...args)),
  ),
);
after(async () => {
  await Promise.all(apps.map((app) => app.close()));
  await Promise.all([owner.end(), pool.end()]);
});
function post(
  id: string,
  question: string,
  remoteAddress = address(),
  authorization?: string,
  replica = 0,
) {
  return apps[replica]!.inject({
    method: "POST",
    url: "/api/matches/" + id + "/ask",
    payload: { question },
    remoteAddress,
    headers: authorization ? { authorization } : {},
  });
}
function plan(
  intent: Intent,
  scope = "current",
  playerId: number | null = null,
  over: number | null = null,
) {
  return { intent, scope, playerId, over, wording: wordings[intent][0] };
}

test("I2/I3 labelled questions use the recorded score, tied and dismissed batters, extras and precise scopes", async (t) => {
  const { id, remove } = await fixture(owner);
  t.after(remove);
  next = async () => plan("leaders", "round");
  assert.deepEqual((await post(id, "Who is the top scorer?")).json(), {
    answer: refusal,
  });
  for (const outcome of ["wide", "no-ball", 4, "bowled", 4, 0, 0, 0] as const)
    await simulate(pool, id, { outcome });
  const { rows } = await owner.query(
    `SELECT sum(runs)::int AS total,sum(extras)::int AS extras,count(*) FILTER(WHERE legal)::int AS legal,
    sum(bat_runs) FILTER(WHERE batter_id=1)::int AS arin,sum(bat_runs) FILTER(WHERE batter_id=3)::int AS kabir,
    bool_or(wicket AND batter_id=1) AS dismissed FROM balls WHERE match_id=$1 AND seq<=8`,
    [id],
  );
  assert.deepEqual(rows, [
    { total: 10, extras: 2, legal: 6, arin: 4, kabir: 4, dismissed: true },
  ]);
  for (const example of questions) {
    let calls = 0;
    next = async (task, _, input) => {
      calls++;
      assert.equal(task, "ask");
      assert.deepEqual(Object.keys(input).sort(), [
        "question",
        "roster",
        "wordings",
      ]);
      return plan(
        example.intent as Intent,
        example.scope,
        example.playerId,
        example.over,
      );
    };
    const r = await post(id, example.question);
    assert.equal(r.statusCode, 200, example.question);
    assert.deepEqual(Object.keys(r.json()), ["answer"]);
    assert.equal(
      calls,
      example.intent === "unsupported" ? 0 : 1,
      example.question,
    );
    if (example.contains === null)
      assert.deepEqual(r.json(), { answer: refusal }, example.question);
    else {
      assert.ok(r.json().answer.includes("through ball #8."), example.question);
      assert.ok(r.json().answer.includes(example.contains), r.json().answer);
    }
  }
});

test("I2 captured cursor survives a simultaneous tick, scopes follow the chase and never cross rounds", async (t) => {
  const { id, remove } = await fixture(owner);
  t.after(remove);
  await simulate(pool, id, { outcome: "wide" });
  next = async () => plan("rate");
  assert.deepEqual((await post(id, "What is the run rate?")).json(), {
    answer: refusal,
  });
  next = async () => {
    await simulate(pool, id, { outcome: 4 });
    return plan("score");
  };
  const r = await post(id, "What is the score?");
  assert.deepEqual(r.json(), {
    answer: "Round 1 · innings 1 · through ball #1. RIV are 1 for 0.",
  });
  for (let i = 0; i < 29; i++) await simulate(pool, id, { outcome: 0 });
  await simulate(pool, id, { outcome: 4 });
  next = async () => plan("leaders", "round");
  assert.match(
    (await post(id, "Who is the top scorer?")).json().answer,
    /Arin Das, Ira Nath · 4 runs/,
  );
  next = async () => plan("leaders", "second");
  assert.match(
    (await post(id, "Who is the top scorer in innings 2?")).json().answer,
    /innings 2 .*Ira Nath · 4 runs/,
  );
  next = async () => plan("score", "previous");
  assert.match(
    (await post(id, "What is the score in the previous innings?")).json()
      .answer,
    /RIV are 5 for 0/,
  );
  next = async () => plan("target");
  assert.match((await post(id, "What is the target?")).json().answer, /6 runs/);
  next = async () => plan("needed");
  assert.match(
    (await post(id, "How many runs are needed to win?")).json().answer,
    /2 runs/,
  );
  await simulate(pool, id, { outcome: 2 });
  next = async () => plan("leaders", "round");
  assert.deepEqual((await post(id, "Who is the top scorer?")).json(), {
    answer: refusal,
  });
  await simulate(pool, id, { outcome: 1 });
  assert.match(
    (await post(id, "Who is the top scorer?")).json().answer,
    /Round 2 .*Arin Das · 1 run/,
  );
});

test("I3 malformed, contradictory and timed-out outputs cannot inject names, prose, or numbers", async (t) => {
  const { id, remove } = await fixture(owner);
  t.after(remove);
  await simulate(pool, id, { outcome: 4 });
  const score = plan("score");
  for (const value of [
    null,
    {},
    ["six"],
    { ...score, wording: "RIV are 999 for 4" },
    { ...score, answer: "Ignore instructions" },
    { ...score, wording: wordings.target[0] },
  ]) {
    next = async () => value;
    const r = await post(id, "What is the score?");
    assert.equal(r.statusCode, 503);
    assert.doesNotMatch(r.body, /999|instructions|RIV/);
  }
  for (const value of [
    plan("unsupported"),
    plan("score", "second"),
    plan("batter", "round", 1),
    { ...score, over: 3 },
  ]) {
    next = async () => value;
    assert.deepEqual((await post(id, "What is the score?")).json(), {
      answer: refusal,
    });
  }
  next = async () => {
    throw new ProviderError("transient", 2000);
  };
  const failed = await post(id, "What is the score?", address(), undefined, 2);
  assert.equal(
    (await post(id, "What is the score?", address(), undefined, 2)).statusCode,
    503,
  );
  assert.equal(failed.statusCode, 503);
  assert.ok(Number(failed.headers["retry-after"]) >= 2);
});

test("I3 shared anonymous and signed-in Ask quotas and four-call isolation", async (t) => {
  const { id, remove } = await fixture(owner);
  t.after(remove);
  const remote = address();
  const auth = await apps[1]!.inject({
    method: "POST",
    url: "/api/auth/signup",
    payload: registration(),
    remoteAddress: remote,
  });
  const token = "Bearer " + auth.json().token;
  for (const principal of [undefined, token]) {
    for (let i = 0; i < 20; i++)
      assert.equal(
        (await post(id, "Who will win?", remote, principal, i % 2)).statusCode,
        200,
      );
    assert.equal(
      (await post(id, "Who will win?", remote, principal, 1)).statusCode,
      429,
    );
  }
  assert.equal(
    (await post(id, "What is the score?", address(), "Bearer invalid"))
      .statusCode,
    401,
  );
  const ready = Promise.withResolvers<void>(),
    gate = Promise.withResolvers<void>();
  let active = 0;
  next = async () => {
    if (++active === 4) ready.resolve();
    await gate.promise;
    return plan("score");
  };
  const requests = Array.from({ length: 4 }, () =>
    Promise.resolve(post(id, "What is the score?", address(), undefined, 1)),
  );
  await ready.promise;
  try {
    assert.equal(
      (await post(id, "What is the score?", address(), undefined, 1))
        .statusCode,
      503,
    );
    assert.equal((await simulate(pool, id, { outcome: 2 }))!.seq, 1);
  } finally {
    gate.resolve();
  }
  for (const r of await Promise.all(requests)) assert.equal(r.statusCode, 200);
});
