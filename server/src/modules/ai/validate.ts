import type { Facts } from "./schemas.ts";
import { vocabulary, endings } from "./prompts.ts";

export function verifiedLine(output: unknown, ball: Facts) {
  if (
    !output ||
    typeof output !== "object" ||
    Object.keys(output).length !== 1 ||
    !("line" in output) ||
    typeof output.line !== "string"
  )
    return null;
  const raw = output.line;
  if (raw.length > 140 || /[\r\n]/.test(raw)) return null;
  const text = raw.replace(/[.!]$/, "");
  if (
    !vocabulary(ball).some(
      (open) =>
        text === open ||
        endings(ball).some((end) => text === open + ", " + end),
    )
  )
    return null;
  const slots: Record<string, string> = {
    batter: ball.batter,
    bowler: ball.bowler,
    runs: String(ball.batRuns),
    extras: String(ball.extras),
  };
  const line = raw.replace(
    /\{(batter|bowler|extras|runs)\}/g,
    (_, key: string) => slots[key]!,
  );
  return line.length <= 140 && !/[\r\n{}]/.test(line) ? line : null;
}
