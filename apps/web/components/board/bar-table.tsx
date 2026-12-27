import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@workspace/ui/components/table"
import { cn } from "@workspace/ui/lib/utils"
import Link from "next/link"

import { Signed } from "@/components/signed"

export type BarRow = { key: string; name: string; path: string | null; value: number | null; side: React.ReactNode }
export type BarScale = [least: number, most: number]
/** One scale for tables that stand beside each other. */
export const scaleOf = (values: (number | null)[]): BarScale => [Math.min(0, ...values.map((v) => v ?? 0)), Math.max(0, ...values.map((v) => v ?? 0))]

/**
 * Returns as bars from zero. What has no page of its own is an index: grey, and in its place among the strategies. The columns beside the
 * bars are as wide in every table, so that equal returns have equal bars.
 */
export function BarTable({ caption, heads: [value, side], rows, scale: [least, most] }: { caption: string; heads: [value: string, side: React.ReactNode]; rows: BarRow[]; scale: BarScale }) {
  const at = (v: number) => ((v - least) / (most - least || 1)) * 100
  return (
    <Table className="text-sm tabular-nums">
      <TableCaption className="sr-only">{caption}</TableCaption>
      <TableHeader className="[&_tr]:border-0">
        <TableRow className="hover:bg-transparent [&>th]:h-auto [&>th]:pb-1.5 [&>th]:align-bottom [&>th]:text-xs [&>th]:font-normal [&>th]:text-muted-foreground">
          <TableHead scope="col" colSpan={2} className="ps-0"><span className="sr-only">전략</span></TableHead>
          <TableHead scope="col" className="text-right">{value}</TableHead>
          <TableHead scope="col" className="pe-0 text-right leading-tight"><span className="inline-block min-w-17">{side}</span></TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((r) => (
          <TableRow key={r.key} className="border-0 hover:bg-transparent">
            <th scope="row" className={cn("py-1.5 pe-3 text-left leading-snug", r.path ? "font-medium" : "font-normal text-muted-foreground")}>
              <span className="block w-30 sm:w-34">{r.path ? <Link href={r.path} className="tap-area underline-offset-4 hover:underline">{r.name}</Link> : r.name}</span>
            </th>
            <TableCell className="w-full px-0 py-1.5">
              <span aria-hidden className="relative block h-2 min-w-8">
                {r.value !== null && <span className={cn("absolute inset-y-0 min-w-0.5 rounded-full", r.path ? "bg-chart-1" : "bg-chart-muted")} style={{ left: `${at(Math.min(0, r.value))}%`, right: `${100 - at(Math.max(0, r.value))}%` }} />}
              </span>
            </TableCell>
            <TableCell className={cn("py-1.5 ps-3 text-right", r.path && "font-semibold")}><Signed value={r.value} /></TableCell>
            <TableCell className="py-1.5 pe-0 text-right text-muted-foreground">{r.side}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}
