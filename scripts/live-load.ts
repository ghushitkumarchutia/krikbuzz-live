import { mkdirSync, writeFileSync } from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
import { WebSocket } from "ws";
import { traffic } from "./mixed.ts";
import { probe, target } from "./probe.ts";

const origin = target();
const url = origin.replace(/^https:/, "wss:");
const count = 50;
const duration = Number(process.env.LOAD_SECONDS ?? 600) * 1000;
if (!Number.isSafeInteger(duration) || duration < 10000)
  throw new RangeError("Invalid duration");
const start = Date.now();
const mono = performance.now();
const samples: Awaited<ReturnType<typeof probe>>[] = [];
async function calibrate() {
  for (let i = 0; i < 5; i++) samples.push(await probe());
  return samples.at(-1)!;
}
const cursor = Math.max(0, (await calibrate()).seq - 2);
const errors: string[] = [];
let finished = false;
type Observation = {
  seq: number;
  generatedAtMs: number;
  received: number;
  parsed: number;
};
function join(index: number) {
  const client = new WebSocket(url + "/ws?matchId=demo&since=" + cursor, {
    handshakeTimeout: 10000,
    perMessageDeflate: false,
  });
  const data = { index, connection: "", events: [] as Observation[] };
  client.on("upgrade", (res) => {
    data.connection = String(res.headers["x-connection-id"] ?? "");
  });
  client.on("error", () => errors.push("error " + index));
  client.on("close", () => {
    if (!finished) errors.push("closed " + index);
  });
  client.on("message", (bytes, binary) => {
    const received = Date.now();
    try {
      const ball = JSON.parse(bytes.toString());
      const parsed = Date.now();
      if (
        binary ||
        ball.type !== "ball" ||
        ball.matchId !== "demo" ||
        !Number.isSafeInteger(ball.seq) ||
        !Number.isSafeInteger(ball.generatedAtMs)
      )
        throw new Error();
      data.events.push({
        seq: ball.seq,
        generatedAtMs: ball.generatedAtMs,
        received,
        parsed,
      });
    } catch {
      errors.push("invalid " + index);
    }
  });
  return { client, data };
}
let finishTraffic = await traffic(origin, errors);
const clients = Array.from({ length: count }, (_, i) => join(i));
const observations = clients.map((c) => c.data);
const dir = ".local/live-" + start;
mkdirSync(dir, { mode: 0o700, recursive: true });
try {
  let baseline = await probe();
  while (
    !observations.every(
      (c) => c.connection && (c.events.at(-1)?.seq ?? cursor) >= baseline.seq,
    )
  ) {
    if (Date.now() - start > 15000 || errors.length)
      throw new Error("Connection or catch-up failed");
    await wait(50);
  }
  baseline = await calibrate();
  const begin = baseline.b;
  const first = baseline.seq + 1;
  const ids = observations.map((c) => c.connection);
  if (
    new Set(ids).size !== count ||
    !["api-a-", "api-b-"].every((prefix) =>
      ids.some((id) => id.startsWith(prefix)),
    )
  )
    errors.push("Missing hub or duplicate connection ID");
  console.log({
    dir,
    origin,
    first,
    connections: count,
    apiA: ids.filter((id) => id.startsWith("api-a-")).length,
  });
  let end = baseline;
  do {
    await wait(Math.min(5000, duration));
    end = await calibrate();
    if (Math.abs(Date.now() - start - (performance.now() - mono)) > 25)
      if (!errors.includes("Clock step")) errors.push("Clock step");
    if (end.b - begin > duration + 120000) throw new Error("Run stalled");
  } while (
    end.b - begin < duration ||
    end.seq - first + 1 < Math.ceil(duration / 2500)
  );
  await wait(1100);
  await calibrate();
  finished = true;
  const last = end.seq;
  const allowance = 5;
  const times: { delay: number; seq: number; client: number }[] = [];
  let uncertain = 0;
  let gaps = 0,
    duplicates = 0,
    reordered = 0,
    late = 0;
  const counts: number[] = [];
  const spread = new Map<number, number[]>();
  for (const c of observations) {
    let prev = cursor;
    const seen = new Set<number>();
    let n = 0;
    for (const e of c.events) {
      if (seen.has(e.seq)) duplicates++;
      else if (e.seq < prev) reordered++;
      if (e.seq > prev + 1) gaps += e.seq - prev - 1;
      seen.add(e.seq);
      prev = e.seq;
      if (e.seq < first || e.seq > last) continue;
      n++;
      const near = samples.filter((s) => Math.abs(s.b - e.parsed) < 7500);
      const best = near.sort((a, b) => a.hi - a.lo - (b.hi - b.lo))[0];
      if (
        !best ||
        near.some(
          (s) => s.lo > best.hi + allowance || s.hi < best.lo - allowance,
        )
      ) {
        uncertain++;
        if (!best) continue;
      }
      const delay = e.parsed + best.hi - e.generatedAtMs + allowance;
      if (delay >= 1000) late++;
      times.push({ delay, seq: e.seq, client: c.index });
      const seenTimes = spread.get(e.seq) ?? [];
      seenTimes.push(e.parsed);
      spread.set(e.seq, seenTimes);
    }
    if (prev < last) gaps += last - prev;
    counts.push(n);
  }
  times.sort((a, b) => a.delay - b.delay);
  const p = (n: number) => times[Math.ceil(times.length * n) - 1]?.delay;
  const worst = times.at(-1);
  if (uncertain) errors.push("Uncertain clock offset");
  const activity = await finishTraffic?.();
  finishTraffic = undefined;
  const summary = {
    activity,
    timingValid: uncertain === 0 && !errors.includes("Clock step"),
    uncertain,
    origin,
    release: process.env.RELEASE_SHA ?? "local",
    region: process.env.LOAD_REGION ?? "local",
    first,
    last,
    elapsedMs: end.b - begin,
    allowance,
    clients: count,
    expected: count * (last - first + 1),
    actual: times.length,
    counts,
    gaps,
    duplicates,
    reordered,
    late,
    errors,
    p50: p(0.5),
    p95: p(0.95),
    p99: p(0.99),
    worst,
    maxSpread: Math.max(
      ...Array.from(spread.values(), (t) => Math.max(...t) - Math.min(...t)),
    ),
  };
  console.log(JSON.stringify(summary));
  writeFileSync(dir + "/summary.json", JSON.stringify(summary, null, 2));
  if (
    gaps + duplicates + reordered + late + errors.length ||
    summary.actual !== summary.expected
  )
    process.exitCode = 1;
} finally {
  finished = true;
  await finishTraffic?.();
  for (const { client } of clients) client.terminate();
  writeFileSync(
    dir + "/observations.json",
    JSON.stringify({ cursor, samples, observations, errors }),
  );
}
