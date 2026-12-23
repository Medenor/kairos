# Research — Orca quota sync

## Verified input and cadence

**Decision.** Support the plain JSON version 1 readings file verified on Orca 1.4.320. Use a configured local path and exact account selector. Support the local Claude and Codex session and weekly series.

**Rationale.** The installed build and persisted points confirmed the units, window lengths and account-specific series. On the inspected machine, the Claude account-specific series held newer values than its `default` series. The installed build defaults to polling every 15 minutes while watched and schedules a write five minutes after the first pending change. It can leave stored points unchanged across checks. Per-turn latency remains a live acceptance check. The [agent brief](https://github.com/Medenor/kairos/issues/27#issuecomment-7998904204) records the evidence.

**Alternatives considered.** Automatic account discovery would require guessing which series belongs to a configured Kairos quota. File modification time conflates observations, batching and unrelated series. Provider-specific usage caches hold token analytics. Compressed or future formats require separate evidence and support.

## Reader boundary

**Decision.** Add a sync-only extension of the existing preset loader and reader. Use one Orca adapter for both kinds, the existing safe regular-file opener, a bounded read and the existing observation normalizer.

**Rationale.** Sync setup and runs already use the preset loader, which is also called by the manual import host. Only sync entry points opt into Orca. Manual source metadata, capabilities and imports keep their current behavior. A file replaced during a bounded read can be retried on the next refresh.

**Alternatives considered.** A new launcher or listener duplicates lifecycle and access controls. Adding Orca to the manual host would expand the feature scope.

## Competing observations

**Decision.** Collect candidates before writing, group by provider and quota, evaluate eligibility against the effective dashboard reading and choose one candidate per target. The newest eligible observation wins. Classic wins an incoming tie, and an existing equal-time reading is preserved. Use the existing version-conflict retry and partial-write repair.

**Rationale.** The current source loop plans against an initial shared-state snapshot. Simply allowing overlapping bindings could write an older value after a newer history row or leave intermediate history and attribution dependent on iteration order. Selecting one winner also makes dry-run agree with a live run against the same snapshot.

**Alternatives considered.** Processing classic first or refreshing state after each write still allows intermediate history and does not guarantee one intended write per quota.

**Concurrency boundary.** The tie-break governs candidates present in one run. The existing per-config lock serializes overlapping runs on that machine. Across independently configured agents, equal-time rows can race before a live-state conflict is visible. Keep the existing higher-consumption rule for dashboard reconciliation. When consumption also ties, compare stable reading IDs lexicographically and select the smaller ID. Value, reset and provenance come from the selected row. Exercise this with two clients and test the newer-manual conflict independently.

## Shared state and rollout

**Decision.** Extend the existing source-kind allowlists and reuse reading rows and status records. Keep per-kind status and the current transport and retention rules. Reject a second preset of the same Orca kind within one sync configuration to keep its status unambiguous.

**Rationale.** The service already stores the needed quota, history and status payloads. Orca paths and selectors are machine-local. Older dashboards may lack Orca badges or status notices until updated. Existing classic-only configs remain valid on the new agent.

**Alternatives considered.** A separate Orca status record type or provider catalogue entry adds migration and UI work without improving attribution.
