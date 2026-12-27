const EVERY = [1, 2, 3, 6, 12, 24] // months
const MOST = 7

/** The dates under the picture of a chart: the first day of some of the months, 26.03, or of some of the years, 2026. */
export function timeSteps(dates: string[]): { at: number; text: string }[] {
  const starts = dates.flatMap((day, at) => (at && dates[at - 1]!.slice(0, 7) !== day.slice(0, 7) ? [{ at, year: Number(day.slice(0, 4)), month: Number(day.slice(5, 7)) }] : []))
  const years = new Set(dates.map((day) => day.slice(0, 4))).size, every = EVERY.find((n) => starts.length / n <= MOST) ?? 12 * Math.ceil(years / MOST)
  return starts.filter(({ year, month }) => (12 * year + month - 1) % every === 0).map(({ at, year, month }) => ({ at, text: every < 12 ? `${String(year).slice(2)}.${String(month).padStart(2, "0")}` : `${year}` }))
}
