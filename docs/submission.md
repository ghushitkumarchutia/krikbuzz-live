# Krikbuzz Live submission checklist

**Hold submission.** This is a local assessment of the working tree based on `021d239`, checked 24 December 2026. The organizer evaluates mandatory functionality on the deployed link. The table records published weights, not awarded points. The project and walkthrough each contribute 50%. No separate weight is specified for G1 or G2.

- **Public repository** · [ghushitkumarchutia/krikbuzz-live](https://github.com/ghushitkumarchutia/krikbuzz-live) opened in signed-out Chromium. The public revision lacks these uncommitted changes.
- **Live application** · No public HTTPS origin supplied or verified. Local Caddy and Docker results cannot establish public availability.
- **Deadline** · The supplied submission section and [organizer rules](https://acciojob.com/aiopen/rules) say 26 December at 11:59 PM. The dashboard transcription says 27 December at 11:59 PM IST. Plan for the earlier cutoff in IST and confirm the portal before submission. Keep the site running through 31 January 2027.

## Acceptance by evaluation area

| Requirement                                |    Points | Verified locally                                                                                                                                                                                    | Outstanding on the actual release                                                                                                                   |
| ------------------------------------------ | --------: | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| M1 · Auth and roles                        |        10 | Registration, Argon2id, session revocation, role injection checks, two distinct fan logins and fan simulation denial                                                                                | Recheck both [public logins](../README.md#test-logins), sign-out and private admin access                                                           |
| M2 · Live feed and data model              |        12 | Independent 10,000-attempt scoring fixture, 205 closed innings audited, 749 deliveries without viewers in 30 minutes (2.589 s maximum gap), restart persistence and ascending replay                | Verify continuous `demo` cadence, loop boundaries and overnight monitoring                                                                          |
| M3 · Realtime                              |        20 | Two calibrated 50-client checks, 12,400/12,400 each, 198 ms baseline and 138 ms outage maxima, reconnect after 1, 10, 100 and 521 missed balls, slow-client recovery and REST comparison            | Independent public TLS runs, baseline and successful mixed traffic, every client under 1 s                                                          |
| M4 · Predictions and leaderboard           |        15 | One winner among 100 competing requests, illegal first attempt locks, nine outcomes, voids, ranks and live settlement                                                                               | Repeat on deployed hubs with independent accounts                                                                                                   |
| M5 · Fan chat                              |        10 | Five sends in 10 s, sixth rejected, two-hub replay, 100 contention iterations, controlled 422 and fail-closed 503                                                                                   | Real moderation corpus, allowed message delivery, rejected content absent from storage and logs                                                     |
| M6 · AI features                           |        18 | Fenced commentary jobs, 100 controlled completions, 45 labelled questions, malformed outputs, refusals and timeout tests                                                                            | Funded provider quality, 100 consecutive real lines, zero-viewer work, recovered backlog and live answers                                           |
| Engineering including M7 · Product quality |        15 | Type checks, build, 14 unit, 34 integration, 8 contract, 60 browser passes (24 skipped), keyboard, reflow, offline and failure states. See [measurements](verification.md#day-5-local-verification) | Hosted CI, final SHA, five real commit dates, investigate one incomplete render trace, manual zoom, screen reader, real phone and public deployment |
| G1 · Two Redis-backed hubs                 |         — | Two live hubs, Redis interruption, polling repair, 1012 drain and cross-hub resume                                                                                                                  | Verify both public connection prefixes and advancing Redis counters                                                                                 |
| G2 · Innings summaries                     |         — | Normal close, one-wide chase and all-out fixtures, exactly three distinct grounded highlights and duplicate suppression                                                                             | Real provider on all three endings and card update after rollover                                                                                   |
| Bonus · B1, B2, B3                         | +30 total | VAPID signing and expiry, offline cached card and replay, microphone denial, review, editing and cancellation under browser test controls                                                           | OS wicket receipt, tap and unsubscribe, installed offline reopen in airplane mode, spoken question with real transcription and grounded answer      |

The published base is 100 points. Refer to the [HTTP and WebSocket contracts](contract.md), [architecture](../ARCHITECTURE.md), [runbook](../ops/runbook.md) and [local evidence](verification.md#day-5-local-verification) for the exact test boundaries.

## Release and handoff

- [x] Check the public repository anonymously and build its current committed revision from a clean clone.
- [x] Check the candidate locally with AI and push delivery disabled. Keep test transports out of production.
- [ ] Complete developer review of diffs, dependencies, ownership, AI assistance and actual commit references. The public history has 22 commits across 21–24 December. Preserve genuine dates. Never backdate or add an empty commit.
- [ ] Resolve the account billing restriction reported by [GitHub Actions](https://github.com/ghushitkumarchutia/krikbuzz-live/actions/runs/51531836611). Verify green CI and rescan files and all refs after publishing the reviewed changes.
- [ ] Verify approved host, DNS, TLS, firewall, running image IDs, web hashes, API health, worker leases and data continuity. Use the same reviewed revision for release and rollback tests. Restore an encrypted off-host snapshot, test alerts and confirm funding and ownership through review.
- [ ] Exercise every row above in a signed-out browser or appropriate signed-in device profile. Confirm exact response envelopes and ordered plain `ball` frames. Retain redacted SQL comparisons, worst timing and device evidence. Repeat affected checks after changes.
- [ ] Record the verified live URL in README and here. Open both submission links from another network. Rehearse [the walkthrough](walkthrough.md) with a timer and check camera, mic, connection and privacy.
- [ ] Enter the public repository, verified live link and three lines in the official portal. Verify saved values, record the receipt and time privately, then complete the single 15–20 minute camera-and-microphone walkthrough. Confirm monitoring and availability through review.

## Three-line draft for the portal

Use only after live verification.

> Krikbuzz Live streams a continuous cricket match with a mobile scorecard and ordered replay after a disconnect.<br>
> Fans predict over totals, follow live rankings, chat with AI moderation and ask questions by text or voice.<br>
> Ball-by-ball AI commentary, three innings highlights, wicket alerts and an offline scorecard help fans follow the match.
