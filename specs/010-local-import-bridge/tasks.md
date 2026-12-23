# Tasks: Automatic Local Quota Sync to the Production Dashboard

**Input**: [Specification](spec.md), [plan](plan.md), [research](research.md), [data model](data-model.md), [shared records contract](contracts/shared-records.md), [CLI contract](contracts/sync-cli.md) and [validation guide](quickstart.md).

**Tests**: FR-017 requires synthetic fixtures for both CLIs and a fake shared-state service. Write each phase's tests before its implementation and confirm the new tests fail for the intended reason.

**Format**: `[ID] [P?] [Story?] Description`. `[P]` marks work that can proceed alongside the other named tasks once its prerequisites pass. Paths for new files are planned locations. Run `npm run lint && npm test && npm run build` and `npm run lint:paths` before each commit.

## Phase 1: Setup

- [X] T001 Confirm the baseline: run the existing suites, read `runner/api-client.js`, `src/hooks/useSharedQuotaState.js`, `src/history/currentReadings.js` and `src/localImport/model.js`, and note any pre-existing failure in `specs/010-local-import-bridge/tasks.md` before changing code. *Baseline (2026-12-23): all suites pass; lint reports two existing `react-hooks/exhaustive-deps` warnings in `src/hooks/useSharedQuotaState.js` and no error.*
- [X] T002 [P] Add the `quota-sync` script (`node local-import/sync/cli.js`) to `package.json` and create the empty module layout under `local-import/sync/` named in the plan.

## Phase 2: Foundational work

### Tests

- [X] T003 [P] Write pure rule tests in `src/localImport/syncRules.test.js` for `decideWrite` per the decision table in `data-model.md` (non-usable window reasons, `mapping_broken`, `duplicate` when observation time, value and reset all match, `newer_saved` when the observation is not after the effective reading, write otherwise), for `remaining_pct` conversion to `100 - used` with zero and fractional values, for `sourceState` (`ok`, `problem`, `silent` after three heartbeat periods, `silent` taking precedence), and for clock edge cases: an observation in the future or an observation after `now` is `invalid`, never a negative age, and a sleep gap or timezone change does not change any decision.
- [X] T004 [P] Write an in-memory fake of the shared-state API in `local-import/sync/fakeService.js` with records, versions, `VERSION_CONFLICT`, `DUPLICATE_LOGICAL_KEY`, workspace lookup and a switch to simulate an unreachable service. Add its self-test in `local-import/sync/fakeService.test.js`.
- [X] T005 [P] Write client tests in `local-import/sync/apiClient.test.js`: record types are passed through, list and `getByKey` can filter `quota_state`, `snapshot` and `routing_config`, no credentials are sent, errors map to `conflict`, `network` and `timeout`. Add a backward-compatibility case for `runner/api-client.js` default `routing_config` behavior.

- [X] T006 [P] Write a real-backend contract test in `local-import/sync/backend.contract.test.js` that starts the backend (`backend/`, SQLite via the `sqlite3` CLI, temporary `DB_PATH`, `LAN_ONLY` on and the test client inside the allowed subnet) and checks that a non-browser client can create and update `quota_state` records, create `snapshot` records with `quota-reading:` keys and `routing_config` status records, gets `VERSION_CONFLICT` and `DUPLICATE_LOGICAL_KEY` as the contract says, and receives a 403 `LAN_ONLY` from a client outside the subnet. Run it before building T014. If the backend rejects any write, stop and revise the plan.

### Implementation

- [X] T007 Implement `src/localImport/syncRules.js` (pure, no I/O): `decideWrite(candidate, effective)`, `toCandidate(window, quota, source)` using `toQuotaValue` and `normalizeObservation` from `src/localImport/model.js`, `readingId(providerId, quotaId, source, observedAt)` (`quota-reading:sync-` plus the first 16 hex characters of SHA-256; implemented in `local-import/sync/readingId.js` because it needs `node:crypto`, which the browser bundle must not import), and `sourceState(status, now)`. Make T003 pass.
- [X] T008 Extend `runner/api-client.js` so `getByKey` and the list call accept an optional `recordType` (default `routing_config`, unchanged behavior) and implement `local-import/sync/apiClient.js` on top of it with the record types in the contract. Make T005 pass.
- [X] T009 Implement `local-import/sync/config.js`: load, validate and write `sync.json` with `schemaVersion` `1` (anything else is incompatible), `apiBase` an `http(s)` URL, optional `workspaceId`, `mappings` keyed by a 009 preset source id with `providerId` and `windows` (`5h`, `7d`) to quota ids, at least one window, a quota mapped at most once. Write with mode 0600 in a 0700 directory. Validate mappings against the live catalogue with `validateBinding`. Cover it in `local-import/sync/config.test.js`.
- [X] T010 Accept an optional `source` field (`codex` or `claude`) in `validReading` in `src/history/readings.js` without changing validation of existing rows, and add a test in `src/history/readings.test.js` that rows with and without `source` are valid and that unknown values of `source` are ignored.

