# Tasks — Orca quota sync

**Input** — [Spec](spec.md), [plan](plan.md), [research](research.md), [data model](data-model.md), [contract](contracts/orca-sync.md) and [quickstart](quickstart.md).

Tasks marked `[P]` can run in parallel within their dependency group. Write the story's regression tests first and confirm each new behavior fails before implementing it.

## Phase 1 — Setup

- [x] T001 Confirm Node.js 26 and SQLite are available and run the existing sync, history and dashboard baseline using the test scripts in `package.json`.

## Phase 2 — Foundations

- [x] T002 [P] Add synthetic version 1 Orca readings builders in `local-import/adapters/fixtures.js` with unrelated series, an explicit `default` series, account-specific data, varied observation timestamps and nullable reset times. Keep all examples synthetic.
- [x] T003 [P] Prepare classic, Orca and manual-history scenarios for an isolated shared workspace using `local-import/sync/sync.testkit.js`. Reuse the existing fake service and preserve existing test helpers.

## Phase 3 — US1 Sync quota readings from my Orca account (P1)

**Goal** — Publish usable Orca observations to the user's existing mapped quotas and show their source and age.

**Independent test** — Run the Orca presets against one synthetic file for both providers. Check all four values, reset instants and ages, then remove one usable window and confirm the other can still update.

- [x] T004 [P] [US1] Add adapter acceptance tests in `local-import/adapters/orca.test.js` for both provider kinds, exact account selection including explicit `default`, newest point per window, 300/10,080-minute window identification, Unix seconds conversion, nullable resets, malformed readings, unsafe paths and the 2 MiB limit.
- [x] T005 [P] [US1] Add preset and manual-host isolation tests in `local-import/host.test.js` and `local-import/sync/cli.test.js`. Cover local path resolution, strict version 1 declarations, required nonempty account selection, rejection of duplicate Orca kinds and classic-only manual-host behavior.
- [x] T006 [P] [US1] Add sync integration and payload tests in `local-import/sync/run.test.js` and `local-import/sync/payload.test.js` for all four mapped readings, independent windows, percent conversion, freshness, absent resets, and the exclusion of raw data, paths and account selectors.
- [x] T007 [P] [US1] Add dashboard coverage in `src/components/syncBadge.test.js` for “From Orca” and each provider's effective reading age, including a newer classic or manual value.
- [x] T008 [P] [US1] Implement the single adapter in `local-import/adapters/orca.js` using `local-import/adapters/files.js`. Read only the configured regular file within 2 MiB and the existing timeout. Match the exact local provider, account and window. Each point holds observation time, consumed percentage and optional reset. Use the newest timestamp in each selected series. A missing reset remains recognized and ineligible for publication.
- [x] T009 [P] [US1] Extend `local-import/config.js` with sync-only opt-in for `orca-claude` and `orca-codex`. Accept the existing preset ID and label plus kind, configured `readingsPath` and exact local `account` selector. `default` must be explicit. Reject duplicate Orca kinds in the sync preset document. Resolve paths by existing rules and keep classic version 1 entries valid.
- [x] T010 [P] [US1] Extend source recognition in `src/history/readings.js` and badge labels in `src/localImport/syncRules.js` and `src/components/ServiceCard.jsx` so both Orca kinds display “From Orca” with the observation age.
- [x] T011 [US1] Wire sync-only preset loading and adapter dispatch through `local-import/read.js`, `local-import/sync/cli.js` and `local-import/sync/setup.js`. Reuse the existing observation normalizer and require no change to the manual host startup path.
- [x] T012 [US1] Run the US1 fixture scenarios in `specs/011-orca-quota-sync/quickstart.md` and verify the adapter, CLI, payload and badge suites pass.

## Phase 4 — US2 Combine Orca and terminal readings (P1)

**Goal** — Choose the freshest eligible observation per quota even when two source kinds share a target.

**Independent test** — Feed a classic and an Orca reading to the same quota in both source orders. Check Orca newer, classic newer, incoming ties, equal-time saved values and newer manual entries.

- [x] T013 [P] [US2] Add version 1 binding and setup tests in `local-import/sync/config.test.js` and `local-import/sync/setup.test.js`. Accept only the corresponding classic/Orca pair for the same provider, quota and window. Cover optional legacy kind, kind mismatches and same-kind, cross-window and cross-family collisions.
- [x] T014 [US2] Extend `local-import/sync/run.test.js` with opposite source orders, older candidates, incoming ties, equal-time saved values, duplicate replays, dry-run, broken mappings, conflict with a concurrent newer manual reading and partial-write repair. Simulate two clients producing equal-time rows and verify in `src/components/syncBadge.test.js` that both history orders show the same effective value, reset and badge, including equal consumption.
- [x] T015 [US2] Update mapping validation in `local-import/sync/config.js` and allowed target choices in `local-import/sync/setup.js`. Resolve optional mapping kind from loaded presets and reject conflicting actual kinds before writing to the target. Preserve explicit active-provider and percentage-quota validation.
- [x] T016 [US2] Stage normalized candidates and choose one winner per provider/quota in `local-import/sync/run.js` and `local-import/sync/plan.js`. Rank eligible observations by timestamp and prefer classic for a co-present incoming tie. Preserve an equal-time or newer reading already visible to the write decision, keep per-source and per-window outcomes, and use the existing retry and repair path in `local-import/sync/write.js`. Align concurrent equal-time row selection in `src/history/currentReadings.js` and `src/localImport/syncRules.js`: higher consumed percentage wins, then lexicographically smaller stable reading ID.
- [x] T017 [US2] Verify both source orders produce one intended write per quota, dry-run predicts the same winner without writes, and existing cross-client conflict and repair tests pass in `local-import/sync/run.test.js` and `local-import/sync/backend.contract.test.js`.

