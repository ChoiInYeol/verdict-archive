import type { Metadata } from "next"
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@workspace/ui/components/empty"
import { Skeleton } from "@workspace/ui/components/skeleton"
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@workspace/ui/components/table"
import Link from "next/link"
import { notFound } from "next/navigation"
import { Suspense } from "react"

import { besideOf } from "@/components/board/api"
import { Holdings } from "@/components/board/holdings"
import { States } from "@/components/board/states"
import { StrategyChart } from "@/components/board/strategy-chart"
import { Elsewhere, Ledger, Lines, NextOrders } from "@/components/board/trading"
import { fundText, madeText, nameIn, ratioText } from "@/components/board/words"
import { KpiList } from "@/components/kpi"
import { PageHeader } from "@/components/page-header"
import { Section } from "@/components/section"
import { SectionNav } from "@/components/section-nav"
import { Signed } from "@/components/signed"
import { StockName } from "@/components/stock/stock-name"
import type { YearRow } from "@/components/strategy/choices"
import { looksOf } from "@/components/strategy/lines"
import { Terms } from "@/components/strategy/terms"
import { Years } from "@/components/strategy/years"
import { boardPath, held } from "@/lib/board"
import { boardData, placeOf, shareOf } from "@/lib/data"
import { date, num, pct } from "@/lib/format"
import { dayText } from "@/lib/moments"
import type { BoardStrategy, Figures, Market } from "@/lib/schemas"

type Props = PageProps<"/strategy/[key]">
type Of<K extends "holding" | "mix" | "sold"> = NonNullable<BoardStrategy[K]>
type Ref = { market: Market; ticker: string; name: string }

// The followed ones have pages of their own, which also say what to trade.
const own = boardData.strategies.filter((s) => s.kind !== "followed")
const LINK = "tap-area text-sm font-medium text-primary underline-offset-4 hover:underline"

export const generateStaticParams = () => own.map(({ key }) => ({ key }))

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { key } = await params, strategy = own.find((s) => s.key === key)
  return strategy ? { title: strategy.title, description: strategy.idea } : {}
}

export default function StrategyPage({ params }: Props) {
  return (
    <>
      <SectionNav current="/strategy" />
      <Suspense fallback={<Skeleton className="h-96 w-full rounded-xl" />}><Strategy params={params} /></Suspense>
    </>
  )
}

