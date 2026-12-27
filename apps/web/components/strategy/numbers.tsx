"use client"

import { IconX } from "@tabler/icons-react"
import { Button } from "@workspace/ui/components/button"
import { cn } from "@workspace/ui/lib/utils"

import { Swatch } from "@/components/charts/time-chart"
import { date } from "@/lib/format"

import type { Line, Look } from "./lines"

export type Row = Line & { look: Look; cells: React.ReactNode[] }

/** Before a line goes with its button, the focus moves to the next one that can be taken out, else the one before, else the picker under the table. */
function leave(button: HTMLElement) {
  const table = button.closest("table")!, all = [...table.querySelectorAll("button")], at = all.findIndex((other) => other === button)
  ;(all[at + 1] ?? all[at - 1] ?? table.parentElement!.querySelector<HTMLElement>("[role=combobox]"))?.focus()
}

/** The numbers of what is drawn, for the days in view. The reader's line and the one it is measured against stay; the others can be taken out. */
export function Numbers({ on, caption, columns, rows, onDrop, extra, children }: {
  /** The day the values are of. */
  on: string
  caption: string
  columns: React.ReactNode[]
  rows: Row[]
  onDrop?: (key: string) => void
  /** A row that is not a line of its own, such as the money paid in. */
  extra?: { name: React.ReactNode; cells: React.ReactNode[] }
  /** What stands under the table. */
  children: React.ReactNode
}) {
  const cell = "py-1.5 ps-2 text-right whitespace-nowrap", name = "py-1.5 text-left font-normal"
  return (
    <div className="flex flex-col gap-3">
      <table className="h-fit w-full text-xs tabular-nums">
        <caption className="sr-only">{caption}</caption>
        <thead className="text-muted-foreground">
          <tr className="border-b"><th scope="col" className={name}>{date(on)}</th>{columns.map((title, i) => <th key={i} scope="col" className={cn(cell, "font-normal")}>{title}</th>)}<td className="w-5" /></tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={row.key}>
              <th scope="row" className={name}><span className="flex items-center gap-2"><Swatch {...row.look} /><span className={cn("leading-tight text-pretty", i === 0 && "font-semibold")}>{row.name}</span></span></th>
              {row.cells.map((value, j) => <td key={j} className={cell}>{value}</td>)}
              <td className="text-right">{onDrop && i > 1 && <Button variant="ghost" size="icon-xs" aria-label={`${row.name} 빼기`} title="빼기" onClick={(event) => { leave(event.currentTarget); onDrop(row.key) }} className="tap-area text-muted-foreground"><IconX aria-hidden className="size-3" /></Button>}</td>
            </tr>
          ))}
          {extra && <tr className="border-t text-muted-foreground"><th scope="row" className={name}>{extra.name}</th>{extra.cells.map((value, i) => <td key={i} className={cell}>{value}</td>)}<td /></tr>}
        </tbody>
      </table>
      {children}
    </div>
  )
}
