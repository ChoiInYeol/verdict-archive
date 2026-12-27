import type { Metadata } from "next"
import Link from "next/link"

import { Swatch } from "@/components/charts/time-chart"
import { PageHeader } from "@/components/page-header"
import { Section } from "@/components/section"
import { SectionNav } from "@/components/section-nav"
import { Signed } from "@/components/signed"
import { Account } from "@/components/strategy/account"
import { choicesOf, drawnWith, wholeOf, yearRow } from "@/components/strategy/choices"
import { Explorer } from "@/components/strategy/explorer"
import { lookOf } from "@/components/strategy/lines"
import { Terms } from "@/components/strategy/terms"
import { boardData, linesData, navData, strategiesData, type FollowedStrategy } from "@/lib/data"
import { date, pct } from "@/lib/format"
import { aheadOf, leadByStart, pastOf } from "@/lib/performance"
import { holdsText } from "@/lib/sizing"
import { strategyPath } from "@/lib/strategies"

export const metadata: Metadata = {
  title: "전략 비교",
  description: "투자 전략과 지수, ETF를 골라 2020년부터의 수익률과 낙폭을 같은 차트에서 비교합니다.",
}

const { dates, lines } = linesData, { costs } = navData
const valuesOf = (key: string) => lines.find((l) => l.key === key)!.values

export default function ComparePage() {
  const choices = choicesOf(boardData, linesData, strategiesData.map((s) => ({ key: s.key, name: s.short, index: s.index }))), first = choices[0]!, versus = first.beside[0]!
  const years = boardData.years.map(String)
  const rows = drawnWith(first, versus, null).map((key) => {
    const { name, kind } = choices.find((c) => c.key === key)!, { change, now } = wholeOf(dates, valuesOf(key))
    return { ...yearRow(dates, years, { key, name, kind, values: valuesOf(key) }), change, now }
  })
  return (
    <>
      <SectionNav current="/strategy/compare" />
      <PageHeader title="전략 비교" description="전략, 지수, ETF 중 두 개를 골라 수익률을 비교합니다. 다른 것도 같은 차트에 더 그릴 수 있습니다." meta={`${date(linesData.as_of)} 종가 기준`} />

      <Section id="performance" className="mt-0" title={`${years[0]}년부터의 백테스트`}>
        <Explorer lines={choices} opening={{ rows, ahead: aheadOf(leadByStart(dates, valuesOf(first.key), valuesOf(versus))) }} years={years} span={[dates[0]!, dates.at(-1)!]} />
      </Section>

      <Section id="followed" title="매일 알리는 두 전략" description="하나는 미국에서 수익률이 가장 높은 세 종목에 집중하고, 다른 하나는 지수가 오를 때만 스무 종목쯤에 나눠 투자합니다.">
        <div className="grid gap-4 lg:grid-cols-2">{strategiesData.map((s) => <Summary key={s.key} strategy={s} />)}</div>
      </Section>

      <Account />

      <Section id="method" title="계산 방법">
        <Terms rows={[
          ["비용", `팔 때 거래세 ${pct(costs.sell_tax_pct, 1, false)}, 사고팔 때마다 수수료 등 ${pct(costs.friction_pct, 1, false)}를 뺍니다. 양도소득세는 빼지 않았습니다.`],
          ["빠진 종목", "인수되거나 파산해 지금 거래되지 않는 미국 회사는 가격을 구할 수 없어 뺐습니다. 2020년에는 미국 후보 종목의 9%, 2025년에는 3%입니다. 그래서 실제보다 높게 나왔을 수 있습니다."],
          ["배당", "지수와 ETF, 상위 3종목에는 배당을 다시 투자한 수익이 들어 있습니다. 다른 전략이 산 종목의 배당은 넣지 않아 그만큼 낮게 나오고, 처음에는 배당을 뺀 지수와 비교합니다."],
          ["지수", "나스닥 100은 QQQ, S&P 500은 SPY, 코스피 200은 KODEX 200의 원화 수익률입니다."],
          ["시총 상위 10", "매월 말 시가총액이 가장 큰 10종목을 같은 비중으로 보유한 수익률입니다."],
          ["적립식", "1,000만원으로 시작해 매월 첫 거래일에 100만원을 넣고, 2년마다 매월 넣는 돈을 100만원씩 늘립니다."],
        ]} />
      </Section>
    </>
  )
}

/** One strategy in the figures that tell the two apart, in the same order on both cards. */
function Summary({ strategy: { key, name, what, rhythm, index, items } }: { strategy: FollowedStrategy }) {
  const own = pastOf(dates, valuesOf(key)), other = pastOf(dates, valuesOf(index)), beside = lines.find((l) => l.key === index)!.name
  const rows: [name: string, own: React.ReactNode, other: React.ReactNode][] = [
    ["2020~2023년 연평균", <Signed key="v" value={own.early} />, <Signed key="v" value={other.early} />],
    ["2024년부터 연평균", <Signed key="v" value={own.late} />, <Signed key="v" value={other.late} />],
    ["가장 크게 떨어진 폭", pct(own.mdd), pct(other.mdd)],
    ["10% 넘게 떨어진 날", `${own.crashes}일`, `${other.crashes}일`],
  ]
  return (
    <section aria-label={name} className="flex min-w-0 flex-col gap-4 rounded-xl border bg-card p-4 sm:p-5">
      <div className="flex flex-col gap-1.5">
        <h3 className="flex items-center gap-2 font-semibold tracking-tight"><Swatch {...lookOf({ key })} /><Link href={strategyPath(key)} className="tap-area underline-offset-4 hover:underline">{name}</Link></h3>
        <p className="text-sm/relaxed text-pretty text-muted-foreground">{what}</p>
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        <dt className="text-muted-foreground">리밸런싱</dt><dd>{rhythm}</dd>
        <dt className="text-muted-foreground">현재 구성</dt><dd>{items.length <= 3 ? items.map((i) => i.name).join(", ") : holdsText(items)}</dd>
      </dl>
      <table className="mt-auto w-full text-sm tabular-nums">
        <caption className="sr-only">{name} 전략과 {beside}의 과거 성적</caption>
        <thead className="text-xs text-muted-foreground"><tr className="border-b [&>th]:pb-1.5 [&>th]:font-normal"><td /><th scope="col" className="text-right">이 전략</th><th scope="col" className="w-24 text-right">{beside}</th></tr></thead>
        <tbody>{rows.map(([label, mine, others]) => <tr key={label} className="border-b last:border-b-0 [&>*]:py-1.5"><th scope="row" className="text-left font-normal text-muted-foreground">{label}</th><td className="text-right font-semibold">{mine}</td><td className="text-right">{others}</td></tr>)}</tbody>
      </table>
      <p className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
        <Link href={strategyPath(key)} className="tap-area font-medium text-primary underline-offset-4 hover:underline">지금 살 종목과 규칙</Link>
        <Link href="/strategy/goal" className="tap-area font-medium text-primary underline-offset-4 hover:underline">목표 금액에 닿을 확률</Link>
      </p>
    </section>
  )
}