/** One strategy of the board: what it made, what it holds or orders next, when it did well, and its rules. */
async function Strategy({ params }: Pick<Props, "params">) {
  const { key } = await params, strategy = own.find((s) => s.key === key)
  if (!strategy) notFound()
  const { title, idea, source, fund, rules, holding, mix, trade, sold, turnover } = strategy, since = boardData.years[0]!
  const others = besideOf(boardData, strategy), trading = (mix ? held(boardData, mix)[0]!.strategies : [strategy]).filter((s) => s.trade)
  const beside = (of: (own: Figures) => number | null) => <span className="flex flex-wrap gap-x-3 max-sm:text-[0.7rem] max-sm:tracking-tight">{others.map((o) => <span key={o.key}>{o.name} {pct(of(o.own))}</span>)}</span>
  const years = [{ key, name: title, kind: strategy.kind, own: strategy }, ...others].map(({ key, name, kind, own: { years, cagr, mdd } }): YearRow => ({ key, name, kind, years, whole: cagr, mdd }))
  return (
    <>
      <PageHeader title={title} description={idea} meta={<>{date(boardData.as_of)} 종가 기준. <a href="#rules" className="tap-area underline underline-offset-4">규칙 전체 보기</a></>} />
      <KpiList items={[
        { label: "최근 1년", value: <Signed value={strategy.returns.y1} />, detail: beside((o) => o.returns.y1) },
        { label: "2020~2023년 연평균(CAGR)", value: <Signed value={strategy.early} />, detail: beside((o) => o.early) },
        { label: "2024년부터 연평균(CAGR)", value: <Signed value={strategy.late} />, detail: beside((o) => o.late) },
        { label: "가장 크게 떨어진 폭(MDD)", value: pct(strategy.mdd), detail: beside((o) => o.mdd) },
      ]} />

      {trading.length > 0 && <NextOrders of={trading} />}
      {trade?.lines && <Lines trade={trade} />}

      <Section id="chart" title={`${since}년부터의 수익률`} description={[fundText(strategy, since), madeText(strategy)].filter(Boolean).join(" ")} action={<Link href={`/strategy/compare?of=${key}#performance`} className={LINK}>다른 전략과 비교하기</Link>}>
        <StrategyChart of={key} name={title} />
      </Section>

      {holding && <Held holding={holding} />}
      {mix && <Mix mix={mix} market={strategy.market} />}
      {trade && <Ledger trade={trade} />}
      {trade && trade.also.length > 0 && <Elsewhere strategy={strategy} since={since} />}
      <States board={boardData} strategy={strategy} />
      <Years names={boardData.years.map(String)} rows={years} looks={looksOf(years)} asOf={boardData.as_of} />
      {sold && <Trades sold={sold} turnover={turnover} since={since} parts={trade && (trade.parts?.of ?? 1)} />}

      <Section id="rules" title="규칙">
        <Terms rows={[...(rules ?? []), ...(fund && !trade ? [["비슷한 ETF", `${fund.name}${fund.code === fund.name ? "" : ` (${fund.code})`}`] as const] : []), ["출처", source]]} />
      </Section>
    </>
  )
}

function Held({ holding: { decided, next, held, came, left, waiting } }: { holding: Of<"holding"> }) {
  return (
    <>
      <Section id="holdings" title={held.length ? `보유 종목 ${held.length}개` : "보유 종목"} description={held.length ? `순위가 높은 종목부터입니다. 편입일은 종목을 정한 날이고, 다음 거래일 시가에 산 것으로 계산합니다.` : undefined}>
        {held.length
          ? <Holdings shares={held.map((s) => ({ ...s, ...placeOf(s.market, s.ticker, s.name), known: shareOf(s.ticker) !== undefined }))} />
          : <Empty className="border"><EmptyHeader><EmptyTitle>지금은 주식 없이 현금으로 있습니다</EmptyTitle><EmptyDescription>보유할 조건을 갖추면 다음 리밸런싱일에 다시 삽니다.</EmptyDescription></EmptyHeader></Empty>}
      </Section>
      <Section id="rebalancing" title="리밸런싱">
        <div className="grid gap-x-16 gap-y-8 lg:grid-cols-2 [&>*]:min-w-0">
          <Changes title={`지난번: ${date(decided)}`} rows={[[counted("편입", came), came], [counted("편출", left), left]]} />
          <Changes title={`다음: ${next.slice(0, 4)}.${dayText(next)}`} rows={[["새로 들어올 수 있는 종목", waiting]]} note={waiting.length > 0 && "보유하지 않은 종목 중 지금 순위가 높은 종목입니다. 그날까지 바뀔 수 있습니다."} />
        </div>
      </Section>
    </>
  )
}

const counted = (what: string, shares: Ref[]) => (shares.length ? `${what} ${shares.length}종목` : what)

const Changes = ({ title, rows, note }: { title: string; rows: [name: string, shares: Ref[]][]; note?: React.ReactNode }) => (
  <div className="flex flex-col gap-3">
    <h3 className="text-sm font-semibold tabular-nums">{title}</h3>
    <dl className="flex flex-col gap-3 text-sm">
      {rows.map(([name, shares]) => (
        <div key={name} className="flex flex-col gap-1">
          <dt className="text-xs text-muted-foreground">{name}</dt>
          <dd className="flex flex-wrap gap-x-4 gap-y-1">{shares.length ? shares.map((s) => <span key={s.ticker}><StockName name={placeOf(s.market, s.ticker, s.name).name} ticker={s.ticker} linked={shareOf(s.ticker) !== undefined} /></span>) : "없음"}</dd>
        </div>
      ))}
    </dl>
    {note && <p className="text-xs/relaxed text-pretty text-muted-foreground">{note}</p>}
  </div>
)

