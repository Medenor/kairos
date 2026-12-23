# Research: Automatic Local Quota Sync

## R1. Where does the sync run and how is it scheduled?

- **Decision**: a run-once command (`quota-sync run`) started by a macOS LaunchAgent with `StartInterval` 300 and `RunAtLoad`. A cron and systemd-timer recipe is documented for other systems.
- **Rationale**: a run-once job needs no long-lived process state, survives crashes, resumes after sleep and reboot, and is easy to test. launchd runs one instance per label, and an advisory lock covers manual overlap.
- **Alternatives**: a daemon with an internal timer (needs supervision and leaks state), an open dashboard tab polling (fails with no tab, rejected by the spec).

## R2. How do values reach the production dashboard?

- **Decision**: write through the shared-state HTTP API, as the runner does. For each written reading: the three `quota_state` records (`{providerId}:{quotaId}`, `{providerId}:__ts_{quotaId}`, `{providerId}:__reset_{quotaId}`, payload `{ value }`) and one `snapshot` record `quota-reading:{id}` that mirrors a manual entry's history row, with an optional `source` field.
- **Rationale**: live state and history rows are separate records that the dashboard reads already. A manual entry writes both. `currentReadings` overlays the newest history row onto live state, so writing both keeps pace, history and surplus consistent. The backend needs no change.
- **Alternatives**: live state only (history and pace graph would miss synced values), history only (live state would lag until the overlay), a new record type (needs a table rebuild: the `record_type` column has a CHECK constraint).

## R3. Idempotency and overlapping runs

- **Decision**: the reading row id is deterministic: `quota-reading:sync-{hash(providerId, quotaId, source, observedAt)}`. A second create returns `DUPLICATE_LOGICAL_KEY` and is treated as "already written". Live-state updates use the record version (`expected_version`); a `VERSION_CONFLICT` re-reads and re-decides. An advisory lock file prevents two local runs at once.
- **Rationale**: duplicate observations must not refresh age, and two devices or runs must converge on the newest reading.
- **Alternatives**: random ids (duplicates on retry), no lock (relies solely on version conflicts, which is safe but noisy).

## R4. The "never overwrite a newer reading" rule

- **Decision**: a pure `decideWrite(candidate, effective)` in `src/localImport/syncRules.js`, where `effective` is the dashboard's current reading for the quota computed by the existing `currentReadings` over live state plus history rows. Write when the candidate observation is strictly newer than the effective reading time. Skip otherwise, with a reason (`newer_saved`, `duplicate`, `stale`, `expired`, `unknown_reset`, `invalid`).
- **Rationale**: reuses the exact overlay the dashboard shows, so a manual entry (stamped with its entry time) always beats an older observation.
- **Alternatives**: compare only live stamps (misses a newer history row that has not reached live state).

## R5. Percentage conversion and reset handling

- **Decision**: reuse `toQuotaValue` (remaining quotas get `100 - used`) and `normalizeObservation` from `src/localImport/model.js`. Write the reset instant only when the window is usable. Never touch the provider schedule or history anchor.
- **Rationale**: identical to 009 behavior, already tested.

## R6. Status and format drift reporting

- **Decision**: one `routing_config` record per source kind, `quota-sync-status:{codex|claude}`, written by the agent. It holds `checkedAt`, `lastSuccessAt`, `lastObservedAt`, `heartbeatSeconds`, `scope`, and `problem` (`reason`, `since`) with reasons from the 009 allowlist plus `backend_unreachable`, `backend_rejected` (HTTP 403 `LAN_ONLY`) and `mapping_broken`. Drift appears as `incompatible` (added in 009 today). To limit revision growth, the status is updated only when it changes or every 15 minutes; the dashboard treats a status older than three heartbeat periods (45 minutes) as "not reporting".
- **Rationale**: the backend keeps a revision per update. A 5-minute update per source would add hundreds of rows a day for no information.
- **Spec impact**: FR-008's "three refresh intervals" becomes "three heartbeat periods (default 15 minutes)". The spec is updated with this plan.
- **Alternatives**: a status field inside each reading (absent when nothing is written), a log file only (invisible from other devices).

## R7. Mapping storage and setup

- **Decision**: `sync.json` next to the presets file: `schemaVersion`, `apiBase`, optional `workspaceId` (otherwise `GET /workspaces/default`), and `mappings` keyed by preset source id with `providerId` and `windows` (`5h`, `7d` to quota ids). `setup` pulls `provider:{id}` records, lists active providers and their percentage quotas, validates choices with the 009 `validateBinding`, and writes the file with mode 0600.
- **Rationale**: the mapping names local sources, so it stays local. Provider and quota ids are stable, so renames do not break it.
- **Alternatives**: store mapping in shared state (exposes local source ids, and another device could change it).

## R8. Dashboard presentation

- **Decision**: the shared hook already pulls all records. Add a pure selector that returns synced-source info from the newest reading row with a `source` field per quota, and the status records. `ServiceCard` shows the badge. A small `QuotaSyncNotice` shows problems and staleness. Manual entry components are unchanged.
- **Rationale**: no new fetch path and no change when no sync exists (no status record means no notice).

## R9. Security

- **Decision**: the agent opens no port and reads only configured paths. It sends only quota values, times, resets, source kind and status. It never sends paths, labels, ids from the CLIs or raw records. It respects the backend's `LAN_ONLY` restriction and sends no credentials, as the runner does. `setup` prints a disclosure of what is sent and where, and requires confirmation.
- **Residual risk**: the service has no authentication today (see `docs/SECURITY.md`). Any LAN client allowed by the subnet list can write records, which already includes the runner and browsers.

## R10. Unknowns resolved

- Interval: 5 minutes (user decision). Claude source: status-line capture only (user decision). Platforms: macOS first.
