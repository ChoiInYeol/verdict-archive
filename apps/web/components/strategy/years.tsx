"use client"

import { memo } from "react"

import { HeatTable } from "@/components/charts/heat-table"
import { Swatch } from "@/components/charts/time-chart"
import { Section } from "@/components/section"
import { josa } from "@/lib/josa"

import type { YearRow } from "./choices"
import type { Look } from "./lines"

/** What is drawn, year by year, with the first less the second below. A year's name shows it in the chart. */
export const Years = memo(function Years({ names, rows, looks, asOf, onPick }: {
  names: string[]
  rows: YearRow[]
  looks: Record<string, Look>
  asOf: string
  onPick?: (year: string) => void
}) {
  const own = rows[0]!, other = rows[1]!, values = (r: YearRow) => [...r.years, r.whole, r.mdd], less = (a: number | null, b: number | null) => (a === null || b === null ? null : a - b)
  return (
    <Section id="yearly" title="연도별 수익률" description={`${names.at(-1)}년은 ${Number(asOf.slice(5, 7))}월 ${Number(asOf.slice(8))}일까지입니다.${onPick ? " 연도를 누르면 차트에 그 해가 나옵니다." : ""}`}>
      <HeatTable
        caption={`${own.name}의 연도별 수익률`} head="연도"
        columns={[
          ...names.map((name) => ({ key: name, name: onPick ? <button type="button" onClick={() => onPick(name)} title={`${name}년을 차트에서 보기`} className="tap-area underline decoration-border underline-offset-4 hover:decoration-foreground">{name}</button> : name })),
          { key: "whole", name: "전체", note: "CAGR", plain: true }, { key: "mdd", name: "MDD", plain: true },
        ]}
        lines={rows.map((r) => ({
          key: r.key, values: values(r), strong: r === own, phone: r === own || r === other,
          name: <span className="inline-flex items-center gap-2"><span className="max-md:hidden"><Swatch {...looks[r.key]!} /></span>{r.name}</span>,
        }))}
        gap={{ name: `${josa(own.name, "과/와")} ${other.name}의 차이`, values: [...own.years.map((v, i) => less(v, other.years[i]!)), less(own.whole, other.whole), null] }}
      />
    </Section>
  )
})