## Phase 3: User Story 1 - Quotas update by themselves (P1)

**Goal**: A run reads the mapped sources and writes new readings to the shared service, and the production dashboard shows them with their source and age.

**Independent test**: With the fake service holding one provider with two percentage quotas and Codex and Claude fixtures, one `run` writes both quotas for each source and a second client sees them. A manual newer reading survives the next run.

### Tests

- [X] T011 [P] [US1] Write run tests in `local-import/sync/run.test.js` using the 009 fixtures and the fake service: two windows written for Codex and for Claude, stale, expired, invalid and unknown-reset windows skipped while the other window is written, one window only, `remaining_pct` conversion, a manual reading newer than the observation kept (`newer_saved`), the same observation twice leaving one reading row and an unchanged age (`duplicate`), a `VERSION_CONFLICT` from another device resolved in favor of the newer value, two overlapping runs producing one set of records, no write to unmapped or currency quotas, an observation in the future never written, and `--dry-run` writing nothing. This file is shared with the failure cases added in the Story 2 tests (one task writes the success cases, the other appends the failure cases).
- [X] T012 [P] [US1] Write payload tests in `local-import/sync/payload.test.js` that capture every request body from a run and assert that only allowlisted fields appear: quota values, instants, `source`, status. Assert no path, source id or label, session or account identifier, or raw record text. Assert no listening port is opened and no request is made to any host other than `apiBase`.
- [X] T013 [P] [US1] Write dashboard tests in `src/components/syncBadge.test.js` (a `.js` file, so `node --test src/` runs it, rendering through Vite SSR like the existing UI integration tests) for the "from Codex, 4 min ago" badge on a quota whose newest reading row has `source`, no badge for a manual reading, a synced value older than the 009 freshness limit rendering as old through the existing quota-age display (`formatQuotaAge`), and unchanged rendering when no sync exists.

### Implementation

- [X] T014 [US1] Implement `local-import/sync/plan.js`: read each mapped source with the 009 reader (`local-import/read.js`), fetch the provider and the live and history records of the mapped quotas, compute the effective reading with `currentReadings`, and return per-quota decisions from `decideWrite`.
- [X] T015 [US1] Implement `local-import/sync/write.js`: create or update the three `quota_state` records and create the reading row with the deterministic id from `readingId`. Treat `DUPLICATE_LOGICAL_KEY` as already written. Use `expected_version` for updates and on `VERSION_CONFLICT` re-read, re-decide and retry at most twice. Never write currency or unmapped quotas, provider definitions or any other record. Write the reset instant only for usable windows.
- [X] T016 [US1] Implement the `run` command in `local-import/sync/cli.js` with an advisory lock file in the presets directory so two local runs never overlap, one summary line per source (`ok`, `skipped:<reason>`, `problem:<reason>`), `--dry-run`, and exit code 1 only for an invalid configuration. Make T011 and T012 pass.
- [X] T017 [P] [US1] Derive synced-source information from the reading rows that `useReadingHistory` already loads (`history.readings`, passed to `ServiceCard` as `readings`) through a pure selector in `src/localImport/syncRules.js` (newest reading row with `source` per quota), and render the badge in `src/components/ServiceCard.jsx` with its CSS Module. Do not add a new fetch path. Make T013 pass.
- [X] T018 [US1] Add a round-trip integration test in `tests/integration/local-import-sync.test.js` that runs `run` against the fake service and then loads the resulting records through `applyServerRecords` and `currentReadings`, asserting that the live value, stamp and reset, the pace series and the reading rows equal what a manual entry of the same value produces, and that weekly history snapshots are untouched.

## Phase 4: User Story 2 - Know when the sync is broken (P1)

**Goal**: Every failure and CLI format change is visible in the dashboard, and old values are marked old, never replaced by guesses.

**Independent test**: Break each source in turn and confirm the specific message in the dashboard selector and in `status`, with saved values untouched.

### Tests

