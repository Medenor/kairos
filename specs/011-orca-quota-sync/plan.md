# Implementation Plan — Orca quota sync

**Branch** `011-orca-quota-sync`

**Date** 2026-12-23

**Spec** [Feature specification](spec.md)

## Summary

Extend the existing local quota agent with two Orca presets and arbitrate competing readings before writing shared state. Reuse existing eligibility, conflict and repair rules. Show Orca provenance and independent source health in the dashboard.

## Technical Context

| Area | Design context |
| --- | --- |
| Language and runtime | JavaScript ES modules, Node.js 26 |
| Dependencies | Existing Node built-ins, React and React DOM. No new runtime dependencies |
| Storage | Local preset and sync config files, the configured Orca readings file, existing shared quota, history and status records |
| Testing | Existing node:test fixtures, shared-service fake, payload tests, dashboard badge and notice tests, isolated live smoke test |
| Target | Local sync on the machine with Orca, initially verified on macOS, with the existing shared dashboard |
| Performance | Preserve the configured sync and status cadence. Bound each file read and preserve reading timestamps independently of refresh time |
| Constraints | Configured path only, read-only Orca input, no provider requests, credential access, new listening port or shared database migration |
| Scope | Two presets, two windows each, one preset per Orca kind per sync configuration, one classic/Orca pair per shared quota target, existing setup and dashboard entry points |

## Constitution Check

| Principle | Design gate |
| --- | --- |
| User-value routing | More current mapped quota values feed existing routing without routing-rule changes. |
| Deterministic rules | Each target has explicit bindings, eligibility rules and timestamp precedence. |
| Regression safety | Fixture and integration tests cover both providers, classic and manual compatibility, conflicts, repair, failure and data disclosure. Live verification records chat-to-disk timing. |
| Explainability | Existing recommendation reasons are preserved. Dashboard provenance, age and source status explain synced values. |
| Dependencies and privacy | Existing dependencies and LAN boundary suffice. Publish only existing quota, history and status fields. |

Pre-research and post-design checks pass.

## Project Structure

```text
specs/011-orca-quota-sync/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
└── contracts/
    └── orca-sync.md

local-import/
├── adapters/       # Orca input and fixtures
├── config.js       # Preset validation
├── read.js         # Adapter dispatch and observation normalization
└── sync/           # Setup, mappings, arbitration, status and shared writes
src/
├── history/        # Reading source allowlist
├── localImport/    # Shared sync rules, status and labels
└── components/     # Quota badges and sync notices
docs/               # Setup and troubleshooting
CHANGELOG.md
```

## Delivery sequence

1. Add synthetic fixtures and the sync-only reader contract. Cover exact account and window selection, normalized units, no snapshot, malformed input, bounded reads and manual-host isolation.
2. Update sync setup and mapping validation. Preserve legacy configs with omitted mapping kind by resolving it from loaded presets. Verify that only a corresponding classic/Orca pair can share a target and that conflicting mappings are rejected before writes to that target.
3. Stage reads and select a single eligible candidate for each target. Preserve per-source diagnostics and use the existing shared write, retry and repair path. Verify inverse source orders, equal-time precedence, dry-run, partial and concurrent writes, and backend failures. Cover row-first cross-client ties. Share effective-row selection between the dashboard value and badge for equal-time rows.
4. Extend persisted source recognition, dashboard provenance and separate status labels. Verify payload allowlists, local status retirement and the absence of Orca selectors from shared storage.
5. Update setup and troubleshooting docs and the unreleased changelog. Run the existing quality gates and the isolated checks in the [quickstart](quickstart.md), including the bounded live observation window and inconclusive outcome.

See [research](research.md), [data model](data-model.md) and [interface contract](contracts/orca-sync.md) for design decisions.