## Phase 5 — US3 Diagnose a failing Orca source (P2)

**Goal** — Expose independent Orca source health while preserving good quota readings and healthy sources.

**Independent test** — Perform a successful sync, break one Orca input and check source status, saved values and continued classic sync.

- [x] T018 [P] [US3] Extend `local-import/sync/status.test.js` for per-kind status keys, heartbeat, last success, last observation and retirement. Cover unchanged observations, missing accounts, incompatible sources, recovery and an independent healthy source.
- [x] T019 [P] [US3] Add notice tests in `src/components/QuotaSyncNotice.test.js` for independent Orca Claude and Orca Codex labels, incompatible and missing-source messages, last successful refresh, and normal ageing of preserved readings.
- [x] T020 [US3] Connect adapter outcomes through `local-import/read.js`, `local-import/sync/run.js` and `local-import/sync/status.js`. Publish version 1 status under `quota-sync-status:orca-claude` and `quota-sync-status:orca-codex`. A malformed selected series yields `incompatible`, an absent selected account yields `no_snapshot`, and an absent window in a usable source remains a per-window diagnostic. Retain the last good values and existing status retirement behavior.
- [x] T021 [US3] Update notice labels and guidance in `src/localImport/syncRules.js` and `src/components/QuotaSyncNotice.jsx` to distinguish Orca sources and cover file, account and format diagnostics while preserving classic notices.
- [x] T022 [US3] Add end-to-end good-read, format-drift, recovery and healthy-classic fallback cases in `local-import/sync/run.test.js` and run the status and notice suites.

## Phase 6 — Release validation

- [x] T023 [P] Document preset setup, explicit account selection, source precedence, polling versus persisted age and troubleshooting in `docs/DEPLOYMENT.md`. Describe the existing local-data boundary in `docs/SECURITY.md`.
- [x] T024 [P] Add the user-visible Orca sync entry under `[UNRELEASED]` in `CHANGELOG.md`.
- [x] T025 Run the fixture and boundary checks in `specs/011-orca-quota-sync/quickstart.md` and the lint, test, build and path checks from `package.json`.
- [x] T026 Use an isolated backend for the live Claude and Codex Orca chat checks described in `specs/011-orca-quota-sync/quickstart.md`. Observe up to 30 minutes per provider. Record app version, observed and first-seen timestamps for a changed point per provider, dashboard provenance and replay results. If no change appears, record an inconclusive outcome and leave that provider's live verification open. Keep account selectors, local paths and chat contents out of the evidence.

## Dependencies & Execution Order

`T001 → T002/T003 → US1 → US2 → US3 → release validation`

US1 provides the actual reader and provenance used by US2 and US3. US2 and US3 share `run.js` and should land in sequence. The status and notice tests in US3 can be drafted after the foundations independently of US2. Execute T025 and T026 after the three stories and documentation are complete.

### Parallel examples

- **Foundations** — T002 prepares reader fixtures while T003 prepares shared sync cases.
- **US1** — T004–T007 target separate test files. Once the tests establish the expected behavior, T008–T010 can proceed in parallel before CLI wiring.
- **US2** — T013 can proceed alongside the run-test work in T014. Land T015 before wiring multi-source execution in T016.
- **US3** — T018 and T019 can proceed together. Integrate the status and notice changes before the combined checks in T022.
- **Release** — T023 and T024 edit different files and can proceed together after the behavior settles.

## Constitution Check

| Principle | Implementation and verification tasks |
| --- | --- |
| Routing value | T006–T012 verify mapped Orca usage reaches the existing dashboard and quota inputs. |
| Deterministic rules | T013–T017 verify account-compatible mappings, timestamp precedence, cross-client reconciliation and replay behavior. |
| Verifiable changes | T004–T007, T013–T014 and T018–T019 add regression cases. T025–T026 run the fixture and live validation. |
| Explainability | T007, T010, T014 and T019–T021 verify that source, age and status explain the displayed quota. |
| Dependencies and local data | T004–T006, T008 and T023–T025 verify configured read-only access and existing shared payload boundaries without new runtime dependencies. |

## Implementation Strategy

Validate US1 first as the initial vertical slice using Orca-only mappings. US2 completes the P1 mixed-source flow. US3 completes diagnostics, then fixture and live validation establish readiness for release. Keep all shared payloads within the existing allowlist and use the scratch backend for validation.
