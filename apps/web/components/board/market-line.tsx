import Link from "next/link"

import { fitting } from "@/lib/board"
import type { Board } from "@/lib/schemas"

/** How the two markets stand, in one line of the first page, with the way to the strategies that suited such markets. */
export function MarketLine({ board }: { board: Board }) {
  return (
    <section aria-labelledby="markets" className="mb-12 flex flex-wrap items-baseline gap-x-8 gap-y-2 text-sm">
      <h2 id="markets" className="text-base font-semibold tracking-tight max-sm:w-full">지금 시장</h2>
      <dl className="flex flex-wrap gap-x-8 gap-y-1">
        {board.markets.map((m) => (
          <div key={m.key} className="flex gap-x-2">
            <dt className="text-muted-foreground">{m.name}</dt>
            <dd className="font-medium">{fitting(board, m.key).told.name} <span className="font-normal text-muted-foreground">(200일선 {m.state === "up" || m.state === "turned_up" ? "위" : "아래"})</span></dd>
          </div>
        ))}
      </dl>
      <Link href="/strategy" className="tap-area font-medium text-primary underline-offset-4 hover:underline sm:ms-auto">이런 시장에 강했던 전략</Link>
    </section>
  )
}
