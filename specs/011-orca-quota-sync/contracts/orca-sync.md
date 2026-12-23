# Orca sync interfaces

## Local preset declarations

Extend the version 1 preset document for automatic sync only. An example entry, with a path relative to the preset file:

```json
{
  "id": "my-orca-claude",
  "label": "Orca Claude",
  "kind": "orca-claude",
  "readingsPath": "./orca-usage-readings.json",
  "account": "default"
}
```

Use `orca-codex` to select Orca's Codex namespace. Both presets may point to the same file and select separate accounts. Reject a sync configuration containing more than one preset of either Orca kind. Resolve relative paths using the existing preset rules. Read only the configured regular file, using the existing path safety checks, reader timeout and a bounded read. Set an initial cap of 2 MiB based on the verified build's readings store. A capped read reports `scan_limited`. The manual import launcher continues to use classic presets only.

The existing `quota-sync setup`, `run` and `status` commands own configuration and reporting. Setup accepts an explicit account through the local preset and allows a matching classic/Orca pair for the same provider, quota and window. Resolve kind from the loaded preset for older mappings that omit it. Reject mismatched kinds, duplicate same-kind bindings and shared targets spanning different windows. Keep existing private-file permissions.

## Orca input

- Accept a version 1 JSON object with a `series` object. Select exact keys `local|claude|<account>|session` and `local|claude|<account>|weekly`, or their `codex` equivalents.
- Within each selected series validate the window length and point shape `[observedAtUnixSeconds, usedPercent, resetsAtUnixSecondsOrNull]`. Use the latest timestamp for that window. Convert seconds to instants and route eligibility through the existing normalizer. Preserve a nullable reset for diagnosis and never substitute the file timestamp.
- Missing or empty selected series uses the existing no-snapshot or per-window missing diagnostic. Unsupported version, malformed JSON or structurally incompatible selected series reports `incompatible`; ignore unrelated account and provider series. Existing path and I/O diagnostics still apply.

## Shared outputs and dashboard

Use current quota and history writes, with `orca-claude` or `orca-codex` in the reading's `source` field. Use `quota-sync-status:orca-claude` and `quota-sync-status:orca-codex` with the existing status payload. Quota badges say “From Orca”; status notices distinguish Orca Claude from Orca Codex. The configured file path, selectors and raw readings do not enter any shared payload. For concurrent equal-time history rows, retain the higher-consumption rule and select the lexicographically smaller stable reading ID when consumption ties. Use the same selected row for the effective value, reset and badge. This dashboard reconciliation is independent of the classic-source tie-break among incoming candidates in a single run. No new service endpoint or database schema is needed.
