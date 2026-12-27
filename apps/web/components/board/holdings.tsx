"use client"

import { LiveDayChange, LivePrice, LiveStamps, useFreshQuotes } from "@/components/live/live"
import { IndustryLink } from "@/components/market/industry-link"
import { StockName } from "@/components/stock/stock-name"
import { date } from "@/lib/format"
import type { Market, Stage } from "@/lib/schemas"

export type HeldShare = { market: Market; ticker: string; name: string; since: string; industry: string | null; stage: Stage | null; /** Whether it has a page. */ known: boolean }

/** What a strategy holds, the strongest first, down one column and then the other. The prices are only those of now: none of them is published with the page. */
export function Holdings({ shares }: { shares: HeldShare[] }) {
  const quotes = useFreshQuotes(shares.map((s) => s.ticker)), live = Object.keys(quotes).length > 0
  return (
    <div className="flex flex-col gap-3">
      <ol className="grid gap-x-16 text-sm lg:grid-flow-col lg:grid-cols-2 lg:grid-rows-[repeat(var(--rows),auto)]" style={{ "--rows": Math.ceil(shares.length / 2) } as React.CSSProperties}>
        {shares.map((s) => (
          <li key={s.ticker} className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 border-b py-2.5">
            <span className="flex min-w-0 flex-col gap-0.5">
              <span className="truncate font-medium"><StockName name={s.name} ticker={s.ticker} linked={s.known} /></span>
              <span className="flex min-w-0 gap-x-3 text-xs text-muted-foreground">
                <span className="shrink-0 tabular-nums">{date(s.since)} 편입</span>
                {s.industry && <IndustryLink market={s.market} name={s.industry} stage={s.stage} className="truncate" />}
              </span>
            </span>
            {live && <span className="flex flex-col items-end gap-0.5 leading-tight"><LivePrice ticker={s.ticker} market={s.market} close={null} /><LiveDayChange ticker={s.ticker} className="text-xs" /></span>}
          </li>
        ))}
      </ol>
      {live && <LiveStamps shares={shares} asOf="" className="justify-end" />}
    </div>
  )
}
