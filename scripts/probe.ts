import { statSync, statfsSync } from "node:fs";
import type { Snapshot, Match } from "../shared/contract.ts";

export function target() {
  const origin = process.env.TARGET_ORIGIN;
  if (
    !origin ||
    !origin.startsWith("https://") ||
    new URL(origin).origin !== origin
  )
    throw new Error("Set TARGET_ORIGIN to an explicit HTTPS origin");
  return origin;
}

export async function probe() {
  const a = Date.now();
  const response = await fetch(target() + "/api/matches", {
    redirect: "error",
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw new Error("Probe failed " + response.status);
  const match = ((await response.json()) as { matches: Match[] }).matches.find(
    (m) => m.id === "demo",
  );
  const b = Date.now();
  if (
    !match ||
    !Number.isSafeInteger(match.serverTimeMs) ||
    !Number.isSafeInteger(match.lastSeq)
  )
    throw new Error("Missing demo or server time");
  return {
    a,
    b,
    lo: match.serverTimeMs - b,
    hi: match.serverTimeMs - a,
    seq: match.lastSeq,
  };
}

if (import.meta.main) {
  const url = target();
  const health = await fetch(url + "/api/health", {
    redirect: "error",
    signal: AbortSignal.timeout(5000),
  });
  if (!health.ok || JSON.stringify(await health.json()) !== '{"status":"ok"}')
    throw new Error("Health failed");
  const start = await probe();
  console.log(start);
  await new Promise((resolve) => setTimeout(resolve, 3100));
  const end = await probe();
  if (end.seq <= start.seq) throw new Error("Stalled demo");
  console.log(end);
  const current = await fetch(url + "/api/matches/demo/state", {
    signal: AbortSignal.timeout(5000),
    redirect: "error",
  });
  if (!current.ok) throw new Error("Snapshot unavailable");
  const state = (await current.json()) as Snapshot;
  const last = state.balls.at(-1);
  if (!last || last.seq !== state.lastSeq)
    throw new Error("Missing latest ball");
  const age = state.serverTimeMs - last.generatedAtMs;
  const maxGap = Math.max(
    ...state.balls
      .slice(1)
      .map((b, i) => b.generatedAtMs - state.balls[i]!.generatedAtMs),
  );
  console.log({ latest: state.lastSeq, age, maxGap });
  if (age > 3000 || maxGap > 3000)
    throw new Error("Delivery gap above 3 seconds");
  if (
    process.env.BACKUP_STAMP &&
    Date.now() - statSync(process.env.BACKUP_STAMP).mtimeMs > 5400000
  )
    throw new Error("Last successful backup is over 90 minutes old");
  if (process.env.DISK_PATH) {
    const disk = statfsSync(process.env.DISK_PATH);
    if (disk.bavail <= disk.blocks * 0.25)
      throw new Error("Storage above 75 percent");
  }
}
