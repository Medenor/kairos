# Tasks: Local CLI Quota Import

**Input**: [Specification](spec.md), [plan](plan.md), [research](research.md), [data model](data-model.md), [reader contract](contracts/local-reader.md), [workflow contract](contracts/import-workflow.md) and [validation quickstart](quickstart.md).

**Tests**: FR-013 requires synthetic source fixtures and workflow verification. Write each phase's verification before its implementation and confirm the new checks fail for the intended reasons.

**Format**: `[ID] [P?] [Story?] Description`. `[P]` identifies work that can proceed alongside the other named tasks once prerequisites pass. Paths for new files are planned locations.

## Phase 1: Setup

- [X] T001 Confirm the Node 26 baseline, existing test entry points and local deployment constraints in `package.json`, `docs/agents/testing.md` and `docs/agents/git-workflow.md`. Run the existing suites and record any pre-existing failures in `specs/009-local-quota-import/quickstart.md` before making behavior changes.

## Phase 2: Foundational work

### Tests

- [X] T002 [P] Create the loopback HTTP contract suite in `local-import/host.test.js`. With a stub reader, verify exact Host and Origin, capability expiry at launcher restart, method/content type/body restrictions, caching and framing headers, no CORS, and denial before any source open. Verify the built assets and sanitized reader response are available only through the specified routes.
- [X] T003 [P] Add workspace transaction and browser-isolation scenarios to `specs/009-local-quota-import/quickstart.md`. Exercise two tabs, a failed transaction, reload, a shared backend available at startup, and an offline shared dashboard. Verify only the dedicated runtime gets a reader and its normal quota/catalogue/history operations stay local.
- [X] T004 [P] Add pure mapping, conversion and observation tests in `src/localImport/model.test.js`. Include rename, ambiguous or stale IDs, percentage vs currency, zero and fractions, 0 to 100 bounds, future timestamps, exact 5-hour and 12-hour freshness boundaries and reset at the current instant.

### Implementation

- [X] T005 Implement the opt-in launcher and preset loading in `local-import/host.js`, `local-import/config.js` and `package.json`. Serve allowlisted built assets from a stable, explicit `127.0.0.1` port, fail on a busy port, and supply launch metadata containing only preset IDs, labels and kinds. Validate the versioned preset JSON, ID uniqueness, kind-specific paths and relative-path resolution per the reader contract. Enforce all authorization and response controls before dispatch.
- [X] T006 Implement source dispatch and JSON normalization in `local-import/read.js` using `local-import/config.js`. Accept only `sourceId`, resolve configured locations on the host, serialize and bound reads, and emit the versioned status envelope with no paths, raw records, account identifiers or OS errors. Admit adapters through an injected allowlist keyed by source kind.
- [X] T007 Implement dedicated runtime bootstrap in `src/main.jsx` and `src/localImport/runtime.js`. Accept trusted launcher metadata only on the dedicated deployment, remove the launch fragment immediately and keep the capability in memory. Keep the local dashboard usable when read authorization is absent.
- [X] T008 Implement the local IndexedDB workspace adapter in `src/localImport/workspaceStore.js`. Use a read/write transaction for catalogue, bindings, quota state and reading history touched by a commit. Publish only after success, refresh other tabs from durable state and route all conflicting manual, catalogue and history writers through the same transaction scope.
- [X] T009 Wire the dedicated runtime into `src/App.jsx`, `src/hooks/useCatalogue.js`, `src/hooks/useReadingHistory.js`, `src/hooks/useSharedQuotaState.js` and `src/hooks/useSurplusStore.js`. Skip shared discovery, record adoption, migration/export and sync in that runtime, including fallback discovery when workspace ID is empty. Preserve normal static/shared behavior and reuse the existing catalogue and history shapes.
- [X] T010 Implement binding and observation rules in `src/localImport/model.js`. Store one enabled preset per provider ID and map either window to a distinct existing percentage quota ID. An eligible observation uses a finite consumed percentage from 0 to 100, a nonfuture UTC observation within 5 hours for `5h` or 12 hours for `7d`, and a known reset strictly after the current time. Preserve fractional precision.
- [X] T011 Add the source and quota binding controls to `src/components/QuotaImportSettings.jsx` and `src/components/ProviderManager.jsx`. Show only configured presets and percentage targets, persist mappings through the local workspace adapter, and provide actionable messages for invalid or deleted bindings.
- [X] T012 Implement the source-independent read and draft workflow in `src/localImport/client.js`, `src/hooks/useQuotaImport.js` and `src/components/QuotaImportPreview.jsx`. Issue one authenticated request on Import, ignore obsolete responses, show value, observation age, reset and per-window status, and provide edit, cancel and confirm without persisting draft data.
- [X] T013 Add acceptance and projection tests in `src/localImport/commit.test.js` and `src/history/currentReadings.test.js`. Cover newer/equal observations, equal values with a newer observation, conflicting equal timestamps, manual edits, reset persistence and clearing, preservation of the other window and unchanged provider schedule.
- [X] T014 Implement confirm-time validation and one-batch commit in `src/localImport/commit.js` and `src/localImport/workspaceStore.js`. Recheck runtime, source, mapping, type, effective baseline, expiry and freshness against durable state. Unchanged imports retain the source stamp. Edited values use ordinary validation and the save-time stamp. Report skipped fields and retain the draft on storage failure.
- [X] T015 Integrate exact per-quota resets with `src/stateTransitions.js`, `src/history/currentReadings.js`, `src/history/readings.js` and `src/components/ServiceCard.jsx`. Keep reset metadata tied to the effective reading, support old rows without it, clear it on manual overwrite or historical correction, and preserve the existing provider reset anchor, history rules and recommendation logic.
- [X] T016 Run `local-import/host.test.js`, `src/localImport/model.test.js`, `src/localImport/commit.test.js` and the foundational quickstart scenarios with stub sources. Verify the dedicated dashboard cannot send quota or history records to a shared backend even after startup or reconnect.

