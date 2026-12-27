import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@workspace/ui/components/table"
import { cn } from "@workspace/ui/lib/utils"
import Link from "next/link"

import { Section } from "@/components/section"
import { Signed } from "@/components/signed"
import { boardPath } from "@/lib/board"
import { date, pct } from "@/lib/format"
import type { Board, BoardStrategy, FundTrading } from "@/lib/schemas"

import { Orders } from "./orders"

const HEADS = "hover:bg-transparent [&>th]:text-xs [&>th]:font-normal [&>th]:text-muted-foreground"

/** What to do next: of a strategy that trades funds, or of each of those that a strategy of strategies holds. */
export function NextOrders({ board, of }: { board: Board; of: BoardStrategy[] }) {
  const asOf = (s: BoardStrategy) => board.markets.find((m) => m.key === s.beside)!.as_of
  return (
    <Section id="orders" title="다음 주문">
      {of.length === 1 ? <Orders trade={of[0]!.trade!} market={of[0]!.beside} asOf={asOf(of[0]!)} /> : (
        <div className="grid gap-x-12 gap-y-10 lg:grid-cols-3 [&>*]:min-w-0">
          {of.map((s) => (
            <div key={s.key} className="flex flex-col gap-4">
              <h3 className="text-sm font-semibold"><Link href={boardPath(s.key)} className="tap-area underline-offset-4 hover:underline">{s.title}</Link></h3>
              <Orders trade={s.trade!} market={s.beside} asOf={asOf(s)} narrow />
            </div>
          ))}
        </div>
      )}
    </Section>
  )
}

/** What it bought and sold last, the latest first: down one table and then the other where there is room for two. */
export function Ledger({ trade: { funds, trades } }: { trade: FundTrading }) {
  const names = new Map(funds.map((f) => [f.ticker, f.name])), several = funds.length > 1, half = Math.ceil(trades.length / 2)
  return (
    <Section id="ledger" title="최근 매매" description={`최근 ${trades.length}번의 매매이고, 수익률은 수수료를 뺀 값입니다.`}>
      <div className="grid gap-x-16 lg:grid-cols-2 [&>*]:min-w-0">
        {[trades.slice(0, half), trades.slice(half)].filter((rows) => rows.length).map((rows, i) => (
          <Table key={i} className={cn("text-sm tabular-nums", !i && "max-lg:[&_tbody_tr:last-child]:border-b")}>
            <TableCaption className="sr-only">최근 매매{i > 0 && ", 이어서"}</TableCaption>
            <TableHeader className={cn(i > 0 && "max-lg:sr-only")}>
              <TableRow className={HEADS}>
                <TableHead scope="col" className="ps-0">매수일</TableHead><TableHead scope="col">매도일</TableHead>{several && <TableHead scope="col">ETF</TableHead>}<TableHead scope="col" className="pe-0 text-right">수익률</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((t) => (
                <TableRow key={t.bought}>
                  <th scope="row" className="py-2 pe-2 text-left font-normal">{date(t.bought)}</th><TableCell>{date(t.sold)}</TableCell>
                  {several && <TableCell className="whitespace-normal">{names.get(t.fund)}</TableCell>}<TableCell className="pe-0 text-right font-semibold"><Signed value={t.made} /></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ))}
      </div>
    </Section>
  )
}

/** The same rule on other funds beside simply holding them, so that a reader sees whether it only worked on the one it was made for. */
export function Elsewhere({ strategy: { title, cagr, mdd, fund, trade }, since }: { strategy: BoardStrategy; since: number }) {
  const { funds, also, until } = trade!, single = funds.length === 1
  const rows = [{ name: single ? funds[0]!.name : "이 전략", cagr, mdd, held: single && fund ? fund : null }, ...also.map((own) => ({ name: own.name, cagr: own.cagr, mdd: own.mdd, held: { cagr: own.held_cagr, mdd: own.held_mdd } }))]
  return (
    <Section id="elsewhere" title="같은 규칙을 다른 ETF에 적용하면" description={`${since}년부터 ${date(until)}까지의 연평균 수익률(CAGR)과 최대 낙폭(MDD)입니다.`}>
      <Table className="max-w-3xl tabular-nums max-sm:text-xs sm:text-sm max-sm:[&_:is(td,th)]:px-1 max-sm:[&_tr>:first-child]:ps-0 max-sm:[&_tr>:last-child]:pe-0">
        <TableCaption className="sr-only">{title}의 규칙을 다른 ETF에 적용한 수익률과, 그 ETF를 계속 보유했을 때의 수익률</TableCaption>
        <TableHeader>
          <TableRow className={cn(HEADS, "border-0 [&>th]:h-auto [&>th]:pt-0 [&>th]:pb-1")}>
            <TableHead rowSpan={2} scope="col" className="ps-0 align-bottom">ETF</TableHead><TableHead colSpan={2} scope="colgroup" className="text-right">이 규칙</TableHead><TableHead colSpan={2} scope="colgroup" className="pe-0 text-right">계속 보유</TableHead>
          </TableRow>
          <TableRow className={cn(HEADS, "[&>th]:h-auto [&>th]:py-1.5")}>
            {["이 규칙", "계속 보유"].map((of, i) => [<TableHead key={`${of}-cagr`} scope="col" className="text-right">CAGR</TableHead>, <TableHead key={`${of}-mdd`} scope="col" className={cn("text-right", i && "pe-0")}>MDD</TableHead>])}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r, i) => (
            <TableRow key={r.name}>
              <th scope="row" className={cn("py-2.5 pe-2 text-left", i ? "font-normal" : "font-semibold")}>{r.name}</th>
              <TableCell className="text-right font-semibold"><Signed value={r.cagr} /></TableCell><TableCell className="text-right">{pct(r.mdd)}</TableCell>
              <TableCell className="text-right">{r.held ? <Signed value={r.held.cagr} /> : "–"}</TableCell><TableCell className="pe-0 text-right">{pct(r.held?.mdd)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Section>
  )
}
