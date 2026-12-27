import Link from "next/link"

import { Section } from "@/components/section"
import { boardPath, held } from "@/lib/board"
import { pct } from "@/lib/format"
import type { Board } from "@/lib/schemas"

import { BarTable, scaleOf } from "./bar-table"
import { nameIn, switchingText } from "./words"

/** Whether going from strategy to strategy paid, beside holding all of them and beside the index, and what it holds this month. */
export function Switching({ board }: { board: Board }) {
  const markets = board.markets.map((m) => {
    const mixes = board.strategies.filter((s) => s.mix && s.market === m.key)
    const rows = [...mixes.map((s) => ({ key: s.key, name: s.name, path: boardPath(s.key), value: s.cagr, side: pct(s.mdd) })), { key: m.index.key, name: m.index.name, path: null, value: m.index.cagr, side: pct(m.index.mdd) }]
    return { ...m, moving: mixes.filter((s) => s.mix!.by !== "all"), count: mixes[0]!.mix!.of.length, rows: rows.sort((a, b) => b.value! - a.value!) }
  })
  const scale = scaleOf(markets.flatMap((m) => m.rows.map((r) => r.value))), { count, moving } = markets[0]!
  return (
    <Section
      id="switching" title="시장에 맞춰 전략을 바꾸면"
      description={`팩터 분산은 ${count}개 전략에 같은 금액을 나눠 계속 보유하고, 팩터 순환은 매월 ${moving[0]?.mix!.months.at(-1)!.held.length}개를 다시 골라 그달에만 보유합니다. ${board.years[0]}년부터의 연평균 수익률(CAGR)과 최대 낙폭(MDD)입니다.`}
    >
      <div className="grid gap-x-16 gap-y-10 lg:grid-cols-2 [&>*]:min-w-0">
        {markets.map((m) => (
          <div key={m.key} className="flex flex-col gap-4">
            <div className="flex flex-col gap-1">
              <h3 className="text-sm font-semibold">{m.name}</h3>
              <p className="text-sm/relaxed text-pretty text-muted-foreground">{switchingText(board, m.key)}</p>
            </div>
            <BarTable caption={`${m.name}에서 전략을 나눠 보유하거나 바꿔 가며 보유한 결과`} heads={["CAGR", "MDD"]} rows={m.rows} scale={scale} />
            <dl className="flex flex-col gap-3 text-sm">
              {m.moving.map((s) => {
                const [now] = held(board, s.mix!)
                return (
                  <div key={s.key} className="flex flex-col gap-0.5">
                    <dt className="text-xs text-muted-foreground">{s.name}의 {Number(now!.month.slice(5))}월 보유 전략</dt>
                    <dd className="flex flex-wrap gap-x-3">{now!.strategies.map((one) => <Link key={one.key} href={boardPath(one.key)} className="tap-area underline-offset-4 hover:underline">{nameIn(m.key, one)}</Link>)}</dd>
                  </div>
                )
              })}
            </dl>
          </div>
        ))}
      </div>
    </Section>
  )
}
