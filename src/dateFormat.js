// Numeric day, month and year in the browser's locale, the way a native date input shows them.
export const NUMERIC_DATE = { year: 'numeric', month: '2-digit', day: '2-digit' }

// Every date the dashboard prints uses the input's wording, so "Next reset" matches "Last reset".
export const dayFormatter = (timeZone) => new Intl.DateTimeFormat(undefined, { ...NUMERIC_DATE, timeZone })

export const dateTimeFormatter = (timeZone) => new Intl.DateTimeFormat(undefined, {
  ...NUMERIC_DATE, hour: 'numeric', minute: '2-digit', timeZone,
})

export const exactResetFormatter = new Intl.DateTimeFormat(undefined, {
  ...NUMERIC_DATE, hour: 'numeric', minute: '2-digit', second: '2-digit', timeZoneName: 'short',
})

// Day and month only, for chart axes where the year is the same for both ends.
export const shortDayFormatter = (timeZone) => new Intl.DateTimeFormat(undefined, { day: '2-digit', month: '2-digit', timeZone })

// A calendar day such as "2026-12-10" has no time zone: format it as the same day everywhere.
export function formatCalendarDay(isoDay) {
  const date = new Date(`${isoDay}T00:00:00Z`)
  return Number.isNaN(Number(date)) ? isoDay : dayFormatter('UTC').format(date)
}