## Phase 3: User Story 1 — Import Codex quotas (P1)

**Independent test**: Map a Codex preset to two percentage quotas. Import a fixture whose newest eligible observation is in an older directory. Confirm, reload, then repeat and cancel. Check both reset instants and verify that the unrelated provider and currency quota stay intact.

- [X] T017 [P] [US1] Write synthetic rollout tests in `local-import/adapters/codex.test.js` for resumed and out-of-order sessions, default and alternate buckets, 300 and 10,080 minute windows, legacy nulls, invalid percentages, malformed or partial records, a newer one-window event over an older two-window event, stale-only and expired-only diagnostics with known timestamps, a mixed usable/expired event, and each scan limit. Verify a valid record after an oversized line is returned with limited scope.
- [X] T018 [P] [US1] Add the Codex end-to-end acceptance cases in `tests/integration/local-import-codex.test.js`. Exercise the launch read path with a disposable session tree, mapping to two different percentage modes and saving/resetting only the intended targets. Cover cancel through the draft workflow.
- [X] T019 [US1] Implement the Codex adapter in `local-import/adapters/codex.js`. Inspect active uncompressed rollouts, reject symlinks and non-regular objects, and use deterministic observation timestamp ordering and file/offset ties. Choose the newest matching event with at least one usable window and never fill another window from an older event. When none are usable, return the newest matching event’s diagnostic statuses and any known timestamps. Enforce scan-wide limits separately from the line cap, discarding oversized lines and continuing within the remaining budget.
- [X] T020 [US1] Register the Codex preset adapter in `local-import/read.js` and run the Codex fixture suite plus the Codex quickstart on the dedicated dashboard.

## Phase 4: User Story 2 — Import Claude Code quotas (P1)

**Independent test**: Follow documented status-line setup with a synthetic capture, first with both windows and then a partial capture. Confirm the preview and save behavior for a linked provider while retaining a separately configured status-line display.

- [X] T021 [P] [US2] Write capture and reader tests in `local-import/adapters/claude.test.js` covering both windows, null and independently missing windows, gateway-only data, expired and repeated observations, interrupted writes, and out-of-order callbacks.
- [X] T022 [P] [US2] Add the Claude Code end-to-end acceptance cases in `tests/integration/local-import-claude.test.js`. Feed synthetic status-line input through the capture entry point, read through the authorized host and verify a single eligible window leaves the other saved value and reset intact.
- [X] T023 [US2] Implement `local-import/capture-claude.js` and `local-import/adapters/claude.js`. Load the same versioned preset file as the launcher with `--config` and require a Claude preset selected by `--source`. Validate versioned snapshots, cap stdin at 256 KiB and atomically publish allowlisted `five_hour` and `seven_day` percentages and reset instants. Serialize publication per preset, preserve unchanged window timestamps, and keep the last useful capture on empty or gateway-only input.
- [X] T024 [US2] Register the Claude adapter in `local-import/read.js` after T020. Document installation, the versioned preset file, first useful capture, composing an existing status-line command and missing-window behavior in `docs/DEPLOYMENT.md`. Run the Claude fixture suite and quickstart.