- [X] T019 [P] [US2] Write status tests in `local-import/sync/status.test.js`: first run creates the record, a changed problem updates it, an unchanged status is not rewritten before the heartbeat (`heartbeatSeconds` 900) and is rewritten after it, `lastSuccessAt` and `lastObservedAt` advance only on success, reasons come from the allowed list (`missing`, `unreadable`, `incompatible`, `no_snapshot`, `scan_limited`, `backend_unreachable`, `backend_rejected`, `mapping_broken`), an HTTP 403 `LAN_ONLY` response is reported as `backend_rejected` and a network error or timeout as `backend_unreachable`, and with an unreachable service the status is kept locally and the run does not fail.
- [X] T020 [P] [US2] Add drift and failure cases to `local-import/sync/run.test.js`: Codex records of an unknown shape and a Claude capture with `unrecognizedAt` produce `incompatible` with the time of the last good run and leave previously written values unchanged, a missing capture file produces `missing`, a deleted or retyped mapped quota produces `mapping_broken` with nothing written, and a stale reading is never written as current.
- [X] T021 [P] [US2] Write notice tests in `src/components/QuotaSyncNotice.test.js`: a problem names the cause and the last good time, a status older than three heartbeat periods shows "not reporting since", `silent` wins over a stale problem, an invalid or unknown status record shows nothing, and no notice renders when there is no status record.

### Implementation

- [X] T022 [US2] Implement `local-import/sync/status.js`: build and publish `quota-sync-status:{codex|claude}` per the contract with the write-on-change-or-heartbeat rule, keep a local copy for `status` when the service is unreachable, and call it from `run`. Make T019 and T020 pass.
- [X] T023 [P] [US2] Implement `src/components/QuotaSyncNotice.jsx` with its CSS Module, fed by `sourceState` and the `quota-sync-status:*` records. `useSharedQuotaState` already pulls every record, so add a small fold of those keys there (the catalogue and quota folds keep ignoring them), and mount it in the dashboard layout in `src/App.jsx`. Make T021 pass.
- [X] T024 [US2] Implement the `status` command in `local-import/sync/cli.js`: per source the kind, mapped provider and quotas, last success, last observation, current problem and whether the login job is loaded (reported as `unknown` until `schedule.js` provides it in T027/T028). Exit 0, or 2 when any source has a problem. Add its test to `local-import/sync/cli.test.js`.

## Phase 5: User Story 3 - One-time setup (P2)

**Goal**: `setup` maps sources to the real production providers and installs the login job, with a first successful refresh.

**Independent test**: From a clean directory, scripted answers produce a valid `sync.json`, a rendered job definition and a first refresh result against the fake service.

### Tests

- [X] T025 [P] [US3] Write setup tests in `local-import/sync/setup.test.js` with scripted input and the fake service: providers and percentage quotas are listed, tombstoned providers and currency quotas are not offered, an invalid choice is rejected with a specific message, the disclosure is shown and a refusal writes nothing, re-running edits the mapping, and `sync.json` is mode 0600.
- [X] T026 [P] [US3] Write schedule tests in `local-import/sync/schedule.test.js`: the rendered launchd property list has label `local.kairos.quota-sync`, `RunAtLoad`, `StartInterval` equal to the chosen interval (default 300, accepted range 60 to 3600 seconds), absolute `node` and script paths and the absolute presets path, no environment secrets, and install and remove only call `launchctl` through an injected runner. Include the printed cron and systemd-timer recipes.

### Implementation

- [X] T027 [US3] Implement `local-import/sync/schedule.js`: render, install, load, unload and remove the LaunchAgent with an injected command runner, and render the cron and systemd recipes as text. Make T026 pass.
- [X] T028 [US3] Implement `setup`, `stop` and `uninstall` in `local-import/sync/cli.js` per `contracts/sync-cli.md`, including `--interval <seconds>` (default 300, stored in `sync.json` and used for the job and the heartbeat): read the presets, ask for and check the API base (`GET /health`), list providers and percentage quotas, print the disclosure and require confirmation, write `sync.json`, install the job, run one refresh and print the per-source result. `uninstall --purge-config` removes `sync.json`. Make T025 pass.

## Phase 6: Polish and cross-cutting concerns

- [X] T029 [P] Document the feature in `docs/DEPLOYMENT.md` (setup, the Claude status-line wrapper, status and troubleshooting, the data that leaves the machine, the 009 loopback dashboard as the manual reviewed route) and in `docs/SECURITY.md` (the relaxed review rule, mapped-quota-only writes, no inbound port, the unauthenticated LAN service and its residual risk).
- [X] T030 [P] Update `docs/agents/architecture.md` (new module, records written, status key), `docs/agents/testing.md` (new suites), and add the `[UNRELEASED]` entry in `CHANGELOG.md`. Cross-link 009 docs to say 010 is the automatic route. (`AGENTS.md` is left alone: its Recent Changes and technology lists are generated by spec-kit and the file says to edit only its manual block.)
- [X] T031 Run the validation guide in `quickstart.md` against fixtures, then against a scratch workspace on a separate backend instance (own port and database, never the live `kairos-shared-api` data) with the real Codex and Claude data on one machine, and record the evidence (commands, the dashboard badge, the notice on a broken source, the `status` output) in `specs/010-local-import-bridge/quickstart.md`.
- [X] T032 Run `npm run lint && npm test && npm run build && npm run lint:paths`, check that `git diff main -- backend` is empty and that `package.json` gained no dependency, then open the pull request from the template with the constitution exception stated.

