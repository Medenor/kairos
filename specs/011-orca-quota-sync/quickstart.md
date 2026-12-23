# Quickstart — Validate Orca quota sync

Run after implementation with Node.js 26 and SQLite available. Use a scratch shared-state backend with a separate port and database, and create two test providers with separate 5 h and 7 d percentage quotas. Keep the existing deployment and login job outside this test.

## Fixture validation

From the repository root:

```bash
npm run lint && npm test && npm run build
npm run quota-sync -- run --dry-run --config ./scratch/orca-presets.json
npm run quota-sync -- run --config ./scratch/orca-presets.json
npm run quota-sync -- status --config ./scratch/orca-presets.json
```

Prepare local fixture presets and corresponding scratch sync mappings using the [contract](contracts/orca-sync.md). Use timestamps relative to the test clock.

| Scenario | Expected result |
| --- | --- |
| Both Orca kinds and four eligible windows | The expected values and resets appear with “From Orca” and each point's age. A second dashboard sees the same readings. |
| Chosen account and a conflicting default series | Only the chosen account's readings are used. Removing that series reports missing data. |
| Classic newer, Orca newer and incoming ties | The expected single winner appears in either source order. Dry-run predicts the same winner without writes. |
| Manual entry at the same or a newer instant | Manual value and attribution are preserved. |
| Concurrent equal-time history rows | Both load orders show the higher-consumption value, its reset and its source badge. If consumption ties, the stable reading ID decides all three. |
| Duplicate, retry and partial failure | No extra history row. Existing repair completes eligible incomplete writes and preserves newer state. |
| Missing window, expired reading or unknown reset | Other eligible windows can update. |
| Unsupported schema in a scratch fixture | The affected source reports `incompatible` and preserves the last good values. A healthy classic source still updates. |
| Payload and compatibility checks | Only existing allowlisted fields are sent. Classic-only configs and the manual-import launcher still work. |

## Live Orca smoke test

1. Configure scratch mappings for the intended local Claude and Codex accounts. Use the real readings file in read-only mode. Record its current selected observations and the time of the check.
2. In Orca, perform a representative Claude chat turn and a representative Codex chat turn. Record the turn timestamps and, if visible, when the UI first shows a changed quota. Check the file at regular intervals and record the embedded observation timestamp and the time each changed point is first seen.
3. If a turn does not change a rounded percentage or reset, record that outcome and observe for up to 30 minutes per provider from its first representative turn. Allow for Orca polling and write batching as described in [research](research.md). If no changed point appears by the deadline, mark the run inconclusive and leave live validation open for that provider.
4. Run the sync on the scratch backend after each changed point is available. Verify provenance and age against the embedded timestamps. Replay the same point and confirm the age was not reset and no history row was added.
5. Record app version, provider, window and timing evidence with local paths, account identifiers and chat contents omitted. Stop the scratch services after verification.

## Verification evidence

The fixture run used a separate loopback port and temporary SQLite database. It exercised the CLI dry-run, run and status commands, both Orca kinds and all four mapped windows, remaining-percentage conversion, independent freshness and reset timestamps, format failure and recovery, and a replay with zero writes. Dashboard rendering tests checked attribution and age, including equal-time rows in both input orders. The payload boundary test captured writes to the configured service.

Live smoke test on Orca 1.4.320, 2026-12-23. Times are UTC. The watcher started at 16:05:35. The operator confirmed both turns without giving exact send times.

| Provider | Window | Observation time | First seen on disk | Isolated dashboard and replay |
| --- | --- | --- | --- | --- |
| Codex | 5 h | 16:06:12 | 16:11:15 | From Orca. Replay preserved the observation timestamp and added zero rows. |
| Claude | 5 h | 16:21:11 | 16:26:15 | From Orca. Replay preserved the observation timestamp and added zero rows. |
