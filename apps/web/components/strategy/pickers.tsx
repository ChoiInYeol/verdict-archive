"use client"

import { IconPlus } from "@tabler/icons-react"
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@workspace/ui/components/select"

import type { Choice } from "./choices"

/** A list this long scrolls, and what lies under it must not show through. */
const LIST = { alignItemWithTrigger: false, align: "start", className: "min-w-56 bg-popover" } as const
const itemsOf = (lines: Choice[]) => lines.map((l) => ({ value: l.key, label: l.name }))

/** The lines by their groups, in the order of the file. `off`: which of them cannot be taken now. */
function Groups({ lines, off }: { lines: Choice[]; off?: (key: string) => boolean }) {
  return [...new Set(lines.map((l) => l.group))].map((group) => (
    <SelectGroup key={group}>
      <SelectLabel>{group}</SelectLabel>
      {lines.filter((l) => l.group === group).map((l) => <SelectItem key={l.key} value={l.key} disabled={off?.(l.key)}>{l.name}</SelectItem>)}
    </SelectGroup>
  ))
}

/** One of them. */
export function Pick({ label, value, lines, onPick }: { label: string; value: string; lines: Choice[]; onPick: (key: string) => void }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <span aria-hidden className="text-xs text-muted-foreground">{label}</span>
      <Select value={value} onValueChange={(next) => next && onPick(String(next))} items={itemsOf(lines)}>
        <SelectTrigger aria-label={label} className="w-full min-w-0 font-medium"><SelectValue className="truncate" /></SelectTrigger>
        <SelectContent {...LIST}><Groups lines={lines} /></SelectContent>
      </Select>
    </div>
  )
}

const MORE = "전략, 지수, ETF 더 그리기"
/** What else is drawn: several, up to `most`. */
export function More({ value, lines, most, onPick }: { value: string[]; lines: Choice[]; most: number; onPick: (keys: string[]) => void }) {
  return (
    <Select multiple value={value} onValueChange={(next) => onPick([...value.filter((key) => next.includes(key)), ...next.filter((key) => !value.includes(key))])} items={itemsOf(lines)}>
      <SelectTrigger aria-label={MORE} className="text-muted-foreground"><IconPlus aria-hidden />{MORE}</SelectTrigger>
      <SelectContent {...LIST}><Groups lines={lines} off={(key) => value.length >= most && !value.includes(key)} /></SelectContent>
    </Select>
  )
}
