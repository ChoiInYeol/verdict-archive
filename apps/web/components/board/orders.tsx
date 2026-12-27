"use client"

import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@workspace/ui/components/table"
import { cn } from "@workspace/ui/lib/utils"
import { useMemo } from "react"

import { LivePrice, LiveStamp, Tick } from "@/components/live/live"
import { Stages } from "@/components/live/stages"
import { Signed } from "@/components/signed"
import { date, pct, price } from "@/lib/format"
import { closeWord, dayText, endedAt, eveningOf, monthDay, openWord } from "@/lib/moments"
import { closing, isMoving, opening, sessionAfter, sessionBefore } from "@/lib/prices/session"
import { usePastPricesOf } from "@/lib/prices/use-history"
import type { FundTrading, Market } from "@/lib/schemas"
import { conditionOf, madeOf, madeOfAll, needsPrices, ordersOf, pastOf, pricedBy, standing, type Order, type Pasts, type Standing } from "@/lib/trade"

type Props = { trade: FundTrading; market: Market; /** One of several beside each other. */ narrow?: boolean }
const PUBLISHED = new Date(0) // before every session: what the night's file says

/**
 * What a strategy that trades funds holds now and what it orders next. The hours of the exchanges tell it for some; for others the prices of
 * the day do, and until those are there it is what the last close made of it. Once the updates have ended nobody shall trade on it.
 */
export function Orders(props: Props) {
  const { trade, market } = props, first = sessionAfter(market, trade.as_of), second = sessionAfter(market, first), ended = endedAt({ market, as_of: trade.as_of })
  return (
    <Stages turns={[ended, ...(needsPrices(trade) ? [] : [first, second].flatMap((day) => [opening(market, day), closing(market, day)]))]}>
      {(at, now) => (at.getTime() < ended ? <Now {...props} at={at} now={now} /> : <p className="text-sm text-muted-foreground">{date(trade.as_of)} 이후 갱신이 끝났습니다. 매매하지 마세요.</p>)}
    </Stages>
  )
}

function Now({ trade, market, narrow, at, now }: Props & { at: Date; now: Date | null }) {
  const watched: Market[] = trade.opens ? [market, "US"] : [market] // an open in Seoul waits for New York's close
  const found = usePastPricesOf(pricedBy(trade), now && watched.some((where) => isMoving(where, now)) ? now : null)
  const pasts = useMemo<Pasts>(() => Object.fromEntries(Object.entries(found).flatMap(([key, { history }]) => (history ? [[key, pastOf(history)]] : []))), [found])
  const waiting = needsPrices(trade) && (!now || Object.values(found).some((f) => f.state === "loading")), clock = waiting ? PUBLISHED : at
  const state = standing(trade, market, pasts, clock), orders = ordersOf(trade, market, state, pasts, clock), { held } = state, [own] = held
  const nameOf = (fund: string) => trade.funds.find((f) => f.ticker === fund)!.name, made = madeOfAll(trade, held, pasts)
  const listed = orders.filter((order) => !order.part), sales = orders.filter((order) => order.part), notes = notesOf(trade, market, state, orders, at, now)
  return (
    <div className={cn("grid gap-x-16 gap-y-6", !narrow && "lg:grid-cols-[minmax(0,18rem)_minmax(0,1fr)]")}>
      <div className="flex flex-col gap-1">
        <span className="text-xs text-muted-foreground">현재 보유</span>
        <span className="text-xl font-bold tracking-tight">{own ? nameOf(own.fund) : "현금"}</span>
        {own && (
          <span className="flex flex-wrap gap-x-3 text-sm text-muted-foreground tabular-nums">
            {trade.parts ? `${trade.parts.of}분할 중 ${held.length}개 매수` : `${dayText(own.since)} ${trade.late === "open" || trade.opens ? "시가" : "종가"} 매수`}
            {made !== null && <span>{held.length > 1 ? "평균" : "현재"} 수익률 <Tick value={made}><Signed value={made} className="font-semibold" /></Tick></span>}
          </span>
        )}
      </div>
      <div className="flex min-w-0 flex-col gap-3">
        {listed.length > 0 && (
          <ol aria-label="다음 주문" className="flex flex-col divide-y text-sm">
            {listed.map((order) => {
              const only = conditionOf(order, trade, (value) => price(value, market)), { fund } = order, quote = typeof order.only === "object" && fund ? pasts[fund] : undefined
              return (
                <li key={`${order.day}-${order.at}-${fund}`} className={cn("grid gap-x-6 gap-y-1 py-3 first:pt-0 last:pb-0", !narrow && "sm:grid-cols-[9rem_minmax(0,1fr)]")}>
                  <span className="text-muted-foreground tabular-nums">{momentOf(order, market, now)}</span>
                  <span className="flex min-w-0 flex-col gap-1">
                    <span className="font-semibold">{fund ? nameOf(fund) : "시가에 산 ETF"} <span className={order.side === "buy" ? "text-up" : "text-down"}>{order.side === "buy" ? "매수" : "매도"}</span>{trade.parts && " 1개"}</span>
                    {only && order.only !== "bought" && <span className="text-pretty text-muted-foreground">{only}</span>}
                    {quote && <span className="text-xs text-muted-foreground">현재가 <LivePrice ticker={fund!} market={market} close={quote.price} /></span>}
                  </span>
                </li>
              )
            })}
          </ol>
        )}
        {sales.length > 0 && <Sales {...{ trade, market, sales, pasts, now }} narrow={narrow ?? false} />}
        {notes.map((note) => <p key={note} className="text-sm/relaxed text-pretty text-muted-foreground">{note}</p>)}
        {Object.keys(pasts).length > 0 && <LiveStamp of={own?.fund ?? trade.funds[0]!.ticker} market={market} />}
      </div>
    </div>
  )
}

