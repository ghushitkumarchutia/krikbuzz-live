import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import type { Match } from "../shared/contract.ts";

export async function traffic(origin: string, errors: string[]) {
  const mode = process.env.LOAD_TRAFFIC ?? "baseline";
  if (mode === "baseline") return;
  if (
    !["mixed", "outage"].includes(mode) ||
    process.env.RUN_WRITE_LOAD !== "yes"
  )
    throw new Error(
      "Write traffic requires an explicit load profile and authorization.",
    );
  if (mode === "outage" && new URL(origin).hostname !== "localhost")
    throw new Error("Use the local isolated stack for provider outages.");
  const counts = {
    mode,
    accepted: 0,
    closed: 0,
    chat: 0,
    ask: 0,
    unavailable: 0,
  };
  const endpoint = origin + "/api/matches/demo/";
  let token = "";
  const post = (url: string, body: object) =>
    fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { authorization: "Bearer " + token } : {}),
      },
      body: JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(8000),
    });
  const account = await post(origin + "/api/auth/signup", {
    name: "Load check",
    email: randomUUID() + "@example.invalid",
    password: randomUUID(),
  });
  if (!account.ok) throw new Error("Load account unavailable");
  token = ((await account.json()) as { token: string }).token;
  let picked = "";
  const controller = new AbortController();
  async function exercise() {
    while (!controller.signal.aborted) {
      try {
        const res = await fetch(origin + "/api/matches", {
          signal: AbortSignal.timeout(5000),
          redirect: "error",
        });
        const match = ((await res.json()) as { matches: Match[] }).matches.find(
          (m) => m.id === "demo",
        );
        if (!match) throw new Error();
        const target = JSON.stringify(match.predictionTarget);
        if (target !== picked) {
          const pick = await post(endpoint + "predictions", {
            ...match.predictionTarget,
            bucket: "6–10",
          });
          if (pick.ok) {
            picked = target;
            counts.accepted++;
          } else if (pick.status === 409) counts.closed++;
          else errors.push("prediction " + pick.status);
          await pick.body?.cancel();
        }
        await Promise.all(
          (["chat", "ask"] as const).map(async (operation) => {
            const response = await post(
              endpoint + operation,
              operation === "chat"
                ? { text: "Following the match." }
                : { question: "Who is the top scorer?" },
            );
            const data = (await response.json()) as {
              answer?: string;
              message?: { id: string };
            };
            if (response.status === 503 && mode === "outage")
              counts.unavailable++;
            else if (
              mode === "mixed" &&
              response.ok &&
              (operation === "chat" ? data.message?.id : data.answer)
            )
              counts[operation]++;
            else errors.push(operation + " " + response.status);
          }),
        );
      } catch {
        errors.push("Mixed traffic failed");
      }
      await sleep(6000, undefined, { signal: controller.signal }).catch(
        () => {},
      );
    }
  }
  const work = exercise();
  return async () => {
    controller.abort();
    await work;
    if (
      !counts.accepted ||
      (mode === "mixed" ? !counts.chat || !counts.ask : !counts.unavailable)
    )
      errors.push("Incomplete mixed traffic");
    return counts;
  };
}
