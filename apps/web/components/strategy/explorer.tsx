"use client"

import { Input } from "@workspace/ui/components/input"
import { SegmentedControl, SegmentedControlItem } from "@workspace/ui/components/segmented-control"
import { Skeleton } from "@workspace/ui/components/skeleton"
import { cn } from "@workspace/ui/lib/utils"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"

import { Unloaded } from "@/components/board/unloaded"
import { useLoaded } from "@/components/board/use-loaded"
import { ChartTable, ChartTools } from "@/components/charts/chart-tools"
import { Plot, RangePicker, Swatch, type TimeSeries } from "@/components/charts/time-chart"
import { useTimeline } from "@/components/charts/use-timeline"
import { Signed } from "@/components/signed"
import { download } from "@/lib/download"
import { date, direction, krw, num, pct } from "@/lib/format"
import { josa } from "@/lib/josa"
import { aheadOf, heldFor, leadByStart, payIns, payLeadByStart, rateOf, worstFalls, worthOf, yearsBetween } from "@/lib/performance"
import { useQueryState } from "@/lib/query"
import { fallsFrom, measure, type Stretch } from "@/lib/ranges"

import { drawnWith, yearRow, type Choice, type YearRow } from "./choices"
import { HeldTable, WorstFalls } from "./history"
import { looksOf, MOST, type Line, type Look } from "./lines"
import { Numbers } from "./numbers"
import { More, Pick } from "./pickers"
import { StartStrip } from "./start-strip"
import { Years } from "./years"

type Ahead = { starts: number; share: number }
export type ExplorerProps = {
  /** All that can be drawn. The page opens with the first. */
  lines: Choice[]
  /** The numbers over all days of what is drawn at first, for the page before the daily values are there, and how often the first was ahead of the second. */
  opening: { rows: (YearRow & { change: number; now: number })[]; ahead: Ahead }
  years: string[]
  span: [first: string, last: string]
}
type Daily = Choice & { values: number[] }

const PLOT = "h-80 sm:h-96"
const PAID = { color: "--chart-muted", dash: "dotted" } as const
const COLUMNS = ["수익률", "고점 대비", "CAGR", "MDD"]
const NOTE = "비용을 뺀 원화 수익률입니다. CAGR은 연평균 수익률, MDD는 최고점에서 가장 크게 떨어진 폭(최대 낙폭)입니다."
const MONTHLY_NOTE = "비용을 뺀 원화 금액입니다. 연 수익률은 돈을 넣은 날을 반영해 계산합니다."
const numbersOf = (change: number | null, fall: number | null | undefined, cagr: number | null | undefined, mdd: number | null | undefined) => [
  <Signed key="change" value={change} className="font-medium" />, pct(fall), <Signed key="cagr" value={cagr} />, pct(mdd),
]
const loadLines = () => download("strategy-lines")

/** Any two of the strategies, indices and ETFs from any day on, with others beside them. Every number on it is worked out from the same daily values. */
export function Explorer({ lines, opening: { rows, ahead }, years, span }: ExplorerProps) {
  const { value: file, failed, retry } = useLoaded(loadLines)
  // The names are the page's: the file has the long ones.
  const daily = useMemo(() => file && lines.flatMap((line): Daily[] => { const values = file.lines.find((l) => l.key === line.key)?.values; return values ? [{ ...line, values }] : [] }), [file, lines])
  if (file && daily) return <Live lines={daily} dates={file.dates} years={years} asOf={span[1]} />

  const own = rows[0]!, index = rows[1]!, looks = looksOf(rows), stretch = (row: YearRow) => ({ change: 0, cagr: row.whole, mdd: row.mdd })
  return (
    <>
      <div className={LAYOUT}>
        <div className={SIDE}>
          <dl className="grid h-12 grid-cols-2 gap-x-3 text-xs"><dt className="text-muted-foreground">전략</dt><dt className="text-muted-foreground">비교 대상</dt><dd className="font-medium">{own.name}</dd><dd className="font-medium">{index.name}</dd></dl>
          <Verdict span={span} last={span[1]} monthly={false} name={own.name} versus={index.name} ahead={ahead} own={stretch(own)} other={stretch(index)} worth={null} made={lines[0]!.made} />
        </div>
        <div className={MAIN}>
          <div className="h-7" />
          {failed ? <Unloaded what="차트" onRetry={retry} className={PLOT} /> : <Skeleton className={`w-full rounded-lg ${PLOT}`} />}
          <div className="h-[6.5rem]" />
        </div>
        <Numbers
          on={span[1]} caption={`${date(span[0])}부터 ${date(span[1])}까지의 수익률`} columns={COLUMNS}
          rows={rows.map((row) => ({ ...row, look: looks[row.key]!, cells: numbersOf(row.change, row.now, row.whole, row.mdd) }))}
        ><Note>{NOTE}</Note></Numbers>
      </div>
      <Years names={years} rows={rows} looks={looks} asOf={span[1]} />
    </>
  )
}

