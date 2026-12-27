const EVERY = [1, 2, 3, 6, 12, 24] // months
const MOST = 8

/** The dates under the picture of a chart: the first day of some of the months, 3월, and the year where one begins. */
export function timeSteps(dates: string[]): { at: number; text: string }[] {
  const starts = dates.flatMap((day, at) => (at && dates[at - 1]!.slice(0, 7) !== day.slice(0, 7) ? [{ at, year: Number(day.slice(0, 4)), month: Number(day.slice(5, 7)) }] : []))
  const every = EVERY.find((n) => starts.length / n <= MOST) ?? EVERY.at(-1)!
  return starts.filter(({ year, month }) => (12 * year + month - 1) % every === 0).map(({ at, year, month }) => ({ at, text: month === 1 ? `${year}` : `${month}월` }))
}
