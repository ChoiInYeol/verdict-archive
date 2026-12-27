"use client"

import { Checkbox } from "@workspace/ui/components/checkbox"
import { SegmentedControl, SegmentedControlItem } from "@workspace/ui/components/segmented-control"
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@workspace/ui/components/table"
import { cn } from "@workspace/ui/lib/utils"
import Link from "next/link"
import { useMemo, useRef, useState } from "react"

import { ShowAll } from "@/components/market/show-all"
import { SortPick } from "@/components/market/sort-pick"
import { Signed } from "@/components/signed"
import { SortHead } from "@/components/sort-head"
import { PLACES } from "@/lib/board"
import { pct } from "@/lib/format"
import { useOrder, useQueryState } from "@/lib/query"

import { KindMark } from "./mark"
import { COLUMN_KEYS, COLUMNS, FIRST, folded, placed, type Column, type Placed, type RankRow } from "./rank"

const MARKETS = [["ALL", "전체"], ["KR", PLACES.KR], ["US", PLACES.US]] as const
const ON_CARD: Column[] = ["y1", "late", "mdd"]

/** Every strategy, both indices and the funds of the same kind in one order, so that one sees where simply holding the index stands. */
export function Ranking({ rows }: { rows: RankRow[] }) {
  const [market, setMarket] = useQueryState("market", "ALL"), [funds, setFunds] = useQueryState("etf", "on")
  const { key: by, turned, pick, press } = useOrder("sort", COLUMN_KEYS, "y1")
  const [all, setAll] = useState(false), list = useRef<HTMLDivElement>(null)
  const found = useMemo(() => placed(rows, { by, turned, market, funds: funds !== "off" }), [rows, by, turned, market, funds])
  const shown = all ? found : folded(found), column = COLUMNS.find((c) => c.key === by)!
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <SegmentedControl aria-label="시장" value={market} onValueChange={(next) => next && setMarket(String(next))}>
          {MARKETS.map(([value, label]) => <SegmentedControlItem key={value} value={value}>{label}</SegmentedControlItem>)}
        </SegmentedControl>
        <label className="tap-area flex items-center gap-2 text-xs"><Checkbox checked={funds !== "off"} onCheckedChange={(on) => setFunds(on ? null : "off")} />ETF도 함께</label>
        <SortPick value={by} items={COLUMNS.map((c) => ({ value: c.key, label: c.order }))} onSort={pick} />
      </div>

      <div ref={list}>
        <Table className="text-sm tabular-nums max-md:hidden">
          <TableCaption className="sr-only">전략과 지수, ETF의 수익률 순위</TableCaption>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead scope="col" className="w-10 ps-0 text-right">순위</TableHead>
              <TableHead scope="col">이름</TableHead>
              {COLUMNS.map((c) => <SortHead key={c.key} label={c.label} detail={"detail" in c ? c.detail : undefined} desc={c.key === by ? !turned : null} onSort={() => press(c.key)} className="max-lg:px-1 max-lg:text-xs" />)}
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.map((r) => (
              <TableRow key={r.key} className={cn(r.kind === "index" && "bg-muted/60")}>
                <TableCell className="ps-0 text-right text-muted-foreground">{r.place ?? "–"}</TableCell>
                <th scope="row" className="p-2 text-left font-normal"><Name row={r} /></th>
                {COLUMNS.map((c) => <TableCell key={c.key} className={cn("text-right max-lg:px-1", c.key === by && "font-semibold")}><Figure row={r} of={c.key} /></TableCell>)}
              </TableRow>
            ))}
          </TableBody>
        </Table>

        <ol className="divide-y border-y md:hidden" aria-label="전략과 지수, ETF의 수익률 순위">
          {shown.map((r) => (
            <li key={r.key} className={cn("grid grid-cols-[1.5rem_minmax(0,1fr)_auto] items-baseline gap-x-2 gap-y-1 py-3", r.kind === "index" && "-mx-4 bg-muted/60 px-4")}>
              <span className="text-xs text-muted-foreground tabular-nums">{r.place ?? "–"}</span>
              <span className="text-sm leading-snug"><Name row={r} /></span>
              <span className="text-right font-semibold"><span className="sr-only">{column.label} </span><Figure row={r} of={by} /></span>
              <dl className="col-span-2 col-start-2 flex flex-wrap gap-x-4 text-xs text-muted-foreground">
                {COLUMNS.filter((c) => ON_CARD.includes(c.key) && c.key !== by).map((c) => <div key={c.key} className="flex gap-1.5"><dt>{c.key === "mdd" ? "MDD" : c.label}</dt><dd><Figure row={r} of={c.key} /></dd></div>)}
              </dl>
            </li>
          ))}
        </ol>
      </div>
      {found.length > folded(found).length && <ShowAll list={list} first={FIRST} label={`${found.length}개 모두 보기`} all={all} onAll={setAll} />}
    </div>
  )
}

const Name = ({ row: { title, path, kind } }: { row: Placed }) => (
  <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">{path ? <Link href={path} className="tap-area font-medium underline-offset-4 hover:underline">{title}</Link> : title}<KindMark kind={kind} /></span>
)
const Figure = ({ row, of }: { row: Placed; of: Column }) => (of === "mdd" ? pct(row.values.mdd) : <Signed value={row.values[of]} />)