const momentOf = ({ at, day }: Order, market: Market, now: Date | null) => (at === "open" ? `${openWord(market, day, now)} 시가` : `${closeWord(market, day, now)} 종가`)

/** The parts that are held, the first bought first: from which close each of them is sold, and by when in any case. */
function Sales({ trade, market, sales, pasts, now, narrow }: { trade: FundTrading; market: Market; sales: Order[]; pasts: Pasts; now: Date | null; narrow: boolean }) {
  const when = momentOf(sales[0]!, market, now), cell = "text-right"
  return (
    <Table className="text-sm tabular-nums max-sm:[&_:is(td,th)]:px-1 [&_tr>:first-child]:ps-0 [&_tr>:last-child]:pe-0">
      <TableCaption className="sr-only">보유한 {sales.length}개를 {when}에 파는 조건</TableCaption>
      <TableHeader>
        <TableRow className="hover:bg-transparent [&>th]:text-xs [&>th]:font-normal [&>th]:text-muted-foreground">
          <TableHead scope="col">매수일</TableHead>{!narrow && <TableHead scope="col" className={cn(cell, "max-sm:hidden")}>매수가</TableHead>}
          <TableHead scope="col" className={cell}>현재 수익률</TableHead><TableHead scope="col" className={cell}>매도할 종가</TableHead><TableHead scope="col" className={cell}>매도 기한</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {sales.map(({ part, only, fund }) => {
          const held = trade.held.find((own) => own.since === part)!, paid = pasts[fund!]?.bars.get(part!)?.close, made = madeOf(trade, held, pasts), limit = typeof only === "object" ? only : null
          return (
            <TableRow key={part}>
              <th scope="row" className="py-2 pe-2 text-left font-normal">{dayText(part!)}</th>{!narrow && <TableCell className={cn(cell, "max-sm:hidden")}>{paid === undefined ? "–" : price(paid, market)}</TableCell>}
              <TableCell className={cell}>{made === null ? "–" : <Signed value={made} />}</TableCell>
              <TableCell className={cn(cell, "font-semibold")}>{!limit ? "가격 무관" : limit.price === null ? `매수가 ${pct(limit.by)} 이상` : `${price(limit.price, market)} 이상`}</TableCell>
              <TableCell className={cell}>{dayText(held.until!)}</TableCell>
            </TableRow>
          )
        })}
      </TableBody>
    </Table>
  )
}

/** What a reader has to know beside the orders, or where there are none. */
function notesOf(trade: FundTrading, market: Market, { day, last, missing }: Standing, orders: Order[], at: Date, now: Date | null): string[] {
  const { average, held, late, lines, opens, parts, range } = trade, evening = `다음 주문은 ${dayText(eveningOf(market, day))} 저녁에 나옵니다.`, out: string[] = []
  if (average) {
    const { name, days, gap } = average
    out.push(`${monthDay(trade.as_of)} ${name} 종가는 ${days}일선보다 ${pct(Math.abs(gap), 1, false)} ${gap < 0 ? "낮습니다" : "높습니다"}.${orders.length ? "" : ` 종가가 ${days}일선 ${held.length ? "아래로 내려가면 다음 거래일 시가에 매도합니다" : "위로 올라서면 다음 거래일 시가에 매수합니다"}.`}`)
  }
  if (orders.length > 1 && range) out.push("둘 다 해당하면 더 낮게 마감한 ETF만 매수합니다.")
  if (opens && orders.length > 1) {
    const { only, day: on } = orders[0]!, known = sessionBefore("US", on)
    out.push("둘 다 해당하면 기준에서 더 크게 벗어난 ETF만 매수합니다.")
    if (now && now.getTime() < closing("US", known) && typeof only === "object" && only.price === null) out.push(`기준 가격은 미국 증시가 마감하는 ${closeWord("US", known, now)}에 정해집니다.`)
  }
  if (parts && orders.length > 0) out.push("매도 기한에는 종가가 얼마든 팝니다.")
  if (!orders.length) {
    if (missing === "close") out.push(late || parts ? evening : `시세를 불러오지 못해 ${monthDay(last)} 종가까지만 반영했습니다.`)
    else if (lines) out.push(late === "open" && at.getTime() >= opening(market, day) ? evening : `조건이 그대로라 ${late === "open" ? `${openWord(market, day, now)} 시가` : `${closeWord(market, day, now)} 종가`}에는 주문이 없습니다.`)
  }
  return out
}
