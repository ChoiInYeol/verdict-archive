import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@workspace/ui/components/table"
import { cn } from "@workspace/ui/lib/utils"
import Link from "next/link"

import { tint } from "@/components/charts/heat-table"
import { Section } from "@/components/section"
import { bestOf, ranked, rowsOf } from "@/lib/board"
import { pct } from "@/lib/format"
import type { Board } from "@/lib/schemas"

import { leadersText, nameIn } from "./words"

/** What each strategy made year by year beside its index, with the best of every year marked: the first place seldom stays with one of them. */
export function Leaders({ board }: { board: Board }) {
  const rows = rowsOf(board).filter((r) => r.kind !== "fund" && r.kind !== "mix"), strategies = new Map(board.strategies.map((s) => [s.key, s]))
  return (
    <Section id="years" title="연도별 수익률" description={`단위는 %이고 ${board.years.at(-1)}년은 ${Number(board.as_of.slice(5, 7))}월 ${Number(board.as_of.slice(8))}일까지입니다. 테두리가 있는 칸이 그해 1위입니다.`}>
      <div className="grid gap-x-16 gap-y-10 lg:grid-cols-2 [&>*]:min-w-0">
        {board.markets.map((m) => {
          const best = bestOf(board, m.key).map((b) => b.best?.key)
          return (
            <div key={m.key} className="flex flex-col gap-4">
              <div className="flex flex-col gap-1">
                <h3 className="text-sm font-semibold">{m.name}</h3>
                <p className="text-sm/relaxed text-pretty text-muted-foreground">{leadersText(board, m.key)}</p>
              </div>
              <Table className="table-fixed tabular-nums">
                <TableCaption className="sr-only">{m.name} 전략의 연도별 수익률</TableCaption>
                <TableHeader className="[&_tr]:border-0">
                  <TableRow className="hover:bg-transparent [&>th]:h-auto [&>th]:px-1 [&>th]:pb-1.5 [&>th]:font-normal [&>th]:text-muted-foreground">
                    <TableHead scope="col" className="w-24 sm:w-40"><span className="sr-only">전략</span></TableHead>
                    {board.years.map((year) => <TableHead key={year} scope="col" className="text-right"><span className="max-sm:hidden">{year}</span><span className="sm:hidden" aria-label={`${year}년`}>{`’${String(year).slice(2)}`}</span></TableHead>)}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {ranked(rows, "cagr", m.key).map((r) => (
                    <TableRow key={r.key} className="border-0 hover:bg-transparent">
                      <th scope="row" className={cn("py-1.5 pe-2 text-left leading-snug", r.path ? "font-normal" : "font-medium text-muted-foreground")}>
                        {r.path ? <Link href={r.path} className="tap-area underline-offset-4 hover:underline">{nameIn(m.key, strategies.get(r.key)!)}</Link> : r.title}
                      </th>
                      {r.own.years.map((value, i) => (
                        <TableCell key={board.years[i]} style={value === null ? undefined : tint(value)} className={cn("px-1 text-right max-sm:px-0.5 max-sm:text-[0.7rem]", best[i] === r.key && "font-semibold outline-2 -outline-offset-2 outline-foreground")}>
                          {pct(value, 0).replace("%", "")}{best[i] === r.key && <span className="sr-only"> (1위)</span>}
                        </TableCell>
                      ))}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )
        })}
      </div>
    </Section>
  )
}
