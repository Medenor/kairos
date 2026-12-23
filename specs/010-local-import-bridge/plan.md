# Implementation Plan: Automatic Local Quota Sync to the Production Dashboard

**Branch**: `010-local-import-bridge` | **Date**: 2026-12-23 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/010-local-import-bridge/spec.md`

## Summary

A background job on the machine that holds the Codex and Claude Code data reads both sources with the 009 readers, applies the 009 freshness and conflict rules, and writes the result to the user's shared-state service as ordinary quota records, so the production dashboard and every other device see it through normal sync. Failures and CLI format drift are published as a per-source status record that the dashboard shows as a notice. It follows the surplus runner's pattern: a Node-built-ins client of the shared-state API with no listening socket and no backend change. A one-time `setup` command maps source windows to existing production providers and percentage quotas and installs a login-time job.

## Technical Context

**Language/Version**: JavaScript (ES Modules), Node.js 26 (`engines >=26`)

**Primary Dependencies**: none new. Node built-ins (`fetch`, `readline`, `fs`, `node:sqlite` for the existing capture lock) and React/React DOM already in the frontend

**Storage**: shared-state records (`quota_state`, `snapshot` for `quota-reading:*`, `routing_config` for the status record); a machine-local `sync.json` (mapping, API base, workspace) beside the 009 presets file; a launchd property list on macOS

**Testing**: `node:test` with synthetic CLI fixtures (009 `fixtures.js`) and an in-memory fake of the shared-state API; pure rule tests in `src/`; one UI test for the notice and badge

**Target Platform**: macOS login job (launchd) as the documented path. A generic cron or systemd-timer recipe is documented. Windows is out of scope

**Project Type**: CLI agent plus small frontend additions (status notice, source badge)

**Performance Goals**: a run completes in under 5 seconds for typical data, bounded by the 009 scan limits (2 s, 16 MiB, 64 files)

**Constraints**: no inbound port; no credential reads; no provider requests; payload limited to quota values, times and status; safe under overlapping runs; backend and database schema unchanged

**Scale/Scope**: 1 to 4 sources, up to 8 mapped quotas, one run every 5 minutes

## Constitution Check

*GATE: passes with one tracked exception (see Complexity Tracking).*

| Principle | Check |
| --- | --- |
| I. User-value routing first | Removes manual quota updates, the main friction in routing accuracy. Pass. |
| II. Deterministic rules | Selection, freshness and conflict rules are the pure 009 rules plus one new pure function (`decideWrite`). No heuristics. Pass. |
| III. Verifiable changes | Fixtures for both CLIs, fake service, a test per acceptance scenario, regression test for each conflict rule. Pass. |
| IV. Explainable, observable | Every synced value carries its source and age. Status record and notice explain failures and drift. Pass. |
| V. Minimal dependency, privacy by default | No new dependency. Quota data leaves the machine only to the user's own shared-state service after explicit setup with a stated disclosure. The static frontend still works with no backend. Pass, with the disclosure required in setup output and docs. |
| Product constraints | Recommendations still work offline. Provider list stays user-declared. Pass. |

**Exception**: 009 required review before saving and forbade publishing to shared state. This feature relaxes both by the user's explicit decision. Tracked below.

## Project Structure

### Documentation (this feature)

```text
specs/010-local-import-bridge/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── shared-records.md     # records the agent writes and the dashboard reads
│   └── sync-cli.md           # setup, run, status, stop, config file
├── checklists/requirements.md
└── tasks.md                  # created by /speckit-tasks
```

### Source Code (repository root)

```text
local-import/
├── adapters/                 # 009 readers, unchanged
├── capture-claude.js         # 009 status-line capture, unchanged
├── config.js                 # 009 presets, unchanged
├── read.js                   # 009 reader envelope, reused in-process
└── sync/
    ├── cli.js                # setup | run | status | stop | uninstall
    ├── config.js             # sync.json load, validate, write (private mode)
    ├── apiClient.js          # thin wrapper over runner/api-client.js with record types
    ├── plan.js               # read sources, build candidate writes (uses src/localImport/syncRules.js)
    ├── write.js              # idempotent record writes, conflict handling
    ├── status.js             # status record build and publish
    ├── schedule.js           # launchd plist render/install/remove, cron recipe text
    └── *.test.js

src/
├── localImport/
│   └── syncRules.js          # pure: mapping validation, decideWrite, status staleness
├── history/readings.js       # optional `source` field accepted on a reading
├── hooks/useSharedQuotaState.js   # expose synced-source info from pulled records
└── components/
    ├── QuotaSyncNotice.jsx   # per-source problem/staleness notice
    └── ServiceCard.jsx       # "from Codex, 4 min ago" badge

runner/api-client.js          # `getByKey` and list accept a record type (backward compatible)
docs/DEPLOYMENT.md, docs/SECURITY.md, docs/agents/architecture.md, CHANGELOG.md
package.json                  # "quota-sync" script
```

**Structure Decision**: a new `local-import/sync/` module beside the 009 code it reuses, plus a pure rules file in `src/localImport/` so the agent and the dashboard cannot disagree on staleness or conflict decisions (the same split as `src/surplus/` and `runner/`). No change under `backend/`.

## Complexity Tracking

| Violation | Why Needed | Simpler Alternative Rejected Because |
| --- | --- | --- |
| Unreviewed automatic write of local readings to shared state (relaxes 009 FR-005 and its assumption on shared state) | The user's goal is to stop entering values in production. | Copy-and-paste and the local dashboard were rejected by the user. Mitigated by mapped-quota-only writes, 009 freshness and conflict rules, source badges and a failure status. |
| Reading rows written for synced values | The pace graph and history use them, and a manual entry writes one. | Writing only live state would leave pace and history blind to synced readings. |
