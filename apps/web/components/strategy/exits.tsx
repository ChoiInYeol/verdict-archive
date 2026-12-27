import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@workspace/ui/components/table"

import { Signed } from "@/components/signed"
import { date, num } from "@/lib/format"
import type { ExitWay } from "@/lib/schemas"
import { rewardOf, winsOf } from "@/lib/signals"

const FIGURE = "text-right"
const fallText = (less: number) => (less ? `${num(Math.abs(less), 1)}%p ${less > 0 ? "얕음" : "깊음"}` : "같음")

/** A strategy beside itself with a stop or a profit target added: a table, and cards on a phone. */
export function Exits({ ways, weekly, asOf }: { ways: ExitWay[]; /** It decides once a week. */ weekly: boolean; asOf: string }) {
  const [rule] = ways, told = (way: ExitWay) => ({ wins: winsOf(way).rate, payoff: rewardOf(way)?.payoff ?? "–", tpi: rewardOf(way)?.tpi ?? "–" })
  return (
    <div className="flex flex-col gap-3">
      <div className="hidden rounded-xl border md:block">
        <Table className="table-fixed">
          <TableCaption className="sr-only">매도 방법마다 지금 규칙과의 차이, 승률, 손익비, TPI</TableCaption>
          <TableHeader>
            <TableRow>
              <TableHead scope="col">매도 방법</TableHead>
              <TableHead scope="col" className="w-28 text-right">연 수익률 차이<span className="block text-xs font-normal text-muted-foreground">2020~2023년</span></TableHead>
              <TableHead scope="col" className="w-28 text-right">연 수익률 차이<span className="block text-xs font-normal text-muted-foreground">2024년부터</span></TableHead>
              <TableHead scope="col" className="w-32 text-right">최대 낙폭(MDD)</TableHead>
              <TableHead scope="col" className="w-16 text-right">승률</TableHead>
              <TableHead scope="col" className="w-16 text-right">손익비</TableHead>
              <TableHead scope="col" className="w-16 text-right">TPI</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {ways.map((way) => {
              const { wins, payoff, tpi } = told(way)
              return (
                <TableRow key={way.key} className={way === rule ? "bg-muted/40" : undefined}>
                  <th scope="row" className="p-2 text-left text-sm font-medium whitespace-normal">{way.name}</th>
                  {way === rule ? <TableCell colSpan={3} className="text-right text-muted-foreground">기준</TableCell> : (
                    <>
                      <TableCell className={FIGURE}><Signed value={way.early} points /></TableCell>
                      <TableCell className={FIGURE}><Signed value={way.late} points /></TableCell>
                      <TableCell className={FIGURE}>{fallText(way.mdd)}</TableCell>
                    </>
                  )}
                  <TableCell className={FIGURE}>{wins}</TableCell>
                  <TableCell className={FIGURE}>{payoff}</TableCell>
                  <TableCell className={FIGURE}>{tpi}</TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
      </div>
      <ul className="flex flex-col divide-y rounded-xl border bg-card md:hidden" aria-label="매도 방법마다 지금 규칙과의 차이">
        {ways.map((way) => {
          const { wins, payoff, tpi } = told(way)
          return (
            <li key={way.key} className="flex flex-col gap-1 px-4 py-3 text-sm">
              <span className="font-medium">{way.name}</span>
              <span className="flex flex-col text-xs/relaxed text-muted-foreground tabular-nums">
                {way !== rule && <><span>연 수익률 2020~2023년 <Signed value={way.early} points />, 2024년부터 <Signed value={way.late} points /></span><span>최대 낙폭 {fallText(way.mdd)}</span></>}
                <span>승률 {wins}, 손익비 {payoff}, TPI {tpi}</span>
              </span>
            </li>
          )
        })}
      </ul>
      <p className="max-w-4xl text-xs/relaxed text-pretty text-muted-foreground">
        {date(asOf)}까지의 백테스트입니다. 매일 종가를 보고 다음 거래일 시가에 팝니다. 전부 판 자리는 다음 리밸런싱일에 순위대로 채우고, 절반만 판 돈은 그 종목을 다 팔 때까지 {weekly ? "현금으로" : "올웨더 ETF에"} 둡니다. {weekly && "리밸런싱하는 요일을 월요일부터 금요일까지 바꿔 가며 계산한 다섯 결과의 평균입니다. 2배가 되면 절반을 파는 방법은 1997~2017년 미국 주식에서는 최대 낙폭을 줄이지 못했습니다(어느 쪽이든 -73%)."}
      </p>
    </div>
  )
}
