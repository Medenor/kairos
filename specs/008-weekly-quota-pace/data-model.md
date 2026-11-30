# Data Model — Weekly Quota Pace

| Entity | Fields and constraints |
| --- | --- |
| Provider quota preference | `showWeeklyTrend` is an optional boolean. Absence means false. Only weekly percentage quotas with a valid last reset date can display pace. |
| Reading | Existing provider ID, quota ID, timestamp, type and value. Use finite percentages from 0 to 100. Convert remaining percent to used by subtracting from 100. Currency readings are excluded. |
| Reset cycle | Start inclusive, end exclusive. Boundaries come from the weekly schedule and last reset date using the existing reset clock. Positions are fractions of actual elapsed cycle time. |
| Pace comparison | Latest current reading, usable-week count, usual percentage when supported, signed difference, and status of above usual, below usual, usual pace, no current reading, or insufficient history. Age derives from the reading’s timestamp and the supplied current time. |

The preference persists independently of schedule or type changes and is effective only while eligible. Chart and verdict are derived on demand. Corrections, reset edits, backup restoration and workspace switches change the inputs used to derive them.
