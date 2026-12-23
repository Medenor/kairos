# Tasks: Automatic Local Quota Sync to the Production Dashboard

**Input**: [Specification](spec.md), [plan](plan.md), [research](research.md), [data model](data-model.md), [shared records contract](contracts/shared-records.md), [CLI contract](contracts/sync-cli.md) and [validation guide](quickstart.md).

**Tests**: FR-017 requires synthetic fixtures for both CLIs and a fake shared-state service. Write each phase's tests before its implementation and confirm the new tests fail for the intended reason.

**Format**: `[ID] [P?] [Story?] Description`. `[P]` marks work that can proceed alongside the other named tasks once its prerequisites pass. Paths for new files are planned locations. Run `npm run lint && npm test && npm run build` and `npm run lint:paths` before each commit.

## Phase 1: Setup

- [ ] T001 Confirm the baseline: run the existing suites, read `runner/api-client.js`, `src/hooks/useSharedQuotaState.js`, `src/history/currentReadings.js` and `src/localImport/model.js`, and note any pre-existing failure in `specs/010-local-import-bridge/tasks.md` before changing code.
- [ ] T002 [P] Add the `quota-sync` script (`node local-import/sync/cli.js`) to `package.json` and create the empty module layout under `local-import/sync/` named in the plan.

## Phase 2: Foundational work

### Tests

- [ ] T003 [P] Write pure rule tests in `src/localImport/syncRules.test.js` for `decideWrite` per the decision table in `data-model.md` (non-usable window reasons, `mapping_broken`, `duplicate` when observation time, value and reset all match, `newer_saved` when the observation is not after the effective reading, write otherwise), for `remaining_pct` conversion to `100 - used` with zero and fractional values, and for `sourceState` (`ok`, `problem`, `silent` after three heartbeat periods, `silent` taking precedence).
- [ ] T004 [P] Write an in-memory fake of the shared-state API in `local-import/sync/fakeService.js` with records, versions, `VERSION_CONFLICT`, `DUPLICATE_LOGICAL_KEY`, workspace lookup and a switch to simulate an unreachable service. Add its self-test in `local-import/sync/fakeService.test.js`.
- [ ] T005 [P] Write client tests in `local-import/sync/apiClient.test.js`: record types are passed through, list and `getByKey` can filter `quota_state`, `snapshot` and `routing_config`, no credentials are sent, errors map to `conflict`, `network` and `timeout`. Add a backward-compatibility case for `runner/api-client.js` default `routing_config` behavior.

### Implementation

- [ ] T006 Implement `src/localImport/syncRules.js` (pure, no I/O): `decideWrite(candidate, effective)`, `toCandidate(window, quota, source)` using `toQuotaValue` and `normalizeObservation` from `src/localImport/model.js`, `readingId(providerId, quotaId, source, observedAt)` (`quota-reading:sync-` plus the first 16 hex characters of SHA-256), and `sourceState(status, now)`. Make T003 pass.
- [ ] T007 Extend `runner/api-client.js` so `getByKey` and the list call accept an optional `recordType` (default `routing_config`, unchanged behavior) and implement `local-import/sync/apiClient.js` on top of it with the record types in the contract. Make T005 pass.
- [ ] T008 Implement `local-import/sync/config.js`: load, validate and write `sync.json` with `schemaVersion` `1` (anything else is incompatible), `apiBase` an `http(s)` URL, optional `workspaceId`, `mappings` keyed by a 009 preset source id with `providerId` and `windows` (`5h`, `7d`) to quota ids, at least one window, a quota mapped at most once. Write with mode 0600 in a 0700 directory. Validate mappings against the live catalogue with `validateBinding`. Cover it in `local-import/sync/config.test.js`.
- [ ] T009 Accept an optional `source` field (`codex` or `claude`) in `validReading` in `src/history/readings.js` without changing validation of existing rows, and add a test in `src/history/readings.test.js` that rows with and without `source` are valid and that unknown values of `source` are ignored.

## Phase 3: User Story 1 - Quotas update by themselves (P1)

**Goal**: A run reads the mapped sources and writes new readings to the shared service, and the production dashboard shows them with their source and age.

**Independent test**: With the fake service holding one provider with two percentage quotas and Codex and Claude fixtures, one `run` writes both quotas for each source and a second client sees them. A manual newer reading survives the next run.

### Tests