const Note = ({ children }: { children: React.ReactNode }) => <p className="text-xs/relaxed text-pretty text-muted-foreground">{children}</p>

// On a phone the answer comes first, then the chart it is about, then every line's numbers; beside each other on a wide screen.
const LAYOUT = "grid gap-x-8 gap-y-6 lg:grid-cols-[minmax(0,1fr)_23rem] lg:grid-rows-[auto_1fr] [&>*]:min-w-0"
const SIDE = "flex flex-col gap-5 lg:col-start-2 lg:row-start-1", MAIN = "flex scroll-mt-16 flex-col gap-4 lg:col-start-1 lg:row-span-2 lg:row-start-1"

const A_DAY = /^\d{4}-\d{2}-\d{2}$/
/** The day an address or a date field means: that one, or the next day with values. */
const dayOn = (dates: string[], day: string) => { const at = dates.findIndex((d) => d >= day); return at < 0 ? dates.length - 1 : at }

/** A look for each line on the page, kept for as long as the line is drawn. */
function useLooks(lines: Line[]): Record<string, Look> {
  const [looks, setLooks] = useState(() => looksOf(lines))
  if (lines.length === Object.keys(looks).length && lines.every(({ key }) => looks[key])) return looks
  const next = looksOf(lines, looks)
  setLooks(next)
  return next
}

