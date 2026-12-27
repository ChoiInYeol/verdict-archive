"use client"

import { Skeleton } from "@workspace/ui/components/skeleton"
import { useCallback, useMemo, useRef } from "react"

import { TimeChart } from "@/components/charts/time-chart"
import { looksOf } from "@/components/strategy/lines"
import { useNear } from "@/lib/near"

import { Unloaded } from "./unloaded"
import { useLoaded } from "./use-loaded"

/** One strategy's daily values with those beside it, as the site's own API gives them, checked like every other file. */
async function linesOf(key: string) {
  const [response, { CONTRACT }] = await Promise.all([fetch(`/api/strategies/${encodeURIComponent(key)}`), import("@/lib/contract")])
  if (!response.ok) throw new Error(`strategies/${key}: HTTP ${response.status}`)
  return CONTRACT["strategy-lines"].parse(await response.json())
}

/** The strategy, its index and the ETF of the same idea day by day. The values are fetched once a reader gets that far. */
export function StrategyChart({ of, name }: { of: string; name: string }) {
  const box = useRef<HTMLDivElement>(null), near = useNear(box), load = useCallback(() => linesOf(of), [of])
  const { value: file, failed, retry } = useLoaded(load, near)
  const series = useMemo(() => {
    const looks = file && looksOf(file.lines)
    return file?.lines.map((l) => ({ key: l.key, label: l.name, ...looks![l.key]!, width: l.key === of ? 2 as const : 1 as const, values: l.values }))
  }, [file, of])
  return (
    <div ref={box} className="min-h-111">
      {failed ? <Unloaded what="차트" onRetry={retry} className="h-96" />
        : file && series ? <TimeChart label={`${name}에 넣은 돈이 몇 배가 됐는지`} dates={file.dates} series={series} format="times" scale="growth" stats falls />
        : <Skeleton className="h-96 w-full rounded-lg" />}
    </div>
  )
}
