# Feature Specification — Orca quota sync

**Feature branch** `011-orca-quota-sync`

**Created** 2026-12-23

**Status** Draft

**Input** [Issue #27 and agent brief](https://github.com/Medenor/kairos/issues/27#issuecomment-7998904204)

## User Scenarios & Testing

### User Story 1 — Sync quota readings from my Orca account (P1)

As a user who chats in Orca, I want my existing Claude and Codex quotas to reflect the readings Orca records for the accounts I use, so I can choose a provider based on current usage.

**Why this priority** — This makes the dashboard useful when terminal-based quota sources lag behind Orca.

**Independent test** — Configure both presets against a local test file with account-specific and default readings, then run one normal sync and inspect the four mapped quotas.

1. **Given** a configured Orca file and selected Claude and Codex accounts, **when** usable 5 h and 7 d readings are available, **then** the existing mapped quotas show the corresponding values, ages and “From Orca” attribution.
2. **Given** a selected account and a separate default series, **when** the default series contains different values, **then** the sync uses only the selected account's series.
3. **Given** only one window has a usable reading, **when** the sync runs, **then** that window can update independently and the other keeps its last saved value.

### User Story 2 — Combine Orca and terminal readings (P1)

As a user who switches between Orca and the terminal, I want each quota to reflect the freshest usable reading from either source while preserving newer manual entries.

**Why this priority** — Switching work surfaces should require no changes to the quota mapping.

**Independent test** — Map both sources to the same quota and run cases with Orca newer, the terminal newer, and manual entry newer.

1. **Given** both sources supply a usable reading for the same quota, **when** the sync processes them in either order, **then** the final value and attribution reflect the newer observation.
2. **Given** a newer or equally recent saved reading, **when** an older or equal-time reading arrives, **then** the saved value, attribution and age are preserved.
3. **Given** a file is rewritten with the same observation, **when** the sync reads it again, **then** the reading age and history stay unchanged.

### User Story 3 — Diagnose a failing Orca source (P2)

As a user, I want the dashboard to identify which Orca source has a problem so I can repair it while retaining trustworthy quota values.

**Why this priority** — Orca's local file format can change between releases.

**Independent test** — Import a good reading, then supply an unsupported format and inspect the source status and the saved values.

1. **Given** an Orca source previously synced, **when** its file changes to an unsupported version or shape, **then** that source reports `incompatible` and shows its last successful refresh. The last good values remain visible and age normally.
2. **Given** a selected account or window has no readings in an otherwise recognized file, **when** the sync runs, **then** the absence is reported through existing sync diagnostics and other usable readings remain eligible.
3. **Given** an Orca preset fails and a classic source remains usable, **when** the sync runs, **then** the classic source can still update the mapped quota.

### Edge Cases

- A missing or unreadable file uses the corresponding existing source status.
- A reading with an absent reset is recognized but is ineligible for publication under the existing unknown-reset rule. Invalid percentages, future timestamps, expired windows and stale readings follow the existing eligibility rules.
- The 5 h and 7 d windows may have different observation times. Age and conflict resolution apply independently.
- If two eligible incoming readings differ at the same timestamp and no reading at that time has been saved, use the classic source as the tie-break. A reading already visible at that timestamp is preserved by the write decision. Concurrent equal-time rows use the dashboard reconciliation rule in FR-004.
- A removed or retyped quota uses the existing broken-mapping behavior. Retrying or overlapping refreshes preserves existing conflict and deduplication guarantees.

## Requirements

### Functional Requirements

- **FR-001** — The existing automatic local sync MUST offer `orca-claude` and `orca-codex` as optional presets for the 5 h and 7 d windows of existing providers and percentage quotas.
- **FR-002** — Setup MUST let the user select the intended local Orca account independently for each preset. `default` is a valid explicit choice. The sync MUST use the selected series exclusively and report an absent selection through existing diagnostics.
- **FR-003** — A quota MUST accept an explicit mapping from both its classic source and corresponding Orca preset for the same window. Classic-only setups and the existing manual entry flow MUST remain usable.
- **FR-004** — The sync MUST use each point's observation time, consumed percentage and reset instant, apply the existing eligibility and quota conversion rules, and prefer the freshest eligible observation per quota. A value already visible when Kairos decides whether to write, including after a conflict reload, takes precedence at the same or newer timestamp. If concurrent clients nevertheless persist different rows at the same instant, retain the dashboard's higher-consumption rule and resolve any remaining tie by stable reading identity. The value, reset and attribution MUST come from the same effective row.
- **FR-005** — When an Orca reading is the effective dashboard value, the dashboard MUST show “From Orca” with the reading age based on its observation timestamp.
- **FR-006** — Each automatic sync configuration MUST allow at most one preset of each Orca kind and reject duplicate kinds during preset validation. Each configured kind MUST have independent status using the existing per-kind sync reporting. Unsupported versions and incompatible shapes MUST report `incompatible`. An unchanged valid file MUST preserve the age of saved observations and remain eligible for ordinary status reporting.
- **FR-007** — The sync MUST read only configured local paths with read-only access. It MUST use the existing shared-state destination and allowlist. Raw records, account identifiers and paths MUST stay on the local machine. The integration MUST access no credential store, make no provider request, and open no listening port.
- **FR-008** — User documentation MUST explain account selection, source attribution and the difference between Orca refreshing a quota and persisting a changed observation. Verification MUST include synthetic coverage for both providers and a live smoke test for each provider that records when a changed observation becomes available on disk.

### Key Entities

- **Orca source preset** — A configured local file, provider kind and selected account used to read quota windows.
- **Quota observation** — One window's consumed percentage, observation time, optional reported reset and source.
- **Sync mapping** — An explicit association between a source window and an existing provider quota.
- **Source status** — The preset's last successful refresh, last observation and current problem.

## Success Criteria

- **SC-001** — With both presets configured and all four mapped readings eligible on disk, all four appear with the expected values, resets, ages and provenance after one successful Kairos refresh and dashboard sync.
- **SC-002** — Tests with Orca newer, the classic source newer, equal timestamps and a newer manual entry yield the expected effective value in both source orders. Replaying a saved observation creates zero extra history rows. Concurrent equal-time rows produce the same effective value, reset and attribution in either history order.
- **SC-003** — At the next successful sync and dashboard update, an unsupported Orca format surfaces as `incompatible` for the affected preset and causes zero writes from that preset to quota values. A healthy mapped source can still update independently.
- **SC-004** — The live verification records one changed observation per provider, including the observed timestamp and when the data first became visible on disk. Allow up to 30 minutes per provider from the first representative turn. If no changed observation appears, record the run as inconclusive and keep live validation open for that provider.
- **SC-005** — Verification finds zero outgoing raw Orca records, local paths or account identifiers. The classic-only and manual-entry regression scenarios continue to pass.

## Assumptions

- The feature builds on the feature 010 background sync in shared mode. The local machine running Kairos sync has read access to the configured Orca readings file.
- The format verified in Orca 1.4.320 is the initial compatibility target. It contains distinct per-account series, quota windows and observation timestamps. See the [agent brief](https://github.com/Medenor/kairos/issues/27#issuecomment-7998904204) for the observed format and timing evidence.
- Orca controls the upstream cadence. The inspected build defaults to 15-minute polling while watched and batches changed readings for five minutes before writing. The timing during representative chat turns remains a live verification item.
- Explicit account selection and classic-source precedence for an otherwise unresolved incoming timestamp tie are initial product defaults.
- Scope is the automatic quota sync for existing providers. Orca installation, provider authentication and the manual-import workflow are outside this feature.

## Constitution Alignment

- **Routing value** — Existing routing decisions can use quota values from the user's Orca activity.
- **Determinism and explainability** — Explicit source and account selection, per-window timestamps, defined precedence and dashboard attribution explain why a reading won.
- **Verification** — Acceptance scenarios cover source order, old configurations, format drift and the expected payload. Live verification covers the upstream observation delay.
- **Dependency and data locality** — The feature uses the existing sync and shared-state boundary, with no additional runtime dependencies required.