## Phase 5: User Story 3 — Recover from unavailable or old data (P1)

**Independent test**: Use a stub preset to trigger each source failure without either provider installed. Verify field status, unchanged saved readings, concurrent-write protection and a successful manual save in each deployment.

- [X] T025 [P] [US3] Add failure recovery and persistence cases to `src/localImport/recovery.test.js` for missing, unreadable, incompatible, invalid, stale, expired and unknown-reset results, mapping changes, older drafts, partial results and rejected transaction retry.
- [X] T026 [P] [US3] Extend the deployment and storage-failure checks in `specs/009-local-quota-import/quickstart.md` to verify actionable unavailable messages in regular static and offline-shared mode and manual entry after each failure.
- [X] T027 [US3] Complete per-window and source fallback messages and retry behavior in `src/hooks/useQuotaImport.js`, `src/components/QuotaImportPreview.jsx` and `src/components/ProviderManager.jsx`. Show per-window diagnostics and any known age/reset even when no field can prefill. Show incomplete scan scope where applicable, leave ineligible fields untouched, and keep manual quota entry available. Verify the US3 cases with the stub preset.

## Phase 6: Cross-cutting verification and documentation

- [X] T028 [P] Document the stable loopback origin, source path opt-in, dedicated workspace setup and unsupported deployment behavior in `README.md`, `docs/DEPLOYMENT.md` and `docs/SECURITY.md`. Add the user-visible change to `CHANGELOG.md` under `[UNRELEASED]`.
- [X] T029 Ensure `npm test` in `package.json` includes the new host and synthetic integration suites. Run lint, test, build and the complete `specs/009-local-quota-import/quickstart.md` against a disposable workspace. Record browser and local privacy verification, including zero provider requests, credential-store reads and off-device transfers.

## Dependencies & Execution Order

- T001 precedes the foundation. T002–T004 can run together. T005–T006 establish the host contract, T007–T009 establish the dedicated runtime and transaction boundary, and T010–T015 complete the common workflow. T013 precedes T014–T015. T016 gates integration with real adapters.
- US1, US2 and US3 can be tested independently after the foundation. T017–T018, T021–T022 and T025–T026 are parallel test pairs after T016. T019 and T023 use separate adapter files and can proceed after their respective tests. Register adapters in T020 then T024 to avoid editing the dispatch file concurrently.
- T027 uses the common workflow and stub responses. Run it independently of the provider adapters after its tests. T028 and T029 follow all three story checkpoints.

## Implementation Strategy

Validate the local-only and transaction boundary first. Use the Codex flow as the first working demo. Complete both sources and failure recovery before calling issue #5 complete. Each story checkpoint uses synthetic data and can be verified without a real subscription login.

## Constitution Check

- **Routing value and explainability**: T011–T015 reduce quota transcription and surface age, reset and per-window status. T016 and the story checkpoints verify accepted readings reach the existing dashboard.
- **Determinism and regression safety**: T004, T013–T015, T017–T027 and T029 cover fixed eligibility rules, stable source selection, durable commits and recovery without changing routing rules.
- **Privacy and dependencies**: T002–T009 and T016 verify the isolated local runtime and source authorization. T028–T029 document and check the same-machine boundary using existing runtime dependencies.

## Phase 7: Convergence

- [X] T030 CRITICAL Add regression tests in `src/localImport/workspaceStore.test.js` for `confirmManualQuotas` (future reset kept, expired reset cleared, history rows appended) and `resetWorkspaceQuotas` (live values and imported resets cleared, history and bindings kept) per Constitution III (partial)
- [X] T031 Make `local-import/adapters/codex.js` reach the newest observation in an active rollout larger than the 16 MiB scan budget, within the existing scan bounds and still marking the scope `limited`, with a regression case in `local-import/adapters/codex.test.js` per FR-002 and US1/AC1 (partial)
- [X] T032 Name each saved window in the import result of `src/components/QuotaImportPreview.jsx`, not only the number of saved readings, per plan: import workflow contract "Report the accepted and skipped fields" (partial)
- [X] T033 Report CLI format drift as `incompatible` instead of `no_snapshot` or a silent skip. In `local-import/adapters/codex.js` count rate-limit records of an unknown shape and return `incompatible` when no recognized reading exists. In `local-import/capture-claude.js` and `local-import/adapters/claude.js` flag unrecognized status-line rate limits with `unrecognizedAt`, cleared by the next recognized capture. Update the `incompatible` message in `src/components/QuotaImportPreview.jsx`. Cover both adapters in their tests.
