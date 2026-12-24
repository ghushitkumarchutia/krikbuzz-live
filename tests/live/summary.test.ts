import { test } from "node:test";
import assert from "node:assert/strict";
import { secret } from "../../server/src/config/env.ts";
import { evidence, summarize } from "../../server/src/modules/ai/summary.ts";
import { simulate } from "../../server/src/modules/match/simulate.ts";
import { localDatabase, fixture } from "../support.ts";

test(
  "I4 provider writes three evidence-backed highlights for normal, chase and all-out endings",
  {
    skip:
      process.env.RUN_PROVIDER_CHECKS !== "yes" ||
      process.env.RUN_SUMMARY_CHECKS !== "yes",
  },
  async (t) => {
    const owner = localDatabase(true),
      api = localDatabase();
    const { id, remove } = await fixture(owner);
    t.after(async () => {
      await remove();
      await Promise.all([owner.end(), api.end()]);
    });
    for (let n = 0; n < 30; n++)
      await simulate(api, id, { outcome: n === 0 ? 4 : 0 });
    await simulate(api, id, { outcome: 6 });
    for (let n = 0; n < 10; n++) await simulate(api, id, { outcome: "bowled" });
    for (const innings of [1, 2, 3]) {
      const facts = await evidence(api, id, innings);
      const recap = await summarize(
        secret("OPENAI_API_KEY_FILE"),
        "gpt-6-luna",
        facts,
      );
      assert.equal(new Set(recap.highlights.map((h) => h.id)).size, 3);
      assert.match(
        recap.summary,
        innings === 1
          ? /4\/0|4 for 0/
          : innings === 2
            ? /6\/0|6 for 0/
            : /0\/10|0 for 10/,
      );
    }
  },
);
