"use client"

import { cn } from "@workspace/ui/lib/utils"
import { useMemo } from "react"

import { LivePrice, LiveStamp, Tick } from "@/components/live/live"
import { Stages } from "@/components/live/stages"
import { Signed } from "@/components/signed"
import { date, pct, price } from "@/lib/format"
import { closeWord, dayText, endedAt, monthDay, openWord } from "@/lib/moments"
import { closing, isMoving, opening, sessionAfter } from "@/lib/prices/session"
import { usePastPricesOf } from "@/lib/prices/use-history"
import type { FundTrading, Market } from "@/lib/schemas"
import { conditionOf, madeOf, needsPrices, ordersOf, pastOf, standing, type Pasts } from "@/lib/trade"

type Props = { trade: FundTrading; market: Market; /** The close that the night's file stands on. */ asOf: string; /** One of several beside each other. */ narrow?: boolean }
const PUBLISHED = new Date(0) // before every session: what the night's file says

/**
 * What a strategy that trades funds holds now and what it orders next. The hours of the exchanges tell it for some; for others the prices of
 * the day do, and until those are there it is what the last close made of it. Once the updates have ended nobody shall trade on it.
 */
export function Orders(props: Props) {
  const { trade, market, asOf } = props, first = sessionAfter(market, asOf), second = sessionAfter(market, first), ended = endedAt({ market, as_of: asOf })
  return (
    <Stages turns={[ended, ...(needsPrices(trade) ? [] : [first, second].flatMap((day) => [opening(market, day), closing(market, day)]))]}>
      {(at, now) => (at.getTime() < ended ? <Now {...props} at={at} now={now} /> : <p className="text-sm text-muted-foreground">{date(asOf)} 이후 갱신이 끝났습니다. 매매하지 마세요.</p>)}
    </Stages>
  )
}

function Now({ trade, market, asOf, narrow, at, now }: Props & { at: Date; now: Date | null }) {
  const found = usePastPricesOf(trade.funds.map((f) => f.ticker), now && isMoving(market, now) ? now : null)
  const pasts = useMemo<Pasts>(() => Object.fromEntries(Object.entries(found).flatMap(([key, { history }]) => (history ? [[key, pastOf(history)]] : []))), [found])
  const waiting = needsPrices(trade) && (!now || Object.values(found).some((f) => f.state === "loading")), clock = waiting ? PUBLISHED : at
  const state = standing(trade, { market, as_of: asOf }, pasts, clock), orders = ordersOf(trade, market, state, pasts, clock)
  const nameOf = (fund: string) => trade.funds.find((f) => f.ticker === fund)!.name, { held, missing, day } = state, made = madeOf(trade, held, pasts)
  return (
    <div className={cn("grid gap-x-16 gap-y-6", !narrow && "lg:grid-cols-[minmax(0,18rem)_minmax(0,1fr)]")}>
      <div className="flex flex-col gap-1">
        <span className="text-xs text-muted-foreground">현재 보유</span>
        <span className="text-xl font-bold tracking-tight">{held ? nameOf(held.fund) : "현금"}</span>
        {held && (
          <span className="flex flex-wrap gap-x-3 text-sm text-muted-foreground tabular-nums">
            {dayText(held.since)} {trade.late ? "시가" : "종가"} 매수
            {made !== null && <span>현재 수익률 <Tick value={made}><Signed value={made} className="font-semibold" /></Tick></span>}
          </span>
        )}
      </div>
      <div className="flex min-w-0 flex-col gap-3">
        {orders.length > 0 && (
          <ol aria-label="다음 주문" className="flex flex-col divide-y text-sm">
            {orders.map((order) => {
              const only = conditionOf(order, trade, (value) => price(value, market)), quoted = typeof order.only === "object"
              return (
                <li key={`${order.day}-${order.at}-${order.fund}`} className={cn("grid gap-x-6 gap-y-1 py-3 first:pt-0 last:pb-0", !narrow && "sm:grid-cols-[9rem_minmax(0,1fr)]")}>
                  <span className="text-muted-foreground tabular-nums">{order.at === "open" ? `${openWord(market, order.day, now)} 시가` : `${closeWord(market, order.day, now)} 종가`}</span>
                  <span className="flex min-w-0 flex-col gap-1">
                    <span className="font-semibold">{nameOf(order.fund)} <span className={order.side === "buy" ? "text-up" : "text-down"}>{order.side === "buy" ? "매수" : "매도"}</span></span>
                    {only && <span className="text-pretty text-muted-foreground">{only}</span>}
                    {quoted && pasts[order.fund] && <span className="text-xs text-muted-foreground">현재가 <LivePrice ticker={order.fund} market={market} close={pasts[order.fund]!.price} /></span>}
                  </span>
                </li>
              )
            })}
          </ol>
        )}
        {trade.average && <p className="text-sm/relaxed text-pretty text-muted-foreground">{averageText(trade, orders.length > 0, asOf)}</p>}
        {orders.length > 1 && trade.range && <p className="text-xs text-muted-foreground">둘 다 해당하면 더 낮게 마감한 ETF만 매수합니다.</p>}
        {missing === "close" && !orders.length && <p className="text-sm text-muted-foreground">{trade.late ? `${dayText(day)} 종가로 정한 주문은 그날 밤에 나옵니다.` : `시세를 불러오지 못해 ${monthDay(state.last)} 종가까지만 반영했습니다.`}</p>}
        {Object.keys(pasts).length > 0 && <LiveStamp of={held?.fund ?? trade.funds[0]!.ticker} market={market} />}
      </div>
    </div>
  )
}

/** For one that goes by an average: how far its index is from it, and what has to happen for the next order. */
function averageText({ average, held }: FundTrading, ordered: boolean, asOf: string): string {
  const { name, days, gap } = average!, far = `${monthDay(asOf)} ${name} 종가는 ${days}일선보다 ${pct(Math.abs(gap), 1, false)} ${gap < 0 ? "낮습니다" : "높습니다"}.`
  return ordered ? far : `${far} 종가가 ${days}일선 ${held ? "아래로 내려가면 다음 거래일 시가에 매도합니다" : "위로 올라서면 다음 거래일 시가에 매수합니다"}.`
}
