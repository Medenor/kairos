# Weekly Pace Contracts

## Provider form and persistence

Show the unchecked-by-default checkbox for weekly percentage quotas. Load stored preferences by quota identity. Persist the optional boolean inside the existing provider definition payload and accept older payloads that omit it. Use existing local, shared sync, backup/restore and export paths.

## Pure comparison

Take the active weekly reset configuration, quota’s percentage readings and caller-supplied time. Compare each position with the median of the most recent eight usable historical cycles. A usable cycle has a reading and an estimate at that position. Interpolate from reset at 0% through recorded readings, using the actual reading at a reset if present. Hold the final value through 48 elapsed hours. Require three usable cycles. Use inclusive ±10 percentage points for usual pace and compare before display rounding. Order readings of one instant by percent used, so the highest is the latest and is the value a past week keeps.

## Provider card

Collapsed and expanded quota rows show the verdict and age when defined. Both come from the latest history reading; when its usage differs from the card value, the row adds “for the N% used reading”. A difference outside the band that rounds to 10 shows one decimal, at least 10.1. Expanded cards also show current-week points, the dotted 0–100% even-pace line, and supported usual segments. In an empty cycle, explain that there is no current reading. With an unsupported latest reading, show the usable-week count at that reading and retain supported usual segments. Provide a text or table equivalent with time position, current usage where recorded, and reference values where available. Keep series distinguishable by marks and line style in both themes and at narrow widths. Show reading times in the provider’s reset time zone (the device zone without a reset time), and name that zone. Every card keeps the same action row.

## Expanded chart view data

Positions are fractions from 0 (reset) to 1 (next reset). Values are percentages used from 0 to 100. The chart receives the following data for one quota.

| Field | Shape | Meaning |
| --- | --- | --- |
| `currentPoints` | Array of `{ position, usedPct, readAt, usualPct }` | Current readings ordered by timestamp. `readAt` is the recorded timestamp. `usualPct` is the usual value at the reading, or null where history is insufficient. |
| `usualSegments` | Array of arrays of `{ position, usedPct }` | Supported runs ordered by position. Draw each run separately. Adjacent runs may share a boundary position when the median jumps. |
| `timeZone` | String or undefined | The provider’s reset time zone for reading times. Undefined means the device zone. |
| `latestComparison` | `null` or `{ usableWeeks, usualPct, differencePts, status, ageMs }` | `null` means no current reading. `status` is `above-usual`, `below-usual`, `usual-pace`, or `insufficient-history`. For insufficient history, `usualPct` and `differencePts` are null. Age is elapsed milliseconds since the reading. |

The chart derives even pace as `position * 100` and draws it between the two reset endpoints. The text or table equivalent uses the same current points and usual segments, preserving their gaps and showing the even-pace reference. Empty arrays represent series with no points. An empty current series can coexist with supported usual segments.
