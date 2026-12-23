# Data Model — Orca quota sync

| Entity | Fields and rules |
| --- | --- |
| Orca preset | Existing preset ID and label, kind `orca-claude` or `orca-codex`, configured `readingsPath`, exact local `account` selector. `default` must be explicit. The kind determines the provider namespace in Orca. A sync configuration contains at most one preset of each Orca kind. |
| Orca series | Local scope, provider, account and window. Expect `session` with 300 minutes or `weekly` with 10,080 minutes. A point holds observation time, consumed percentage and optional reset. |
| Sync mapping | Existing source ID, provider ID and window-to-quota bindings, with optional persisted kind. Target identity is provider ID plus quota ID. A target can have at most the matching classic and Orca kinds for one window. |
| Candidate | Source kind, target, window, value in the quota's input mode, observation instant, reset and eligibility. Use existing normalized observation statuses. |
| Effective reading | Existing quota live state overlaid with reading history. Its observation time governs precedence. If concurrent history rows tie on observation time, higher consumed percentage wins, then the lexicographically smaller stable reading ID. The selected row supplies the value, reset and attribution. |
| Source status | Existing version 1 status keyed by kind, with previous success, last observation, heartbeat, scope and problem. Orca Claude and Orca Codex have distinct status keys. |

## Validation and transitions

1. Resolve and validate presets and bindings locally. A missing preset yields the existing broken-mapping result. An invalid target cannot enter arbitration.
2. Read the selected local account and classify each mapped window. Unknown reset stays a recognized observation but cannot be published as current.
3. Rank eligible incoming candidates per quota by observation time, using classic precedence for an incoming tie. Recheck the selected candidate against current saved state when the shared write reports a conflict. An equal-time reading already visible to the write decision is preserved. Concurrent equal-time rows follow the effective-reading rule above. A matching duplicate can repair incomplete live records under the existing repair rule.
4. Record the winner through the existing history and live-state writes. Keep status and diagnostic results for each source even when it loses arbitration or cannot be read. The next valid read clears a prior format error under the normal heartbeat rules.

Paths, account selectors and raw file content remain local. The shared records keep their existing versions and gain two recognized source kinds.
