# Feature Specification — Weekly Quota Pace

**Feature Branch** — `008-weekly-quota-pace`

**Created** — 2026-11-30

**Status** — Draft

**Input** — [GitHub issue #12](https://github.com/Medenor/kairos/issues/12)

## Clarifications

### Session 2026-11-30

- Q: If fewer than three past weeks are usable at the latest reading, should the expanded chart still show the usual line for earlier parts of the week where three or more weeks are usable? → A: Yes. Show the usual line wherever at least three past weeks are usable. Omit the verdict if the latest reading has fewer than three.

## User Scenarios & Testing

### User Story 1 - Compare usage while choosing a provider (Priority: P1)

As a dashboard user, I want to see whether a quota is being used faster or slower than usual so I can take that into account when choosing a provider.

**Why this priority** — The collapsed card supports quick comparison across providers.

**Independent Test** — Open the dashboard with an opted-in quota, a current reading of 47% used, and a historical median of 30% at that point in the cycle.

**Acceptance Scenarios**

1. Given the fixture above, when I view the collapsed card, then that quota shows “17 pts above usual” and the reading’s age.
2. Given the same reading, when I revisit later in the same cycle, then the comparison is unchanged and the displayed age has increased.
3. Given a difference of exactly 10 percentage points in either direction, when I view the card, then it shows “Usual pace”.

### User Story 2 - Opt in per quota (Priority: P2)

As a provider owner, I want to choose which weekly quotas show trends, so a short-window limit on a weekly provider can stay unticked.

**Why this priority** — One provider can have several quotas with different usage windows.

**Independent Test** — Create a weekly provider with two percentage quotas and a currency balance, then opt in one percentage quota.

**Acceptance Scenarios**

1. Given an eligible percentage quota on a weekly provider, when I open the provider form for the first time, then “Show weekly trend” is unchecked. Currency and non-weekly quotas lack this setting.
2. Given two percentage quotas with only one opted in, when I reload, sync, restore a backup, or inspect an export, then the two settings retain their respective values. The unticked quota continues to show its current value and peak history without pace information.

### User Story 3 - Inspect the weekly comparison (Priority: P3)

As a dashboard user, I want to see the recorded usage points and the reference lines so I can understand the verdict and see how much history supports it.

**Why this priority** — The even-pace reference provides context from the first cycle, and the usual line provides historical context once enough weeks qualify.

**Independent Test** — Open an opted-in quota with two usable historical weeks, then repeat with a third usable week.

**Acceptance Scenarios**

1. Given two usable historical weeks, when I expand the card, then I see the current readings, the dotted even-pace line, and an explanation that two weeks are available and three are required. There is no usual line in portions with insufficient data and no verdict at a reading with insufficient data.
2. Given three or more usable weeks at the latest reading, when I expand the card, then I see the usual line where supported, the verdict and its reading age, and a text or table alternative covering the plotted comparison.
3. Given a reading or reset date correction, when it is saved, then the current points, references and verdict reflect the corrected data wherever affected.
4. Given three usable past weeks early in the cycle and two at the latest reading, when I expand the card, then the usual line appears over the supported portion and stops where support drops below three. The card reports two usable weeks at the latest reading and omits the verdict.

### Edge Cases

- A reading exactly at reset belongs to the new cycle. A new cycle without a reading has no verdict and still shows the even-pace reference when expanded.
- If a historical week has no readings, exclude it. After its final reading, include it through exactly 48 elapsed hours, then exclude it.
- A lower recorded usage value brings its week’s curve down. Compare remaining percentages after converting them to percent used.
- Several readings of a quota can share a timestamp. A past week keeps the highest usage among them, and in the current cycle the highest one counts as the latest.
- The card value and the latest history reading can differ, after a history correction or while shared records are arriving. The quota line then names the usage the verdict was computed from.
- A difference outside the 10-point band that would round to 10 is shown with one decimal.
- A clock change can produce a shorter or longer weekly cycle. Keep both boundaries aligned to the provider’s configured reset and compare corresponding fractions of each actual cycle.
- Without a last reset date the setting can be saved for a weekly percentage quota, but the card cannot show a chart or verdict.

## Requirements

### Functional Requirements

- **FR-001** — Show the per-quota “Show weekly trend” checkbox only for consumed-percent and remaining-percent quotas on weekly providers. Default new and existing quotas to unchecked unless explicitly enabled.
- **FR-002** — Preserve the opt-in across reload, shared sync, backup and restore, and export.
- **FR-003** — Show pace information only for opted-in percentage quotas on weekly providers with a last reset date. Preserve current quota values and peak history independently of the preference.
- **FR-004** — In the expanded card, plot timestamped readings as points in percent used, and show a dotted straight even-pace line from 0% at reset to 100% at the next reset.
- **FR-005** — Estimate each historical week’s usage at the corresponding point by linearly interpolating from 0% at reset through readings as recorded. After the last reading hold that value for up to 48 elapsed hours within that week. Exclude weeks with no estimate at the comparison point.
- **FR-006** — Define usual at each point as the median of the most recent eight usable past weeks, or all available usable weeks if there are fewer than eight. Require at least three. For an even number of values, average the middle two. Draw the usual line only where at least three past weeks are usable at that point, even if the latest reading has too little history for a verdict.
- **FR-007** — Compare the latest current-cycle reading with usual at the time it was taken. Above +10 percentage points is “above usual”, below −10 points is “below usual”, and differences within the inclusive interval are “usual pace”. Show the verdict and reading age on the quota line in the collapsed card and in the expanded view.
- **FR-008** — Suppress the verdict for an empty current cycle or when fewer than three historical weeks are usable at the latest reading. Explain the absence in the expanded card and give the usable-week count when a reading provides a comparison point. Keep the even-pace line available.
- **FR-009** — Recompute comparisons after reading corrections or reset-date edits using the latest timestamped history and reset boundaries.
- **FR-010** — Provide a text or table equivalent, distinguish readings and references without relying on color, and keep the chart readable at narrow widths and in dark mode.
- **FR-011** — Support offline use without adding runtime dependencies. This feature has no effect on recommendations, their reasons, or surplus decisions.

### Key Entities

- **Quota preference** — An opt-in stored per percentage quota on a provider.
- **Reading** — A timestamped observed value for a quota with the information needed to express it as percent used.
- **Reset cycle** — The interval from a provider reset, inclusive, through the next reset, exclusive.
- **Pace comparison** — A current reading, its age, the count and median of usable historical weeks at its cycle position, and the resulting verdict, when supported.

## Success Criteria

### Measurable Outcomes

- **SC-001** — For one opted-in and one unticked percentage quota, the opt-in is preserved in all four persistence paths in FR-002, and only the opted-in quota displays pace.
- **SC-002** — With two usable weeks there is no verdict at the reading and the card reports two usable weeks. With three, the comparison and age are visible without expanding the card.
- **SC-003** — Fixtures for interpolation, decreasing values, the 48-hour cutoff, median selection, both inclusive 10-point boundaries, and resets during clock changes produce the specified results. Revisiting a reading later in the same cycle changes its age without shifting the comparison point.
- **SC-004** — In a narrow viewport and dark mode, the readings and both available references can be identified by shape or line style and read from the text or table equivalent. The feature works with the network disconnected.

## Assumptions

- [Issue #9](https://github.com/Medenor/kairos/issues/9) supplies timestamped readings. [Issue #11](https://github.com/Medenor/kairos/issues/11) is the stated dependency for clean manual input. The feature supports sparse readings and uses only recorded history.
- “Corresponding point” means the same fraction of actual time between the two reset boundaries. The historical 48-hour hold uses elapsed time.
- Scope excludes short-window, 30-day and custom cycles, balances, providers without schedules, forecasting, long-term trends, and backfill from weekly snapshots.

## Constitution Alignment

The feature improves quota visibility when choosing providers through a deterministic, explainable comparison. Data stays local by default and the existing shared-state paths carry the preference.