- [ ] T010 [P] [US1] Write run tests in `local-import/sync/run.test.js` using the 009 fixtures and the fake service: two windows written for Codex and for Claude, stale, expired, invalid and unknown-reset windows skipped while the other window is written, one window only, `remaining_pct` conversion, a manual reading newer than the observation kept (`newer_saved`), the same observation twice leaving one reading row and an unchanged age (`duplicate`), a `VERSION_CONFLICT` from another device resolved in favor of the newer value, two overlapping runs producing one set of records, no write to unmapped or currency quotas, and `--dry-run` writing nothing.
- [ ] T011 [P] [US1] Write payload tests in `local-import/sync/payload.test.js` that capture every request body from a run and assert that only allowlisted fields appear: quota values, instants, `source`, status. Assert no path, source id or label, session or account identifier, or raw record text. Assert no listening port is opened and no request is made to any host other than `apiBase`.
- [ ] T012 [P] [US1] Write dashboard tests in `src/components/syncBadge.test.jsx` (or the existing UI integration file) for the "from Codex, 4 min ago" badge on a quota whose newest reading row has `source`, no badge for a manual reading, and unchanged rendering when no sync exists.

### Implementation

- [ ] T013 [US1] Implement `local-import/sync/plan.js`: read each mapped source with the 009 reader (`local-import/read.js`), fetch the provider and the live and history records of the mapped quotas, compute the effective reading with `currentReadings`, and return per-quota decisions from `decideWrite`.
- [ ] T014 [US1] Implement `local-import/sync/write.js`: create or update the three `quota_state` records and create the reading row with the deterministic id from `readingId`. Treat `DUPLICATE_LOGICAL_KEY` as already written. Use `expected_version` for updates and on `VERSION_CONFLICT` re-read, re-decide and retry at most twice. Never write currency or unmapped quotas, provider definitions or any other record. Write the reset instant only for usable windows.
- [ ] T015 [US1] Implement the `run` command in `local-import/sync/cli.js` with an advisory lock file in the presets directory so two local runs never overlap, one summary line per source (`ok`, `skipped:<reason>`, `problem:<reason>`), `--dry-run`, and exit code 1 only for an invalid configuration. Make T010 and T011 pass.
- [ ] T016 [P] [US1] Expose synced-source information from the pulled records in `src/hooks/useSharedQuotaState.js` through a pure selector in `src/localImport/syncRules.js` (newest reading row with `source` per quota) and render the badge in `src/components/ServiceCard.jsx` with its CSS Module. Make T012 pass.
- [ ] T017 [US1] Add a round-trip integration test in `tests/integration/local-import-sync.test.js` that runs `run` against the fake service and then loads the resulting records through `applyServerRecords` and `currentReadings`, asserting the dashboard values, pace history input and weekly history stay consistent with a manual entry.

## Phase 4: User Story 2 - Know when the sync is broken (P1)

**Goal**: Every failure and CLI format change is visible in the dashboard, and old values are marked old, never replaced by guesses.

**Independent test**: Break each source in turn and confirm the specific message in the dashboard selector and in `status`, with saved values untouched.

### Tests

- [ ] T018 [P] [US2] Write status tests in `local-import/sync/status.test.js`: first run creates the record, a changed problem updates it, an unchanged status is not rewritten before the heartbeat (`heartbeatSeconds` 900) and is rewritten after it, `lastSuccessAt` and `lastObservedAt` advance only on success, reasons come from the allowed list (`missing`, `unreadable`, `incompatible`, `no_snapshot`, `scan_limited`, `backend_unreachable`, `mapping_broken`), and with an unreachable service the status is kept locally and the run does not fail.
- [ ] T019 [P] [US2] Add drift and failure cases to `local-import/sync/run.test.js`: Codex records of an unknown shape and a Claude capture with `unrecognizedAt` produce `incompatible` with the time of the last good run and leave previously written values unchanged, a missing capture file produces `missing`, a deleted or retyped mapped quota produces `mapping_broken` with nothing written, and a stale reading is never written as current.
- [ ] T020 [P] [US2] Write notice tests in `src/components/QuotaSyncNotice.test.jsx`: a problem names the cause and the last good time, a status older than three heartbeat periods shows "not reporting since", `silent` wins over a stale problem, an invalid or unknown status record shows nothing, and no notice renders when there is no status record.

### Implementation

- [ ] T021 [US2] Implement `local-import/sync/status.js`: build and publish `quota-sync-status:{codex|claude}` per the contract with the write-on-change-or-heartbeat rule, keep a local copy for `status` when the service is unreachable, and call it from `run`. Make T018 and T019 pass.
- [ ] T022 [P] [US2] Implement `src/components/QuotaSyncNotice.jsx` with its CSS Module, fed by `sourceState` and the status records from `useSharedQuotaState`, and mount it in the dashboard layout in `src/App.jsx`. Make T020 pass.
- [ ] T023 [US2] Implement the `status` command in `local-import/sync/cli.js`: per source the kind, mapped provider and quotas, last success, last observation, current problem and whether the login job is loaded. Exit 0, or 2 when any source has a problem. Add its test to `local-import/sync/cli.test.js`.

