# Data Model: reset-date-tracking

## Service Reset State

Represents the reset tracking data for one service.

- `serviceId`: Identifier for the service being tracked.
- `lastResetDate`: The most recent reset the user entered for that service: `YYYY-MM-DD`, or `YYYY-MM-DDTHH:mm` with the hour of the reset (amended 2026-12-17). The hour is read in the provider's reset time zone, else the device's; a day-only value uses the provider's reset time, else midnight.
- `resetCycleDays`: The service's configured reset interval in days.
- `nextResetDate`: Derived date based on `lastResetDate` and `resetCycleDays`.
- `daysRemaining`: Derived whole-day countdown shown to the user.

### Relationships

- One service has one reset state.
- Reset state is independent across services.

### Validation Rules

- `lastResetDate` must be a valid date, with an optional valid `HH:mm`, when present. `nextResetDate` and `daysRemaining` use its day part only.
- `resetCycleDays` must be defined for countdown display.
- `daysRemaining` must never be negative in the displayed state.
- If `lastResetDate` is missing, the state is considered unset rather than overdue.

### State Transitions

- Unset -> Set when a user saves a valid last reset date.
- Set -> Updated when a user changes the date.
- Set -> Unset when a user clears the date.
- Set -> Overdue when the calculated next reset date is on or before the current day.
