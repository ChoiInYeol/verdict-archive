import type { TimeSeries } from "@/components/charts/time-chart"
import type { LineKind } from "@/lib/schemas"

export type Line = { key: string; name: string; kind: LineKind }
export type DailyLine = Line & { values: number[] }
export type Look = Pick<TimeSeries, "color" | "dash">

/** Each followed strategy has a colour of its own, and the index it has to beat the plain ink. The other indices share a quiet one. Dashes tell apart what shares a colour. */
const LOOKS: Record<string, Look> = {
  top3: { color: "--chart-3" }, dual: { color: "--chart-1" }, KOSPI: { color: "--foreground" }, NASDAQ100: { color: "--foreground", dash: "dashed" },
  SP500: { color: "--muted-foreground" }, KOSPI200: { color: "--muted-foreground", dash: "long" }, US_TOP10: { color: "--muted-foreground", dash: "dotted" }, KR_TOP10: { color: "--muted-foreground", dash: "sparse" },
}
export const lookOf = ({ key }: Pick<Line, "key">) => LOOKS[key]!

// What has no look of its own takes the first that is free: an index an ink, all others one of the colours that no followed strategy has.
const INKS: Look[] = [
  { color: "--foreground" }, { color: "--foreground", dash: "dashed" }, { color: "--muted-foreground" }, { color: "--muted-foreground", dash: "long" },
  { color: "--foreground", dash: "dotted" }, { color: "--muted-foreground", dash: "dotted" }, { color: "--foreground", dash: "long" }, { color: "--muted-foreground", dash: "sparse" },
]
const COLOURS: Look[] = ([undefined, "dashed", "dotted"] as const).flatMap((dash) => ["--chart-2", "--chart-5", "--chart-4"].map((color) => ({ color, ...(dash && { dash }) })))
/** So many lines can be told apart. */
export const MOST = INKS.length

/** A look for each of the lines that are drawn together. A line keeps the one it had `before`, whatever comes or goes beside it. */
export function looksOf(lines: Pick<Line, "key" | "kind">[], before: Record<string, Look> = {}): Record<string, Look> {
  const looks = Object.fromEntries(lines.flatMap(({ key }) => (before[key] ? [[key, before[key]]] : []))) as Record<string, Look>
  const free = ({ color, dash }: Look) => !Object.values(looks).some((look) => look.color === color && look.dash === dash)
  for (const { key, kind } of lines) {
    if (looks[key]) continue
    const own = LOOKS[key], all = kind === "index" ? INKS : COLOURS
    looks[key] = own && free(own) ? own : all.find(free) ?? all[0]!
  }
  return looks
}
