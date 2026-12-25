# Technical walkthrough

Use the [architecture](../ARCHITECTURE.md), [contracts](contract.md), [verification record](verification.md) and [runbook](../ops/runbook.md). Rehearse against the actual build. Keep authorization headers, account data, push endpoints, audio and provider keys out of the screen share. Identify synthetic tests before showing them.

| Minutes | Demonstration and code to open                                                                                                                                                                                                                                                                        |
| ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0–2     | In a clean browser open the public demo. Identify freshness, sequence and score. Trace [the scorer](../server/src/modules/match/scoring.ts) and [delivery transaction](../server/src/modules/match/simulate.ts) from two competing timers to one durable attempt. Explain batting runs versus extras. |
| 2–5     | Disconnect after a known sequence and reconnect while the match advances. Compare HTTP and WebSocket suffixes. Trace [room draining](../server/src/realtime/rooms.ts) and [client ordering](../web/src/features/match/matchReducer.ts).                                                               |
| 5–7     | Make a pick, show the first-attempt lock and explain how a wide at 0.0 closes the window. Use a second browser for settlement. Explain exact, adjacent, opposite and void outcomes. Point to the [role check](../server/src/modules/auth/roles.ts) and shared rolling chat limit.                     |
| 7–10    | Follow one [commentary job](../server/src/workers/jobs.ts) through its lease, validation and revision. Compare a top-scorer answer to the stored snapshot. Ask a future question. Explain 422 versus 429 and 503. Check each of three distinct recap highlights against the closed innings.           |
| 10–12   | Demonstrate a real background wicket, tap and opt-out, a saved card reopened offline, reconnection and a reviewed voice transcript. Keep genuine device evidence ready for a wicket that falls outside the session. Disclose unavailable checks.                                                      |
| 12–15   | Explain the incident below, how Codex helped, a suggestion you independently reviewed and one decision you made. Show the [usage log](../README.md#ai-usage-log) and the worst local latency, then discuss capacity limits.                                                                           |
| 15–20   | Reserve for questions, code navigation and a small change.                                                                                                                                                                                                                                            |

## Three questions to rehearse

1. **What happens after sequence 41?** Reconnect with `since=41`. A subscriber joins paused before the durable head is read. With head 45 it must drain 42–45 before 46. Redis carries hints. Polling repairs a lost hint. Each stream retains its own cursor. The browser only advances after contiguous application. A 1013 close lets a slow consumer recover without unbounded buffers.
2. **Why trust the number?** Trace [Ask](../server/src/modules/ai/ask.ts) from a captured innings and roster to the allowed intent and fact lookup. Show the stored bat runs contributing to a tied top score. Extras affect team totals separately. The model cannot supply arbitrary statistics or SQL. Invalid combinations, missing facts and unsupported questions must never become guesses. A schema alone cannot establish the truth of a number.
3. **What breaks at 100,000 fans?** Start with the [measured frame size](../ARCHITECTURE.md#deployment-and-limits). Explain bandwidth, slow receivers, per-socket memory and synchronized replay pressure. Measure before partitioning fan-out and sharing encoded frames. Keep ordered durable writes and admission limits. Two local hubs do not demonstrate capacity for that audience.

## Incident and change drill

The first integration run returned two unexpected 503 responses in chat. PostgreSQL logged lock timeouts while unrelated suites and a cold build competed. Serializing the application or increasing its production deadline would change the behavior under test. The runner now allows three integration files concurrently. Verify the unchanged 100 contention iterations, cross-hub limit and full suite results in [the evidence](verification.md). The successful rerun supports a contention diagnosis without proving the build was the sole cause.

In a disposable checkout, extend the scoring fixture at a bucket boundary. Predict the failing assertion, run `node --test tests/unit/scoring.test.ts`, correct the fixture and rerun it. Explain why a genuine scoring change must also consider settled historical predictions and the public contract. Keep the exercise out of the submitted branch.

Before the single attempt, time a 15-minute rehearsal with camera and microphone enabled. Check screen-sharing privacy, network, quiet room and power. Only the candidate can complete the interview after submission.

## Debugging prompts

- **The UI missed a ball.** Compare the browser’s contiguous cursor to SQL and the REST suffix. Inspect room heads on both replicas, Redis connectivity, polling and buffered bytes. Preserve the client cursor until the gap is repaired.
- **The same pick was submitted twice.** Trace the actor, target, key and body digest. Check the database uniqueness constraint and the lock ordering with the first attempted delivery. Compare the standings to scored picks.
- **A recap stays pending.** Check the absolute innings number, closing ball, job state, attempts, lease expiry, provider status, validated result and revision. Only retry a parked configuration failure after correction. Keep the original innings and deliveries immutable.
- **The phone shows no alert.** Check secure context, installed profile, permission, owner, registration time, the committed wicket, fan-out, revocation, worker response and TTL. Distinguish push service acceptance from OS display.
- **A recording does not upload.** Check MediaRecorder support, permission, cancellation, elapsed time, silence, signature, size, role and shared quota. Verify that media tracks stop. Inspect only safe status and duration fields.