function Live({ lines, dates, years: names, asOf }: { lines: Daily[]; dates: string[]; years: string[]; asOf: string }) {
  const last = dates.length - 1, first = lines[0]!, find = useCallback((key: string) => lines.find((l) => l.key === key), [lines])
  const [mode, setMode] = useQueryState("view", "once"), monthly = mode === "monthly"
  const [of, setOf] = useQueryState("of", first.key), own = find(of) ?? first, usual = own.beside.find(find) ?? lines.find((l) => l !== own)!.key
  const [vs, setVersus] = useQueryState("vs", usual), versus = (vs !== own.key && find(vs)) || find(usual)!
  const [extra, setExtra] = useQueryState("lines", "")
  const shown = useMemo(() => drawnWith(own, versus.key, extra ? extra.split(".") : null).flatMap((key) => find(key) ?? []).slice(0, MOST), [own, versus, extra, find])
  const looks = useLooks(shown), more = shown.slice(2).map((l) => l.key), setMore = (keys: string[]) => setExtra(keys.join(".") || "none")

  // The address holds the days in view: it moves the chart when a link changes it, and is written once the reader lets go.
  const timeline = useTimeline(dates), { view, at, show: go } = timeline
  const [start, setStart] = useQueryState("from", ""), [end, setEnd] = useQueryState("to", ""), written = useRef("/")
  useEffect(() => {
    if (`${start}/${end}` === written.current) return
    written.current = `${start}/${end}`
    const from = A_DAY.test(start) ? dayOn(dates, start) : 0, to = A_DAY.test(end) ? dayOn(dates, end) : last
    go(from, to > from ? to : last)
  }, [start, end, dates, last, go])
  useEffect(() => {
    const timer = setTimeout(() => {
      const [from, to] = [view.from ? dates[view.from]! : "", view.to < last ? dates[view.to]! : ""]
      if (`${from}/${to}` === written.current) return
      written.current = `${from}/${to}`
      setStart(from)
      setEnd(to)
    }, 400)
    return () => clearTimeout(timer)
  }, [view, dates, last, setStart, setEnd])

  // The first value is the day before trading began, when no money could go in.
  const from = Math.max(1, view.from)
  const paid = useMemo(() => payIns(dates, from), [dates, from]), principal = useMemo(() => worthOf(dates, from), [dates, from])
  const worth = useMemo(() => new Map(monthly ? shown.map((l) => [l.key, worthOf(dates, from, l.values)]) : []), [monthly, shown, dates, from])
  const stretches = useMemo(() => new Map(shown.map((l) => [l.key, measure(dates, l.values, view.from, view.to)])), [shown, dates, view])
  const fallen = useMemo(() => new Map(shown.map((l) => [l.key, fallsFrom(l.values, view.from)])), [shown, view.from])
  const series = useMemo<TimeSeries[]>(() => {
    const drawn = shown.map((l) => ({ key: l.key, label: l.name, ...looks[l.key]!, width: l === own ? 2 as const : 1 as const, values: monthly ? worth.get(l.key)! : l.values }))
    return monthly ? [...drawn, { key: "paid", label: "넣은 돈", ...PAID, width: 1, values: principal }] : drawn
  }, [shown, looks, own, monthly, worth, principal])
  const mark = useMemo(() => (own.made ? { day: own.made, label: "규칙을 정한 날" } : undefined), [own.made])

  const leads = useMemo(() => (monthly ? payLeadByStart : leadByStart)(dates, own.values, versus.values), [monthly, dates, own, versus])
  const ahead = useMemo(() => aheadOf(leads), [leads])
  const held = useMemo(() => [1, 2, 3, 5].flatMap((n) => heldFor(dates, own.values, versus.values, n) ?? []), [dates, own, versus])
  const falls = useMemo(() => worstFalls(own.values, 4).map((f) => ({ ...f, index: (versus.values[f.low]! / versus.values[f.peak]! - 1) * 100 })), [own, versus])
  const years = useMemo(() => shown.map((line) => yearRow(dates, names, line)), [shown, dates, names])
  const onStart = useCallback((day: number) => go(day, undefined, true), [go])
  const onYear = useCallback((year: string) => {
    const next = dates.findIndex((day) => day > `${year}-12-31`)
    go(Math.max(0, dayOn(dates, year) - 1), next < 0 ? undefined : next - 1)
  }, [dates, go])
  const chart = useRef<HTMLDivElement>(null)
  const reveal = useCallback(<A extends unknown[]>(run: (...args: A) => void) => (...args: A) => { run(...args); chart.current?.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }) }, [])
  const showYear = useMemo(() => reveal(onYear), [reveal, onYear]), showFall = useMemo(() => reveal((a: number, b: number) => go(a, b)), [reveal, go])

  const label = monthly ? "매월 적립했을 때의 평가액" : "처음에 넣은 돈이 몇 배가 됐는지"
  const drawing = { label, series, format: monthly ? "krw" as const : "times" as const, scale: monthly ? "log" as const : "growth" as const, falls: !monthly, timeline }
  const [asTable, setAsTable] = useState(false)
  const rows = shown.map((line) => {
    const row = { ...line, look: looks[line.key]! }
    if (!monthly) {
      const m = stretches.get(line.key)
      return { ...row, cells: numbersOf(at < view.from ? null : (line.values[at]! / line.values[view.from]! - 1) * 100, fallen.get(line.key)![at], m?.cagr, m?.mdd) }
    }
    const value = worth.get(line.key)![at], put = principal[at]
    return { ...row, cells: value == null || !put ? ["–", "–", "–"] : [krw(value), <Signed key="gain" value={(value / put - 1) * 100} className="font-medium" />, <Signed key="rate" value={rateOf(dates, paid.filter((p) => p.day <= at), at, value)} />] }
  })

  return (
    <>
      <div className={LAYOUT}>
        <div className={SIDE}>
          <div className="grid grid-cols-2 gap-x-3 [&>*]:min-w-0">
            <Pick label="전략" value={own.key} lines={lines} onPick={(key) => { setOf(key); if (key === vs) setVersus(null) }} />
            <Pick label="비교 대상" value={versus.key} lines={lines.filter((l) => l !== own)} onPick={setVersus} />
          </div>
          <Verdict
            span={[dates[view.from]!, dates[view.to]!]} last={dates[last]!} monthly={monthly} name={own.name} versus={versus.name} ahead={ahead} own={stretches.get(own.key)} other={stretches.get(versus.key)}
            worth={monthly ? [worth.get(own.key)![view.to]!, worth.get(versus.key)![view.to]!] : null} made={own.made}
          />
        </div>

        <div ref={chart} className={MAIN}>
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <StartDate dates={dates} from={view.from} onPick={onStart} />
              <SegmentedControl value={mode} onValueChange={(value) => setMode(value as string)} aria-label="투자 방식">
                <SegmentedControlItem value="once">거치식</SegmentedControlItem>
                <SegmentedControlItem value="monthly">적립식</SegmentedControlItem>
              </SegmentedControl>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <RangePicker timeline={timeline} />
              <ChartTools {...drawing} asTable={asTable} onTable={setAsTable} />
            </div>
          </div>
          {asTable ? <ChartTable {...drawing} className={PLOT} /> : <Plot {...drawing} mark={mark} className={PLOT} />}
          <div className="flex flex-col gap-2" style={{ width: timeline.width ?? undefined }}>
            <p className="flex flex-wrap items-baseline justify-between gap-x-4 text-xs">
              <span className="font-medium">시작일에 따른 {versus.name}{josa(versus.name, "과/와").slice(-1)}의 {monthly ? "평가액 차이" : "차이(연)"}</span>
              <span className="text-muted-foreground"><span aria-hidden className="me-1 inline-block size-2 rounded-[2px] bg-up" />{josa(own.name, "이/가")} {monthly ? "많음" : "높음"} <span aria-hidden className="ms-2 me-1 inline-block size-2 rounded-[2px] bg-down" />{monthly ? "적음" : "낮음"}</span>
            </p>
            <StartStrip dates={dates} leads={leads} from={view.from} onPick={onStart} unit={monthly ? "%" : "%p"} label="시작일 옮기기" than={versus.name} />
          </div>
        </div>

        <Numbers
          on={dates[at]!} caption={`${date(dates[view.from])}부터 ${date(dates[view.to])}까지의 ${monthly ? "평가액" : "수익률"}`} rows={rows} onDrop={(key) => setMore(more.filter((other) => other !== key))}
          columns={monthly ? ["평가액", "넣은 돈 대비", "연 수익률"] : COLUMNS}
          extra={monthly ? { name: <span className="flex items-center gap-2"><Swatch {...PAID} />넣은 돈</span>, cells: [krw(principal[at]), "", ""] } : undefined}
        >
          <More value={more} lines={lines.filter((l) => l !== own && l !== versus)} most={MOST - 2} onPick={setMore} />
          <Note>{monthly ? MONTHLY_NOTE : NOTE}</Note>
        </Numbers>
      </div>

      <Years names={names} rows={years} looks={looks} asOf={asOf} onPick={showYear} />
      <div className="mt-12 grid gap-x-8 gap-y-12 lg:grid-cols-2 [&>*]:min-w-0">
        <HeldTable held={held} name={own.name} versus={versus.name} />
        <WorstFalls dates={dates} falls={falls} name={own.name} versus={versus.name} onPick={showFall} />
      </div>
    </>
  )
}

