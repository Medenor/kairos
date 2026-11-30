# Research — Weekly Quota Pace

## Reset boundaries and historical data

**Decision** — Reuse `src/history/periods.js` with the active provider schedule and last reset date. Read the current workspace’s timestamped quota history, keyed by provider and quota IDs. Override the period helper’s 53-cycle display default with the reachable history span or page until exhausted. Scan past cycles newest first until eight usable weeks qualify at a position or the available history is exhausted.

**Rationale** — Shared boundaries honor the provider’s reset clock and timezone. Normalized cycle position handles DST while the 48-hour hold uses absolute time. Empty cycles cannot contribute. Filter to percentage readings and order by parsed instant so equivalent timestamps with different offsets sort consistently.

**Alternatives considered** — Fixed 168-hour cycle arithmetic drifts across DST. Weekly snapshots lose intermediate readings. Limiting the scan to eight calendar weeks discards valid older readings when recent weeks are sparse.

## Preference and input

**Decision** — Persist an optional boolean in the provider definition and carry it through schema validation, catalogue writes, runtime mapping and form drafts. Keep it dormant when the provider or quota becomes ineligible. Treat issue #11 as separate input work and use timestamped fixtures to verify pace.

**Rationale** — Provider definitions already travel through local storage, shared sync, backup and export. Existing records can omit the field. Temporary schedule or type edits need no data migration.

**Alternatives considered** — A separate preference store would require its own sync and export. Inferring short-window quotas from names or readings would make opt-in behavior unpredictable.

## Chart and verdict

**Decision** — Use a pure point evaluator for both the read-time verdict and chart. Build SVG segments from cycle positions with samples at readings and eligibility boundaries, splitting at changes in the eligible set so the chart cannot connect a discontinuity or unsupported span. Supply numeric chart data in a table and identify series by point, solid stroke and dotted stroke.

**Rationale** — The two surfaces share one calculation, and a supported earlier segment can remain visible when the latest reading has insufficient history.

**Alternatives considered** — A chart library adds runtime weight. Interpolating across unsupported samples suggests evidence that is absent.
