import { evidence, summarize } from "../modules/ai/summary.ts";
import type { Pool } from "pg";
import type { Notify } from "../../../shared/events.ts";
import { facts } from "../modules/ai/commentary.ts";
import { ProviderError, generate } from "../modules/ai/provider.ts";
import { complete, fail, type Job } from "./jobs.ts";

export async function dispatch(
  pool: Pool,
  job: Job,
  notify: Notify,
  produce:
    | ((ball: Awaited<ReturnType<typeof facts>>) => ReturnType<typeof generate>)
    | { key: string; model: string },
) {
  try {
    if (typeof produce !== "function") {
      const facts = await evidence(pool, job.match_id, Number(job.source_key));
      await complete(
        pool,
        job,
        await summarize(produce.key, produce.model, facts),
        notify,
      );
      return;
    }
    const input = await facts(pool, job.match_id, Number(job.source_key));
    const result = await produce(input);
    await complete(pool, job, result, notify);
  } catch (error) {
    const issue =
      error instanceof ProviderError ? error : new ProviderError("transient");
    const { park, wait } = await fail(pool, job, issue);
    console.warn(
      JSON.stringify({
        task: typeof produce !== "function" ? "summary" : "commentary",
        match: job.match_id,
        seq: job.source_key,
        attempt: job.attempts,
        code: issue.code,
        parked: park,
      }),
    );
    return { code: issue.code, wait, park };
  }
}
