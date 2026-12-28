# Data Model: Automatic Local Quota Sync

## Sync configuration (`sync.json`, machine-local, mode 0600)

| Field | Rule |
| --- | --- |
| `schemaVersion` | `1`. Anything else is rejected as incompatible. |
| `apiBase` | `http(s)` URL including the API prefix, for example the shared service on the LAN. |
| `intervalSeconds` | Optional integer from 60 to 3600, default 300. Drives the login job and the status heartbeat. |
| `workspaceId` | Optional. When absent the default workspace is resolved at run time. |
| `mappings` | Object keyed by a source `id` from the 009 presets file. Each value holds `kind` (`codex` or `claude`, written by `setup`, so a source removed from the presets file can still be reported), `providerId` (`p_…`) and `windows`: `5h` and `7d` to a quota id (`q_…`). At least one window. A quota is mapped at most once. |

Validation reuses `validateBinding` from `src/localImport/model.js` against the live catalogue: the provider must be active, each quota must exist and be a percentage quota.

## Candidate write (in memory)

| Field | Meaning |
| --- | --- |
| `providerId`, `quotaId`, `type` | Target. |
| `value` | `toQuotaValue(quota, usedPct)`, so a `remaining_pct` quota gets `100 - used`. |
| `observedAt`, `resetAt` | From the normalized observation. `resetAt` required (usable windows only). |
| `source` | `codex` or `claude`. |

### Decision (`decideWrite`)

Inputs: candidate and the effective current reading of that quota (the dashboard's `currentReadings` result). Output: `{ write: true }` or `{ write: false, reason }`.

| Condition | Result |
| --- | --- |
| Window status is not `usable` (stale, expired, invalid, unknown reset, missing) | skip with that reason |
| Quota missing, not a percentage quota or type changed | skip, `mapping_broken` |
| `observedAt` equals the effective reading time and the value and reset match | skip, `duplicate` |
| `observedAt` is not after the effective reading time | skip, `newer_saved` |
| Source is `claude` and usage is lower than the effective reading for the same reset (an idle session repeating its last response) | skip, `lower_than_saved` |
| Otherwise | write |

## Records written

See [contracts/shared-records.md](contracts/shared-records.md).

- **Live state** (`quota_state`): value, stamp and reset of the quota, as a manual entry writes them.
- **Reading row** (`snapshot`, key `quota-reading:…`): the same fields as a manual reading plus optional `source` and `window`.
- **Source status** (`routing_config`, key `quota-sync-status:{kind}`).

## Source status

| Field | Rule |
| --- | --- |
| `schemaVersion` | `1` |
| `kind` | `codex` or `claude` |
| `checkedAt` | Time of the last run that reached a decision for this source. |
| `lastSuccessAt` | Last run that wrote or confirmed a usable reading. `null` before the first. |
| `lastObservedAt` | Observation time of the newest reading used. |
| `heartbeatSeconds` | Period the agent promises to report within: the larger of 900 and the refresh interval. |
| `scope` | `complete` or `limited` (scan bounds, as in 009). |
| `problem` | `null`, or `{ reason, since, windows? }` (`windows` lists the broken ones of a `mapping_broken` problem, `5h` or `7d`) where `reason` is one of `missing`, `unreadable`, `incompatible`, `no_snapshot`, `scan_limited`, `backend_unreachable`, `backend_rejected`, `mapping_broken`. |

### States (dashboard)

`ok` (no problem, `checkedAt` within three heartbeats) → `problem` (problem present) → `silent` (`checkedAt` older than three heartbeats). A later successful run returns to `ok`. `silent` takes precedence in the message because the problem may be out of date.

## Relationships

A source maps to one provider. A provider can be fed by several sources only through different quotas. A quota has at most one source.
