/** Stretches of time a chart can show, and what a series did over one of them. */
export const RANGES = [
  { key: "3M", label: "3개월", months: 3 }, { key: "6M", label: "6개월", months: 6 }, { key: "1Y", label: "1년", months: 12 },
  { key: "3Y", label: "3년", months: 36 }, { key: "5Y", label: "5년", months: 60 }, { key: "10Y", label: "10년", months: 120 }, { key: "ALL", label: "전체", months: Infinity },
] as const
export type RangeKey = (typeof RANGES)[number]["key"]

const DAY = 86_400_000
/** Days of a month, where about so many will do. */
export const MONTH_DAYS = 30.44
export const monthsOf = (key: RangeKey) => RANGES.find((r) => r.key === key)!.months

/** The ranges worth offering for these dates: those that hold a few points and are shorter than the whole. */
export function rangesFor(dates: string[]): RangeKey[] {
  const span = (Date.parse(dates.at(-1)!) - Date.parse(dates[0]!)) / DAY
  return RANGES.filter((r) => r.key === "ALL" || (r.months * MONTH_DAYS < span * 0.95 && dates.length - startOf(dates, r.key) >= 8)).map((r) => r.key)
}

/** The same day so many months earlier, or the last of that month, in days since 1970. */
export function monthsBefore(day: number, months: number): number {
  const date = new Date(day * DAY), [year, month] = [date.getUTCFullYear(), date.getUTCMonth() - months]
  return Date.UTC(year, month, Math.min(date.getUTCDate(), new Date(Date.UTC(year, month + 1, 0)).getUTCDate())) / DAY
}
/** Index of the close a change over so many months is measured from: that of the same day then, or the last before it, as the table of strategies has it. */
export function startIn(dates: string[], months: number): number {
  const from = monthsBefore(Date.parse(dates.at(-1)!) / DAY, months) * DAY
  return Math.max(0, dates.findIndex((d) => Date.parse(d) > from) - 1)
}
export const startOf = (dates: string[], key: RangeKey) => startIn(dates, monthsOf(key))

/** From how many years on a change is given as a yearly rate. */
export const A_YEAR = 0.95

export type Stretch = { change: number; cagr: number | null; mdd: number }

/** Change, yearly growth (from about a year up) and deepest fall between two indices, in %. Null where the series has no two values. */
export function measure(dates: string[], values: (number | null)[], from: number, to: number): Stretch | null {
  let first = -1, last = -1, peak = -Infinity, mdd = 0
  for (let i = from; i <= to; i++) {
    const value = values[i]
    if (value == null) continue
    if (first < 0) first = i
    last = i
    peak = Math.max(peak, value)
    mdd = Math.min(mdd, value / peak - 1)
  }
  if (first < 0 || last === first || !(values[first]! > 0)) return null
  const ratio = values[last]! / values[first]!, years = (Date.parse(dates[last]!) - Date.parse(dates[first]!)) / DAY / 365.25
  return { change: (ratio - 1) * 100, cagr: years >= A_YEAR ? (ratio ** (1 / years) - 1) * 100 : null, mdd: mdd * 100 }
}

/** How far each value stands below the highest one since `from`, in %; null before it and where the series has no value. The lowest one is the MDD `measure` gives. */
export function fallsFrom(values: (number | null)[], from: number): (number | null)[] {
  let peak = 0
  return values.map((value, i) => {
    if (i < from || value == null) return null
    peak = Math.max(peak, value)
    return peak > 0 ? (value / peak - 1) * 100 : null
  })
}

/** Indices of the last day of each year, quarter or month in view (whichever gives the most rows up to `most`), for a table of a chart. */
export function periodEnds(dates: string[], from: number, to: number, most = 36): number[] {
  const units = [(d: string) => d, (d: string) => d.slice(0, 7), (d: string) => `${d.slice(0, 4)}Q${Math.ceil(Number(d.slice(5, 7)) / 3)}`, (d: string) => d.slice(0, 4)]
  for (const unit of units) {
    const ends: number[] = []
    for (let i = from; i <= to; i++) if (i === to || unit(dates[i]!) !== unit(dates[i + 1]!)) ends.push(i)
    if (ends.length <= most || unit === units.at(-1)) return ends
  }
  return []
}
