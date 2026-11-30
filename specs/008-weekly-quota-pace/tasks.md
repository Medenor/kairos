# Tasks — Weekly Quota Pace

**Input** — [Spec](spec.md), [plan](plan.md), [research](research.md), [data model](data-model.md), [contract](contracts/weekly-pace.md) and [quickstart](quickstart.md)

## Phase 1 — Setup

- [x] T001 Verify the Node version and baseline commands in `package.json`. Verify whether the branch contains PR #14 and use its manual-input behavior for final validation per `specs/008-weekly-quota-pace/quickstart.md`.

## Phase 2 — Foundation

- [x] T002 [P] Add preference validation and round-trip coverage in `src/providers/schema.test.js`, `src/providers/catalogue.persistence.test.js`, `backend/tests/contract/provider-records.contract.test.js`, `backend/tests/integration/us1-shared-sync.test.js` and `backend/tests/integration/us3-backup-restore.test.js`. Include legacy omission and local export via `src/services/localExport.js`. (FR-001, FR-002, SC-001)
- [x] T003 [P] Write failing pure comparison fixtures in `src/history/pace.test.js`. Cover conversion, interpolation, lower readings, 48 elapsed hours inclusive, empty weeks, latest eight usable weeks including older-than-53 history, odd/even median, minimum three, both inclusive 10-point boundaries, age, reset alignment, reading/reset corrections, timezone offsets and DST. (FR-005–FR-009, SC-003)
- [x] T004 Implement the preference through `src/providers/schema.js`, `src/providers/catalogue.js` and `src/providers/runtime.js`. “`showWeeklyTrend` is an optional boolean. Absence means false.” Preserve it across schedule/type edits, shared payloads, backup and export. (FR-001–FR-003)
- [x] T005 Implement pure boundaries and comparison in `src/history/pace.js` using `src/history/periods.js`. Use named constants for 8 weeks, 3 weeks, 10 points and 48 hours. “Use finite percentages from 0 to 100.” “Currency readings are excluded.” “Start inclusive, end exclusive.” “Positions are fractions of actual elapsed cycle time.” Use the supplied current time for age and filter future readings. (FR-005–FR-009, SC-003)

## Phase 3 — US1: Compare usage while choosing a provider (P1)

**Independent test** — Seed a weekly opt-in with 47% used and a median of 30% at that reading. Expect “17 pts above usual” and age on its collapsed quota row.

- [x] T006 [US1] Add seeded collapsed-card tests in `src/providers.ui.integration.test.js` for the verdict, stale age, exact thresholds, opt-out and no reset date. (FR-003, FR-007, FR-008, SC-002)
- [x] T007 [US1] Pass reactive, workspace-scoped history from `src/App.jsx` through `src/components/ProviderManager.jsx` to `src/components/ServiceCard.jsx`. Group by stable provider and quota IDs. “Only weekly percentage quotas with a valid last reset date can display pace.” Render the read-time verdict and age and suppress the verdict for an unsupported or empty cycle. Keep quota values and peak history independent. (FR-003, FR-007–FR-009)

## Phase 4 — US2: Opt in per quota (P2)

**Independent test** — Enable one of two weekly percentage quotas and round-trip the provider. Check that the unticked quota stays off and the currency quota has no checkbox.

- [x] T008 [US2] Add form fixtures in `src/providers.ui.integration.test.js` for a weekly provider with mixed quota types, other schedules, legacy omission and an existing true preference. (FR-001–FR-003, SC-001)
- [x] T009 [US2] Carry the preference in `src/components/providerDraft.js` and render the checkbox in `src/components/ProviderForm.jsx` for weekly percentage quotas, including before a reset date is set. Preserve dormant preferences and avoid creating readings from a preference-only edit. (FR-001–FR-003)

## Phase 5 — US3: Inspect the weekly comparison (P3)

**Independent test** — Seed three usable weeks early and two at the latest reading. Check the earlier usual segment, count of two, dotted even pace and absence of a verdict.

- [x] T010 [P] [US3] Use the chart view data from `specs/008-weekly-quota-pace/contracts/weekly-pace.md` to add chart sampling unit fixtures in `src/history/pace.test.js` for cutoff discontinuities and earlier supported segments, and render fixtures in `src/providers.ui.integration.test.js` for current points, age, both empty states and the text/table equivalent. (FR-004, FR-006–FR-010, SC-002–SC-004)
- [x] T011 [P] [US3] Build the inline SVG chart and text/table equivalent in `src/components/WeeklyQuotaPace.jsx` and `src/components/WeeklyQuotaPace.module.css` against the chart view data in `specs/008-weekly-quota-pace/contracts/weekly-pace.md`. Use points, solid usual segments and a dotted even-pace line that are readable at narrow widths in both themes. (FR-004, FR-010–FR-011, SC-004)
- [x] T012 [US3] Produce the chart view data defined in `specs/008-weekly-quota-pace/contracts/weekly-pace.md` in `src/history/pace.js` with the same comparison used by the verdict, preserving cutoff discontinuities and gaps. Feed the chart only when expanded in `src/components/ServiceCard.jsx`, with explanation and usable-week count when appropriate. (FR-004–FR-010, SC-002)

## Phase 6 — Polish and verification

- [x] T013 [P] Describe opt-in and chart interpretation in `README.md` and add a user-visible entry to `CHANGELOG.md` under `[UNRELEASED]`. (FR-001, FR-004, FR-007)
- [x] T014 Run lint, full test and build commands in `package.json` and the end-to-end checks in `specs/008-weekly-quota-pace/quickstart.md`. Check reading and reset corrections, sync, backup, export, both themes, narrow widths and offline use. Confirm no runtime dependency or recommendation, reason, surplus, or peak-history behavior changes. (FR-002, FR-003, FR-009–FR-011, SC-001–SC-004)

## Dependencies and execution order

- Run T001, then write T002 and T003 before T004 and T005. The two fixture tasks use different files.
- US1 requires the foundation. US2 can use a seeded catalogue after the foundation and be validated independently of the verdict. T006 and T008 share a test file and must run sequentially.
- US3 uses the pure comparison and US1 card wiring. T010 and T011 can run in parallel against the chart view data defined in the contract. T012 integrates their results.
- T013 can start once the user-facing behavior is defined. T014 follows integration and uses the merged manual-entry change for the manual input check.

## Implementation strategy

The first demonstrable increment is the collapsed verdict and age with seeded opt-in data. Follow with the opt-in workflow and chart. The complete release includes all three stories and final verification.

## Phase 7: Convergence

- [x] T015 Preserve both inclusive 10-point verdict boundaries through interpolation in `src/history/pace.js` per FR-007, US1/AC3 and SC-003 (partial). Add regression fixtures for 22% against 12% interpolated usual and 45% against 55% interpolated usual. Retain above- and below-usual verdicts for differences genuinely outside the band.
- [x] T016 State the even-pace reference endpoints in the accessible chart text in `src/components/WeeklyQuotaPace.jsx` per FR-004, FR-010 and US3/AC2 (partial). Verify that an opted-in quota with neither current readings nor usable past weeks exposes the same 0% at reset to 100% at the next reset reference as the SVG.
