import type { Metadata } from "next"

import { Leaders } from "@/components/board/leaders"
import { MarketsNow } from "@/components/board/markets-now"
import { rankRows } from "@/components/board/rank"
import { Ranking } from "@/components/board/ranking"
import { Switching } from "@/components/board/switching"
import { PageHeader } from "@/components/page-header"
import { Section } from "@/components/section"
import { SectionNav } from "@/components/section-nav"
import { Terms } from "@/components/strategy/terms"
import { boardData, navData } from "@/lib/data"
import { date, pct } from "@/lib/format"
import { STRATEGIES } from "@/lib/strategies"

export const metadata: Metadata = {
  title: "전략 순위",
  description: "한국과 미국의 투자 전략을 같은 조건으로 계산해, 지금 같은 시장에서 수익률이 높았던 전략과 지수보다 나은 전략을 보여 줍니다.",
}

const { costs } = navData, { strategies, states, years, as_of } = boardData
const made = strategies.flatMap((s) => s.made ?? []).sort().at(-1)!

export default function StrategiesPage() {
  return (
    <>
      <SectionNav current="/strategy" />
      <PageHeader
        title="전략 순위" meta={<>{date(as_of)} 종가 기준. <a href="#method" className="tap-area underline underline-offset-4">계산 방법</a></>}
        description={`투자 전략 ${strategies.length}개를 매일 같은 조건으로 계산합니다. 시장에 따라 잘되는 전략이 다르니, 지금 같은 시장에서 수익률이 높았던 전략부터 봅니다.`}
      />

      <MarketsNow board={boardData} />

      <Section
        id="ranking" title="전체 순위"
        description={`전략과 지수, ETF를 같은 기간으로 비교합니다. 매일 알리는 전략과 ETF 매매 전략의 규칙은 ${date(made)}까지 이 기간의 결과를 보고 정했으니, 앞으로는 이보다 낮을 수 있습니다.`}
      >
        <Ranking rows={rankRows(boardData)} />
      </Section>

      <Leaders board={boardData} />
      <Switching board={boardData} />

      <Section id="method" title="계산 방법">
        <Terms rows={[
          ["매매", "매월 마지막 거래일의 종가로 살 종목을 정하고 다음 거래일 시가에 사고팝니다. 매일 알리는 전략과 ETF 매매 전략의 매매일은 각 전략 페이지에 있습니다."],
          ["비용", `팔 때 거래세 ${pct(costs.sell_tax_pct, 1, false)}, 사고팔 때마다 수수료 등 ${pct(costs.friction_pct, 1, false)}를 뺍니다. ETF 매매 전략은 거래세가 없어 주문할 때마다 수수료 ${pct(costs.fund_pct.KR, 3, false)}(미국 ${pct(costs.fund_pct.US, 1, false)})만 뺍니다. 모든 수익률은 원화 기준이고, 양도소득세와 배당소득세는 빼지 않았습니다.`],
          ["배당", `전략과 지수의 수익률에는 배당이 들어 있지 않고, ETF와 ${STRATEGIES.top3.short}에는 들어 있습니다. 그만큼 높게 나온 값입니다.`],
          ["빠진 종목", "인수되거나 파산해 지금 거래되지 않는 미국 회사는 가격을 구할 수 없어 뺐습니다. 그래서 미국 전략은 실제보다 높게 나왔을 수 있습니다."],
          ["시장 상황", `코스피와 S&P 500이 200일선 위인지 아래인지, 그렇게 된 지 3개월이 지났는지에 따라 ${states.length}가지로 나눕니다. ${years[0]}년부터의 달을 그달이 시작될 때의 상황으로 나눠 평균을 냈습니다.`],
        ]} />
      </Section>
    </>
  )
}