/** A strategy of strategies: what it holds this month, and what it held in the year behind it if that changes at all. */
function Mix({ mix, market }: { mix: Of<"mix">; market: BoardStrategy["market"] }) {
  const months = held(boardData, mix), [now] = months
  return (
    <>
      <Section id="holdings" title={`${Number(now!.month.slice(5))}월에 보유하는 전략`} description={`${now!.strategies.length}개 전략에 같은 금액씩 투자합니다.`}>
        <Table className="max-w-3xl text-sm tabular-nums">
          <TableCaption className="sr-only">이달 보유하는 전략과 각각의 수익률</TableCaption>
          <TableHeader>
            <TableRow className="hover:bg-transparent [&>th]:text-xs [&>th]:font-normal [&>th]:text-muted-foreground">
              <TableHead scope="col" className="ps-0">전략</TableHead><TableHead scope="col" className="text-right">1개월</TableHead><TableHead scope="col" className="text-right">1년</TableHead><TableHead scope="col" className="pe-0 text-right">{boardData.years[0]}년부터<br />연평균(CAGR)</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {now!.strategies.map((s) => (
              <TableRow key={s.key}>
                <th scope="row" className="py-2.5 pe-2 text-left font-medium"><Link href={boardPath(s.key)} className="tap-area underline-offset-4 hover:underline">{nameIn(market, s)}</Link></th>
                <TableCell className="text-right"><Signed value={s.returns.m1} /></TableCell><TableCell className="text-right"><Signed value={s.returns.y1} /></TableCell><TableCell className="pe-0 text-right"><Signed value={s.cagr} /></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Section>
      {mix.by !== "all" && (
        <Section id="months" title="최근 1년 동안 보유한 전략">
          <dl className="grid max-w-3xl grid-cols-[4.5rem_1fr] gap-x-6 gap-y-2.5 text-sm">
            {months.map(({ month, strategies }) => <div key={month} className="contents"><dt className="text-muted-foreground tabular-nums">{month.replace("-", ".")}</dt><dd className="flex flex-wrap gap-x-4">{strategies.map((s) => <span key={s.key}>{nameIn(market, s)}</span>)}</dd></div>)}
          </dl>
        </Section>
      )}
    </>
  )
}

/** `parts`: for one that trades funds, into how many parts its money goes, so that what it turns over is a number of trades. */
const Trades = ({ sold: { trades, win_pct, payoff, tpi }, turnover, since, parts }: { sold: Of<"sold">; turnover: number | null; since: number; parts: number | null }) => (
  <Section id="trades" title="매매 성적" description={`${since}년부터 ${parts ? "사고판" : "편입했다가 편출한"} ${num(trades)}번의 결과입니다.`}>
    <KpiList items={[
      { label: "승률", value: `${num(win_pct)}%`, detail: "이익을 내고 판 비율" },
      { label: "손익비", value: ratioText(payoff), detail: `평균 이익 ÷ 평균 손실. 승률이 ${num(100 / (1 + payoff))}%를 넘으면 이익` },
      { label: "TPI", value: ratioText(tpi), detail: "승률 × (1 + 손익비). 1보다 크면 이익" },
      ...(turnover === null ? [] : [parts ? { label: "한 해 매매 횟수", value: `${num((parts * turnover) / 100)}번`, detail: "사서 파는 것까지가 한 번" } : { label: "연 회전율", value: `${num(turnover)}%`, detail: `해마다 보유 종목을 ${num(turnover / 100, 1)}번 모두 바꾼 것과 같음` }]),
    ]} />
  </Section>
)
