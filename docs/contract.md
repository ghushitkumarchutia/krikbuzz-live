# HTTP and WebSocket contract notes

The [HTTP table](../README.md#local-https-and-verification), [fixture](../tests/fixtures/contract.json), [shared types](../shared/contract.ts) and [event union](../shared/events.ts) define the client surface. Run `npm run test:contract` against the local services. Keep `demo`, `since`, `seq`, `0–5`, `6–10`, `11+` and existing envelopes unchanged.

## Ordered updates

`/ws?matchId=demo&since=17` sends only balls after 17. Adding `&updatesSince=8` opts into chat, leaderboard, commentary and summary frames after revision 8. They have no top-level `seq`. Apply only when the matching ball prefix has reached `throughSeq`. The following is an illustrative shape for a one-wide chase, not provider evidence.

```json
{
  "type": "summary",
  "matchId": "demo",
  "rev": 9,
  "throughSeq": 31,
  "payload": {
    "innings": 2,
    "summary": "HIL finished on 1/0. HIL reached the target of 1.",
    "highlights": [
      { "id": "extras", "text": "Extras contributed 1." },
      { "id": "balls", "text": "Legal balls faced: 0." },
      { "id": "result", "text": "HIL reached the target of 1." }
    ]
  }
}
```

`GET /api/matches/demo/state` exposes `recap` and `summaryFailed` on cards. A closed card with no recap and no failure is pending. A summary update can arrive after the next innings starts. Match by absolute innings, never by the current on-screen position.

## Fan-only extensions

Use a Bearer session over HTTPS. Do not put tokens in URLs. Return failures through the ordinary error envelope.

| Operation                                                     | Wire behavior                                                                                                                                                                                                             |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /api/matches/demo/voice`                                | Raw `audio/webm` or `audio/mp4` up to 1 MiB. Response `{"transcript":"Who is the top scorer?"}`. Invalid container 400 or 415, oversized body 413, unreadable speech 422, exhausted budget 429, provider unavailable 503. |
| `POST /api/matches/demo/ask`                                  | After user review send `{"question":"Who is the top scorer?"}`. Preserve the public text route and its `answer` envelope. No automatic submission.                                                                        |
| `GET /api/push-config`                                        | Public `publicKey` string or null. No authentication or private key needed.                                                                                                                                               |
| `POST /api/matches/demo/push-subscriptions`                   | Send the browser endpoint and `keys` containing only `auth` and `p256dh`. Return an opaque `subscriptionId`. Repeat registration by the same owner is idempotent. Another owner receives 409.                             |
| `DELETE /api/matches/demo/push-subscriptions/:subscriptionId` | Return the revoked ID to the owner. Foreign or unknown ID returns 404.                                                                                                                                                    |

A push contains only match ID, sequence, innings, team, runs, wickets and expiry. A click returns to the demo score. Background delivery is separate from WebSocket replay.