/** The one number: how far above or below the other line, for the days in view. */
function Verdict({ span: [from, to], last, monthly, name, versus, ahead, own, other, worth, made }: {
  span: [string, string]
  last: string
  monthly: boolean
  /** The reader's line, and the one it is measured against. */
  name: string
  versus: string
  ahead: Ahead
  own: Stretch | null | undefined
  other: Stretch | null | undefined
  worth: [number, number] | null
  /** The day the rule was made: what is before it was known then. */
  made: string | null
}) {
  const yearly = own?.cagr != null && other?.cagr != null
  const lead = worth ? worth[0] - worth[1] : yearly ? own.cagr! - other.cagr! : (own?.change ?? 0) - (other?.change ?? 0)
  const years = yearsBetween(from, to), above = direction(lead) === "up", does = monthly ? "적립" : "보유"
  const held = years < 1 / 12 ? `${Math.round(years * 365.25)}일` : years < 1 ? `${Math.round(years * 12)}개월` : `${years.toFixed(1)}년`
  return (
    <div className="flex flex-col gap-1" role="status">
      <p className="text-sm text-muted-foreground">{josa(name, "은/는")} {versus}보다</p>
      <p className={cn("text-4xl font-bold tracking-tight tabular-nums", above ? "text-up" : "text-down")}>
        {worth ? `${krw(Math.abs(lead))} ${above ? "많음" : "적음"}` : `${yearly ? "연 " : ""}${pct(Math.abs(lead), 1, false)}p ${above ? "높음" : "낮음"}`}
      </p>
      <p className="text-xs/relaxed text-pretty text-muted-foreground">
        {date(from)}부터 {held} {does}한 결과입니다. 시작일을 하루씩 바꿔 {date(last)}까지 1년 넘게 {does}한 {num(ahead.starts)}번 중 <span className="font-medium text-foreground">{num(ahead.share)}%</span>는 {versus}보다 {monthly ? "평가액이 많았습니다" : "수익률이 높았습니다"}.
        {made && ` 이 전략의 규칙은 ${date(made)}에 이 기간의 결과를 보고 정했으니, 앞으로는 이보다 낮을 수 있습니다.`}
      </p>
    </div>
  )
}

/** A day typed or picked. While it is typed the field keeps what is there; days without values give the next one. */
function StartDate({ dates, from, onPick }: { dates: string[]; from: number; onPick: (day: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null), most = dates[dates.length - 6]!
  return (
    <label className="flex items-center gap-2 text-xs text-muted-foreground">
      시작일
      <Input
        type="date" min={dates[0]} max={most} value={draft ?? dates[from]} onBlur={() => setDraft(null)} className="w-34 text-foreground tabular-nums"
        onChange={(event) => { const day = event.target.value; setDraft(day); if (day >= dates[0]! && day <= most) onPick(dayOn(dates, day)) }}
      />
    </label>
  )
}
