# Data Model: Local CLI Quota Import

## Reader configuration

- A source preset has an opaque ID, user-facing label, adapter kind (`codex` or `claude`) and a machine-local root or capture location. The host owns configured paths. The launcher and Claude writer use the same [versioned preset file](contracts/local-reader.md#source-presets). The browser sees only preset IDs, labels and kinds.
- A Claude capture stores schema version and allowlisted window data. Each window has its observation time, consumed percentage and reset instant. A new valid capture can be partial. A capture may carry `unrecognizedAt`, set when the latest status-line input had rate limits in an unknown shape. It marks the source incompatible until the next recognized capture. A callback with no usable windows leaves the last useful capture available.

## Source binding

- Key by existing provider ID. Store one enabled source preset and a mapping from `5h` and `7d` to distinct existing percentage quota IDs. Either window can be unmapped.
- Recheck that the provider, source and quota IDs exist and that selected quota types are compatible. Labels are display metadata. Renames preserve IDs.
- The binding belongs to the dedicated local workspace. It does not participate in shared records or export. Removing a provider or quota invalidates the affected binding before another import can save.

## Observation and draft

- A normalized observation has a window ID, finite consumed percentage, UTC `observedAt` and optional UTC `resetAt`. Preserve fractional precision. A usable observation has a value from 0 to 100, a nonfuture observation time within the window's freshness limit, and a valid reset after the current time.
- The preview holds the source and mapping used at load, the original observation, baseline effective reading and expected input type for each target, validation status and optional draft value. The preview lives in memory until cancel or save. Opening or editing it does not persist quota data.
- A baseline includes the effective value, stamp and reset so a concurrent write or historical correction can be detected. Compare timestamps as instants. Imported values convert to the quota's declared input mode.

## Committed reading

- Reuse existing provider ID, quota ID, input type, value and reading stamp fields. Add optional exact UTC `resetAt` to the live reading metadata and to the corresponding local reading-history row. Read old entries without reset metadata normally.
- Apply accepted live values, stamps, resets and reading-history rows in one local workspace transaction. Keep the provider-level recurrence and reset anchor independent. Where local history supplies the effective reading, project the reset from that same row.
- A manual overwrite or a historical correction clears that reading's imported reset metadata. An explicit confirmation of the same saved value preserves its known reset only while it is still in the future. Reset All clears live imported resets with live readings. Historical rows follow existing history behavior.
- Keep the existing provider and quota checks, history IDs and projection rules. Any accepted import adds at most one history row per updated quota. Duplicate imports add none.
