import { Badge } from "@workspace/ui/components/badge"
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@workspace/ui/components/table"
import { cn } from "@workspace/ui/lib/utils"

import { Section } from "@/components/section"
import { Signed } from "@/components/signed"
import type { Board, BoardStrategy } from "@/lib/schemas"

/** What a strategy made on average in the months of each kind of market, beside its index. */
export function States({ board, strategy }: { board: Board; strategy: BoardStrategy }) {
  const { index, state } = board.markets.find((m) => m.key === strategy.beside)!
  return (
    <Section id="states" title="시장 상황별 수익률" description={`${board.years[0]}년부터의 달을 그달이 시작될 때 ${index.name}의 상황으로 나눠 평균을 낸 월 수익률입니다.`}>
      <Table className="max-w-3xl text-sm tabular-nums">
        <TableCaption className="sr-only">시장 상황별 {strategy.title}와 {index.name}의 월평균 수익률</TableCaption>
        <TableHeader>
          <TableRow className="hover:bg-transparent [&>th]:text-xs [&>th]:font-normal [&>th]:text-muted-foreground">
            <TableHead scope="col" className="ps-0">시장 상황</TableHead>
            <TableHead scope="col" className="text-right">이 전략</TableHead>
            <TableHead scope="col" className="text-right">{index.name}</TableHead>
            <TableHead scope="col" className="pe-0 text-right leading-tight">{index.name}보다<br />높은 달</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {strategy.states.map(({ months, mean, index: other, ahead }, i) => {
            const { key, name, note } = board.states[i]!
            return (
              <TableRow key={key} className="hover:bg-transparent">
                <th scope="row" className="py-2.5 pe-2 text-left font-normal">
                  <span className={cn("flex flex-wrap items-center gap-x-2", key === state && "font-semibold")}>{name}{key === state && <Badge variant="secondary" className="h-4 px-1.5">지금</Badge>}</span>
                  <span className="block text-xs/relaxed text-pretty text-muted-foreground">{note}</span>
                </th>
                <TableCell className="text-right font-semibold"><Signed value={mean} /></TableCell>
                <TableCell className="text-right"><Signed value={other} /></TableCell>
                <TableCell className="pe-0 text-right text-muted-foreground"><span className="max-sm:block">{months}개월 중</span> {ahead}개월</TableCell>
              </TableRow>
            )
          })}
        </TableBody>
      </Table>
    </Section>
  )
}
