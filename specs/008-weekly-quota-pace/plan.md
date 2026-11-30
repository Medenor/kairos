# Implementation Plan — Weekly Quota Pace

**Branch** — `008-weekly-quota-pace`

**Date** — 2026-11-30

**Spec** — [Feature specification](spec.md)

## Summary

Add opt-in weekly pace to quota rows and expanded provider cards. Use one pure comparison over timestamped readings and the existing reset boundaries. Store the preference in the existing provider definition and render the chart with inline SVG.

## Technical Context

- **Stack** — Node.js 26, JavaScript ES modules, React 18, Vite 5 and CSS Modules.
- **Storage** — Existing provider catalogue and workspace-scoped quota readings. Shared provider records use the existing backend, sync, export and backup formats.
- **Testing** — Node test runner, provider UI integration fixtures, backend contract/integration tests and the [manual quickstart](quickstart.md).
- **Platform and scope** — Offline-capable browser dashboard with optional shared backend. Sparse manual quota readings. No new dependency, API, clock source, schema version or history backfill.
- **Performance** — Group readings once per relevant provider recalculation, reuse the scoped history already in memory, and generate chart samples only for expanded cards. Select up to eight usable historical weeks at each position.

## Constitution Check

| Principle | Before research and after design |
| --- | --- |
| I. User-Value Routing First | Verdict and age are visible during provider selection. |
| II. Deterministic Rules Before Complexity | Comparison uses explicit rules and a supplied clock. Routing behavior stays independent. |
| III. Verifiable Changes and Regression Safety | Unit fixtures, persistence checks and UI walkthrough cover the spec. |
| IV. Explainable Recommendations and Observability | The chart and counts explain the pace verdict. Existing recommendation reasons are preserved. |
| V. Minimal-Dependency Frontend and Privacy-by-Default | Use local history and the existing opt-in shared workspace. Add no runtime dependency. |

## Project Structure

- `src/history/pace.js` and `src/history/pace.test.js` hold the calculation and fixtures. `src/history/periods.js` supplies reset boundaries.
- `src/providers/{schema,catalogue,runtime}.js` carry the preference. `src/components/{ProviderForm.jsx,providerDraft.js}` handle editing.
- `src/App.jsx` and `src/components/{ProviderManager,ServiceCard}.jsx` pass scoped readings and show the verdict. `src/components/{WeeklyQuotaPace.jsx,WeeklyQuotaPace.module.css}` render the expanded chart.
- `src/providers.ui.integration.test.js`, `src/providers/catalogue.persistence.test.js`, `src/services/localExport.js` and the backend provider, sync and backup tests cover existing paths.
- `README.md` and `CHANGELOG.md` document the feature.

## Phase 0 — Research

[Research decisions](research.md) resolve history selection, chart discontinuities, input dependency, and persistence.

## Phase 1 — Design

Use the [data model](data-model.md), [UI and persistence contract](contracts/weekly-pace.md), and [quickstart](quickstart.md). Build and verify the pure comparison first, then the collapsed verdict, opt-in form and expanded chart. Reuse current quota input and correction entry points. Issue #11 is an input dependency for end-to-end manual entry verification. PR #14 merged upstream after this branch’s base. Use a base containing that change for final input verification.
