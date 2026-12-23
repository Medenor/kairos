# Planning Research: Local CLI Quota Import

The [issue research](../../docs/research/issue-5-local-quota-import.md) documents the provider formats and compatibility evidence. This note records the design choices for feature 009.

## D1. A dedicated local dashboard origin

**Decision.** Launch an optional Node host on an explicit IPv4 loopback address and stable port. Serve the built assets and the read endpoint on the same origin. Activate a local-only runtime with no shared workspace discovery, sync, bootstrap or migration. Require explicit provider setup in that browser origin.

**Rationale.** Offline shared mode can still discover a backend, adopt local readings and upload them when it reconnects. A stable origin preserves browser storage across launches. Exact Host and Origin checks, a per-launch secret, no CORS and a restrictive Content Security Policy limit access to the authorized dashboard. [Shared quota hook](../../src/hooks/useSharedQuotaState.js), [history adoption](../../src/history/readingStore.js), [Node listener documentation](https://nodejs.org/api/net.html#serverlistenport-host-backlog-callback), [browser origin rules](https://developer.mozilla.org/en-US/docs/Web/Security/Defenses/Same-origin_policy).

**Alternatives considered.** The current shared API has LAN trust and wildcard CORS. A separate reader called from a hosted dashboard would still need to safeguard the hosted dashboard's shared-mode persistence. A file picker requires repeated manual file selection. [Kairos security model](../../docs/SECURITY.md).

## D2. Bound source reads and report partial results

**Decision.** Use bounded on-demand scans of active uncompressed Codex rollouts and a schema-versioned minimal Claude Code capture. Select the newest matching Codex event with an eligible window by its observation timestamp. Return any other window from that same event with its own status. If no event has a usable window, return diagnostic statuses and known times from the newest matching event. Oversized lines are discarded individually within the scan-wide budgets. For Claude Code, keep the age of an unchanged window across repeated callbacks.

**Rationale.** Session directory dates are creation dates and Codex may emit cached snapshots again. Claude Code callbacks can repeat a reading or omit a window after reset. Track event or capture age as observed locally and apply the exact reset timestamp as an independent eligibility check. [Provider source research](../../docs/research/issue-5-local-quota-import.md).

**Alternatives considered.** Filename order can miss resumed sessions. Combining windows across rollouts can mix captures. Polling, provider requests and parsing gateway spend conflict with feature scope.

## D3. Commit source timestamps and resets with their readings

**Decision.** Reuse the catalogue and history domain shapes in a dedicated local workspace adapter. Use a single IndexedDB read/write transaction for the active catalogue, source mappings, quota state and reading history involved in a save. Commit accepts a current subset, preserves each unedited observation time and carries its reset with that reading. Weekly summaries derive from the committed state.

**Rationale.** Existing quota and history persistence writes separate browser keys and can publish state before storage succeeds. The existing history projection can also supersede live state. Reading and writing both in the same transaction gives the commit a current baseline and avoids partial saves across tabs. IndexedDB is built into the browser and supports transactional object stores. [Current reading projection](../../src/history/currentReadings.js), [existing local quota hook](../../src/hooks/useQuotaState.js), [IndexedDB transactions](https://developer.mozilla.org/en-US/docs/Web/API/IndexedDB_API/Using_IndexedDB#adding_retrieving_and_removing_data).

**Alternatives considered.** Stamping imports with the save time hides source age. Storing only a provider-level reset loses one window and can move existing routing and history boundaries. Saving history and quota state in independent browser writes requires a recovery journal to handle interruption or storage failure.