## Dependencies and Order

- Phase 1 then Phase 2. T003 to T006 run together. T006 must pass before T015 (the write path). T007 needs T003, T008 needs T005, T009 needs T004, T010 is independent.
- User Story 1 needs Phase 2. T011, T012, T013 run together before T014 to T018. T017 needs T007 and T010 and is independent of T014 to T016.
- User Story 2 needs T016 (the `run` command) for T020, T022 and T024. T019 and T021 can start after Phase 2. T023 needs T007.
- User Story 3 needs T016 and T022 for the first refresh in T028. T025 and T026 can start after Phase 2.
- Polish after the stories it documents. T031 needs the full chain.

## Parallel Examples

- Phase 2 tests: T003 to T006 together.
- Story 1 tests: T011, T012 and T013 together, then T014 and T017 together.
- Story 2: T019, T020 and T021 together, then T022 and T023 together.
- Story 3: T025 and T026 together.

## Implementation Strategy

- **MVP**: Phases 1 and 2 and User Story 1 (T001 to T018). That already updates the dashboard automatically on a manual `run`. Install the job by hand with the printed recipe until Story 3 lands.
- **Make it safe to trust**: add User Story 2 next. Do not rely on the sync day to day before failures and drift are visible.
- **Make it easy**: add User Story 3, then polish and the live validation.
- Commit in small steps per task group, push the branch, and open the PR after T032.

## Phase 7: Convergence

- [X] T033 CRITICAL: report a Codex format change as `incompatible` when older readable sessions are still on disk. In `local-import/adapters/codex.js`, an unrecognized rate-limit record newer than the newest recognized one must win over that older reading (today the old windows are returned as `stale` and no problem is published). Keep the last good values, keep 009 behaviour consistent, and add cases to `local-import/adapters/codex.test.js` and `local-import/sync/run.test.js` with an old recognized rollout beside a newer unrecognized one, per FR-009, SC-004, US2/AC1 (partial)
- [X] T034 Publish `mapping_broken` for a source when any one of its mapped quotas is deleted or retyped, not only when all of them are (`summarize` in `local-import/sync/run.js` currently reports `ok` if the other window is confirmed), while still writing the healthy window; cover the published status and `status` output in `local-import/sync/run.test.js`, per US2/AC4, FR-008, SC-003 (partial)
- [X] T035 Visibly mark a synced quota value as old once its observation passes the 009 freshness limits (5 h for the 5-hour window, 12 h for the 7-day window), in `src/components/ServiceCard.jsx` and its CSS Module. Today only the relative age changes ("updated 13 h ago"), which T013 accepted as enough. Extend `src/components/syncBadge.test.js` with both limits, per FR-010, US2/AC1 (partial)
- [X] T036 Stop a source that is no longer mapped from raising "not reporting" forever: when `setup` removes or skips a mapping, and on `uninstall`, delete or retire that kind's `quota-sync-status:*` record and local copy (update `contracts/shared-records.md` and `contracts/sync-cli.md`, which currently keep shared records on uninstall), and name a mapped source missing from the presets file as a problem instead of only letting it go silent, per US3/AC2, FR-008 (partial)
- [X] T037 Make `setup`, `stop` and `uninstall` fail with a specific message and exit 1, without a stack trace or file paths, when `launchctl` or the job file fails (`installJob` errors are rethrown by `local-import/sync/setup.js`; `stopJob` reports success whatever `launchctl` returns), per contracts/sync-cli.md, FR-011 (partial)
- [X] T038 In `upsertState` (`local-import/sync/write.js`), treat `DUPLICATE_LOGICAL_KEY` on a `quota_state` create as a conflict so the window is re-read and decided again, instead of updating the other writer's record blindly; add a regression case where a newer manual first reading arrives between load and create, per FR-006, FR-014 (partial)
- [X] T039 Make the `status` command read the published status records when the service is reachable (local copy as fallback) and report a source whose status is older than three heartbeats as not reporting, with exit code 2, in `local-import/sync/cli.js`, per contracts/sync-cli.md `status`, FR-011 (partial)
- [X] T040 Review the "Readings from Codex and Claude Code update automatically" line in `src/components/ProviderManager.jsx`, which no task asked for and which stays visible while the notice says a source is broken or the sync is gone: show it only for healthy sources, naming them, or remove it, per FR-007, FR-008 (unrequested)
