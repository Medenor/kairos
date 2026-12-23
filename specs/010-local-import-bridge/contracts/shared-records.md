# Contract: Shared Records Written by the Sync

The backend is unchanged. The agent uses the existing records API (`POST` and `PUT` under `/workspaces/{id}/records`) like the browser and the runner. Record payloads are untrusted data for readers.

## Live state

`record_type: quota_state`, one record per key, payload `{ "value": <v> }`.

| Logical key | Value |
| --- | --- |
| `{providerId}:{quotaId}` | The converted percentage (a `remaining_pct` quota receives `100 - used`). A number from 0 to 100. |
| `{providerId}:__ts_{quotaId}` | The observation time as an ISO instant (UTC, with `Z`). |
| `{providerId}:__reset_{quotaId}` | The reset instant as an ISO instant. Always present for a synced value. |

Writes use `expected_version` for updates. On `VERSION_CONFLICT` the agent re-reads, re-runs the decision and retries at most twice. A conflict that persists leaves the quota unchanged until the next run, and is not reported as a source problem.

## Reading row

`record_type: snapshot`, logical key `quota-reading:sync-{hash}`, where `hash` is the first 16 hex characters of SHA-256 over `providerId`, `quotaId`, `source` and `observedAt`. Payload:

```json
{
  "id": "quota-reading:sync-0123456789abcdef",
  "providerId": "p_…", "quotaId": "q_…", "label": "…", "type": "consumed_pct",
  "currency": null, "value": 42.5,
  "readAt": "2026-12-23T12:42:37.366Z", "resetAt": "2026-12-23T13:48:37.000Z",
  "source": "codex",
  "window": "7d"
}
```

- Valid per `validReading`; `source` is `codex` or `claude` and `window` is `5h` or `7d`. Both are ignored by readers that do not know them; the dashboard uses `window` to pick the freshness limit after which a synced value is marked old (12 h when absent).
- A create that returns `DUPLICATE_LOGICAL_KEY` means the observation is already stored. It is not an error and must not refresh any age.
- Rows are created once and never edited by the sync. A user can correct one in the dashboard as today.

## Source status

`record_type: routing_config`, logical key `quota-sync-status:codex` or `quota-sync-status:claude`. Payload as in [data-model.md](../data-model.md#source-status), with the envelope `schemaVersion: 1`.

- Created on the first run, then updated with `expected_version`.
- Updated when its meaning changes (`kind`, `scope`, `heartbeatSeconds` or `problem`) or when `checkedAt` is older than the heartbeat. The time fields (`checkedAt`, `lastSuccessAt`, `lastObservedAt`) only move with those writes, so an active source adds at most one revision per heartbeat. A copy is also kept in `sync-status.json` beside `sync.json` (mode 0600) and is the base for the next run.
- A kind that is no longer mapped (removed or skipped in `setup`, or `uninstall`) is retired: the payload becomes `{ "schemaVersion": 1, "kind": "…", "retired": true }`. It is not a valid status, so readers drop it, and the next mapping of that kind overwrites it.
- An HTTP 403 `LAN_ONLY` answer is reported as `backend_rejected` (the machine is outside the allowed subnets), and a network error or timeout as `backend_unreachable`.
- When the service is unreachable the status cannot be published. It is kept locally for `status`, and the dashboard reaches the `silent` state after three heartbeat periods.
- Not a catalogue record: `applyServerRecords` and the catalogue and surplus folds ignore its key. A reader that finds an invalid status record ignores it and shows nothing.

## What the agent never writes

Provider definitions, `catalogue-order`, surplus records, weekly history snapshots, `__last_reset_date`, any quota that is not mapped, and any currency quota.

## What leaves the machine

Percentages, observation and reset instants, the source kind, and status. Never file paths, the source label or id, Codex session or account identifiers, Claude session or transcript fields, or raw records.
