import { Fragment } from "react"

import { Section } from "@/components/section"
import { boardPath, fitting, standing } from "@/lib/board"
import type { Board } from "@/lib/schemas"

import { BarTable, scaleOf } from "./bar-table"
import { lastingText, monthsText, nameIn } from "./words"

const FIRST = 5

/** How each market stands, and which strategies did best in the months that began like this one. */
export function MarketsNow({ board }: { board: Board }) {
  const markets = board.markets.map(({ key }) => {
    const { strategies, ...m } = fitting(board, key)
    const rows = [
      ...strategies.slice(0, FIRST).map(({ strategy, mean, ahead }) => ({ key: strategy.key, name: nameIn(key, strategy), path: boardPath(strategy.key), value: mean, side: `${ahead}개월` })),
      { key: m.index.key, name: m.index.name, path: null, value: m.index.mean, side: "" },
    ].sort((a, b) => (b.value ?? -Infinity) - (a.value ?? -Infinity))
    return { ...m, rows }
  })
  const scale = scaleOf(markets.flatMap((m) => m.rows.map((r) => r.value)))
  return (
    <Section id="now" title="지금 시장" className="mt-0">
      <div className="grid gap-x-16 gap-y-10 lg:grid-cols-2 [&>*]:min-w-0">
        {markets.map((m) => (
          <div key={m.key} className="flex flex-col gap-5">
            <div className="flex flex-col gap-1.5">
              <h3 className="text-xl font-bold tracking-tight"><span className="mb-1 block text-xs font-medium tracking-normal text-muted-foreground">{m.name}</span>{m.told.name}</h3>
              <p className="text-sm/relaxed text-pretty text-muted-foreground">{standing(m)}</p>
            </div>
            <div className="flex flex-col gap-3">
              <p className="text-xs/relaxed text-pretty text-muted-foreground">{monthsText(board.years[0]!, m.count)}</p>
              <BarTable caption={`${m.name}이 지금 같던 달에 수익률이 높았던 전략`} heads={["월평균", <Fragment key="side">{m.index.name}보다<br />높은 달</Fragment>]} rows={m.rows} scale={scale} />
            </div>
          </div>
        ))}
      </div>
      <p className="mt-6 max-w-3xl text-xs/relaxed text-pretty text-muted-foreground">{lastingText(board.lasting)}</p>
    </Section>
  )
}