## Phase 5: User Story 3 - One-time setup (P2)

**Goal**: `setup` maps sources to the real production providers and installs the login job, with a first successful refresh.

**Independent test**: From a clean directory, scripted answers produce a valid `sync.json`, a rendered job definition and a first refresh result against the fake service.

### Tests

- [ ] T024 [P] [US3] Write setup tests in `local-import/sync/setup.test.js` with scripted input and the fake service: providers and percentage quotas are listed, tombstoned providers and currency quotas are not offered, an invalid choice is rejected with a specific message, the disclosure is shown and a refusal writes nothing, re-running edits the mapping, and `sync.json` is mode 0600.
- [ ] T025 [P] [US3] Write schedule tests in `local-import/sync/schedule.test.js`: the rendered launchd property list has label `local.kairos.quota-sync`, `RunAtLoad`, `StartInterval` 300, absolute `node` and script paths and the absolute presets path, no environment secrets, and install and remove only call `launchctl` through an injected runner. Include the printed cron and systemd-timer recipes.

### Implementation

- [ ] T026 [US3] Implement `local-import/sync/schedule.js`: render, install, load, unload and remove the LaunchAgent with an injected command runner, and render the cron and systemd recipes as text. Make T025 pass.
- [ ] T027 [US3] Implement `setup`, `stop` and `uninstall` in `local-import/sync/cli.js` per `contracts/sync-cli.md`: read the presets, ask for and check the API base (`GET /health`), list providers and percentage quotas, print the disclosure and require confirmation, write `sync.json`, install the job, run one refresh and print the per-source result. `uninstall --purge-config` removes `sync.json`. Make T024 pass.

## Phase 6: Polish and cross-cutting concerns

- [ ] T028 [P] Document the feature in `docs/DEPLOYMENT.md` (setup, the Claude status-line wrapper, status and troubleshooting, the data that leaves the machine, the 009 loopback dashboard as the manual reviewed route) and in `docs/SECURITY.md` (the relaxed review rule, mapped-quota-only writes, no inbound port, the unauthenticated LAN service and its residual risk).
- [ ] T029 [P] Update `docs/agents/architecture.md` (new module, records written, status key), `docs/agents/testing.md` (new suites), `AGENTS.md` (Recent Changes line and the active technology list) and add the `[UNRELEASED]` entry in `CHANGELOG.md`. Cross-link 009 docs to say 010 is the automatic route.
- [ ] T030 Run the validation guide in `quickstart.md` against fixtures, then against the real shared service and the real Codex and Claude data on one machine, and record the evidence (commands, the dashboard badge, the notice on a broken source, the `status` output) in `specs/010-local-import-bridge/quickstart.md`.
- [ ] T031 Run `npm run lint && npm test && npm run build && npm run lint:paths`, check that `git diff main -- backend` is empty and that `package.json` gained no dependency, then open the pull request from the template with the constitution exception stated.

## Dependencies and Order

- Phase 1 then Phase 2. T003, T004, T005 run together. T006 needs T003, T007 needs T005, T008 needs T004, T009 is independent.
- User Story 1 needs Phase 2. T010, T011, T012 run together before T013 to T017. T016 needs T006 and T009 and is independent of T013 to T015.
- User Story 2 needs T015 (the `run` command) for T019, T021 and T023. T018 and T020 can start after Phase 2. T022 needs T006.
- User Story 3 needs T015 and T021 for the first refresh in T027. T024 and T025 can start after Phase 2.
- Polish after the stories it documents. T030 needs the full chain.

## Parallel Examples

- Phase 2 tests: T003, T004 and T005 together.
- Story 1 tests: T010, T011 and T012 together, then T013 and T016 together.
- Story 2: T018, T019 and T020 together, then T021 and T022 together.
- Story 3: T024 and T025 together.

## Implementation Strategy

- **MVP**: Phases 1 and 2 and User Story 1 (T001 to T017). That already updates the dashboard automatically on a manual `run`. Install the job by hand with the printed recipe until Story 3 lands.
- **Make it safe to trust**: add User Story 2 next. Do not rely on the sync day to day before failures and drift are visible.
- **Make it easy**: add User Story 3, then polish and the live validation.
- Commit in small steps per task group, push the branch, and open the PR after T031.
