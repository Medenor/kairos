# Implementation Plan: Local CLI Quota Import

**Branch**: `009-local-quota-import` | **Date**: 2026-12-23 | **Spec**: [spec.md](spec.md)

## Summary

Add an opt-in Kairos launch mode for the device running the provider CLIs. Serve the built dashboard and a small same-origin quota reader from a dedicated loopback listener. Import reads the configured Codex session tree or Claude Code capture on demand and returns an allowlisted snapshot. Users bind its windows to existing quota IDs, review an editable draft and confirm a local commit. The dedicated dashboard origin lets Kairos reuse its quota catalogue, recommendations and history while preventing shared-state discovery and adoption of imported data.

## Technical Context

| Area | Design |
| --- | --- |
| Language and dependencies | JavaScript ES modules, Node.js 26 built-ins, existing React and React DOM runtime and Vite build. |
| Storage | An IndexedDB workspace on a dedicated browser origin for the catalogue, quota state, bindings and reading history. Claude Code uses a private versioned snapshot on disk. No shared schema migration. |
| Testing | Existing `node:test` suites, synthetic input directories, loopback contract tests, quota commit scenarios and browser smoke checks. |
| Deployment | Optional host process on the CLI machine. Existing static and shared deployments retain manual quota entry. |
| Performance | A bounded scan returns results or an actionable partial/unavailable status. Initial limits are defined in the [reader contract](contracts/local-reader.md). |
| Scope | Two source adapters, the local host command, and mapping, preview and save for existing percentage quotas. |

## Constitution Check

| Principle | Before design | After design |
| --- | --- | --- |
| I. Routing value | Directly reduces quota transcription. | Confirmed readings reach the existing dashboard and recommendation inputs. |
| II. Deterministic rules | Match source windows and quota IDs explicitly. | Stable candidate ordering, fixed freshness checks and pure save decisions preserve existing routing rules. |
| III. Verification | Verify both sources and the full confirm flow. | Contracts and quickstart cover parser drift, stale and expired readings, concurrent edits and mode isolation. |
| IV. Explainability | Display observation age and source availability. | Draft reports why a window is excluded. Confirmed observation times reach existing freshness consumers. |
| V. Privacy and dependencies | Keep the import optional and on-device. | Dedicated origin and local-only runtime avoid sync. Built-in Node modules keep runtime dependencies unchanged. |

## Project Structure

### Documentation

```text
specs/009-local-quota-import/
├── plan.md
├── research.md
├── data-model.md
├── contracts/
│   ├── local-reader.md
│   └── import-workflow.md
└── quickstart.md
```

### Source Code

```text
local-import/        Loopback host, source adapters and Claude Code snapshot writer
src/components/     Provider binding settings and quota import preview
src/hooks/          Local-only startup gate, import orchestration and local persistence
src/history/        Existing projection and history integration points
src/stateTransitions.js
docs/               User setup, privacy boundary and release notes
```

The optional host process reuses the existing built dashboard. Keep provider-specific parsing in the host adapters and use opaque provider and quota IDs in browser state. Route static and shared builds through their existing paths.

## Implementation Sequence

1. Establish the dedicated local launch mode and enforce loopback access before adding filesystem reads. Verify a shared backend available on the machine receives no requests from this mode.
2. Build the two adapters against synthetic fixtures. Implement the authorized read route and Claude Code capture command.
3. Add per-provider binding, draft preview and commit validation. Wire accepted updates into the local state and reading history, then verify that effective readings and reset display survive reload.
4. Verify both complete workflows, privacy isolation, shared/static manual fallback and existing regressions. Update deployment and security documentation and the unreleased changelog during implementation.

## Design Artifacts

[Research decisions](research.md) · [Data model](data-model.md) · [Local reader contract](contracts/local-reader.md) · [Import workflow contract](contracts/import-workflow.md) · [Validation quickstart](quickstart.md)
