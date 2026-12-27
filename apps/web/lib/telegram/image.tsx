import { readFile } from "node:fs/promises"
import path from "node:path"

import { ImageResponse } from "next/og"
import type { CSSProperties, ReactNode } from "react"

import { crowd } from "../calls.ts"
import type { Direction } from "../format.ts"
import type { Bar, Block, Card, Chart, Item, Line } from "./card.ts"
import { timeSteps } from "./scale.ts"

let fonts: Promise<{ name: string; data: ArrayBuffer; weight: 400 | 700; style: "normal" }[]> | undefined
/**
 * Satori measures a text letter by letter but draws it with the font's kerning, so that a date leaves a gap behind it and
 * figures miss the edge they are set to. Without that table (GPOS) both are the same: its entry in the font's list of
 * tables, 16 bytes each from the twelfth on, gets a name that nothing looks for.
 */
function unkerned(font: Buffer): ArrayBuffer {
  const own = Uint8Array.from(font), names = Buffer.from(own.buffer)
  for (let at = 12; at < 12 + 16 * names.readUInt16BE(4); at += 16) if (names.toString("latin1", at, at + 4) === "GPOS") names.write("none", at, "latin1")
  return own.buffer
}
function loadFonts() {
  // Each file by its whole path: a path put together from parts takes the folder's 18 fonts along to the server.
  fonts ??= Promise.all([
    readFile(path.join(process.cwd(), "../../node_modules/pretendard/dist/public/static/Pretendard-Regular.otf")),
    readFile(path.join(process.cwd(), "../../node_modules/pretendard/dist/public/static/Pretendard-Bold.otf")),
  ])
    .then(([regular, bold]) => [
      { name: "Pretendard", data: unkerned(regular), weight: 400 as const, style: "normal" as const },
      { name: "Pretendard", data: unkerned(bold), weight: 700 as const, style: "normal" as const },
    ])
    .catch((error) => { fonts = undefined; throw error })
  return fonts
}

// Satori reads no CSS variables: the light theme of packages/ui/src/styles/globals.css in plain colours, on the white of its cards.
const THEME: Record<string, string> = { "--foreground": "#11171d", "--muted-foreground": "#575e66", "--up": "#cc2827", "--down": "#1d60bc", "--chart-1": "#00897a", "--chart-3": "#6a4ce2", "--chart-muted": "#a4a9af" }
const c = (token: string) => THEME[token] ?? token
const PAPER = "#ffffff", INK = c("--foreground"), QUIET = "#6b7178", FAINT = "#e6e8ea", MARKER = "#ffe291"
const colorOf = (way: Direction | undefined) => (way === "up" ? c("--up") : way === "down" ? c("--down") : INK)

/**
 * No line, box or frame parts one thing from another, only room does: least within a row, more between rows, most between
 * groups. A picture has one large thing, which is what it is about, and everything hangs on its two edges.
 * Telegram may shrink a picture until its longer side is 1,280: at this width the small print can still be read in one 1.7 times as high.
 */
const WIDTH = 1080, PAD = 76, ROOM = WIDTH - 2 * PAD
const SMALL = 28, BODY = 34, NAME = 38, LEAD = 64, HERO = 120
const ROWS = 40, GROUPS = 80, PARTS = 128, COLUMNS = 64, THIRDS = [390, 260, 278]

const flex = (style: CSSProperties = {}): CSSProperties => ({ display: "flex", ...style })
const column = (style: CSSProperties = {}): CSSProperties => flex({ flexDirection: "column", ...style })
const LINE: CSSProperties = { whiteSpace: "nowrap" }

/** About how wide a line is. */
const widthOf = (text: string, size: number) => [...text].reduce((sum, letter) => sum + (letter >= "ㄱ" ? 0.89 : /[ .,:()]/.test(letter) ? 0.32 : /[%$+~]/.test(letter) ? 0.9 : 0.65), 0.1) * size
const widest = (texts: string[], size: number) => Math.max(0, ...texts.map((text) => widthOf(text, size)))
/** Cut to a width by hand: the "…" that Satori sets stands half behind the edge. */
function cut(text: string, size: number, width: number) {
  let kept = text
  while (kept && widthOf(kept === text ? text : `${kept}가`, size) > width) kept = kept.slice(0, -1)
  return kept === text ? text : `${kept.trimEnd()}…`
}
/** Satori breaks a line inside Korean words and at the "&" of "S&P 500": every word is laid out on its own, and that name is one word. */
const words = (text: string, size: number, style: CSSProperties = {}) => (
  <div style={flex({ flexWrap: "wrap", columnGap: size * 0.25, fontSize: size, lineHeight: 1.45, ...style })}>
    {text.split(/ (?!500)/).map((word, i) => <span key={i} style={LINE}>{word}</span>)}
  </div>
)
/** A stroke of a marker behind the lower part of a line: this is to be done. */
const marked = (from: number, to: number): CSSProperties => ({ backgroundImage: `linear-gradient(to bottom, ${PAPER} ${from}%, ${MARKER} ${from}%, ${MARKER} ${to}%, ${PAPER} ${to}%)` })
const dot = (color: string) => <div style={{ width: 18, height: 18, borderRadius: 9, background: c(color) }} />
const named = (title: string, color?: string) => <div style={flex({ alignItems: "center", columnGap: 16, flexShrink: 1 })}>{color && dot(color)}{words(title, NAME, { fontWeight: 700, lineHeight: 1.3 })}</div>
const stroke = ({ color, dashed }: Pick<Line, "color" | "dashed">) => <svg width={34} height={6} viewBox="0 0 34 6"><path d="M0,3H34" stroke={c(color)} strokeWidth={5} strokeDasharray={dashed ? "8 5" : undefined} /></svg>

const lead = (text: string, todo: boolean) => (
  <div style={flex()}><span style={{ fontSize: widthOf(text, LEAD) > ROOM ? 46 : LEAD, fontWeight: 700, letterSpacing: "-0.02em", lineHeight: 1.26, color: todo ? INK : QUIET, ...(todo ? { padding: "0 10px", marginLeft: -10, ...marked(58, 92) } : {}), ...LINE }}>{text}</span></div>
)

/** Shares under each other, or by name and figure alone in two columns. */
function list({ head, marked: todo, dense, items }: Extract<Block, { kind: "list" }>) {
  const width = dense ? (ROOM - COLUMNS) / 2 : ROOM, half = dense ? Math.ceil(items.length / 2) : items.length, size = dense ? 30 : NAME
  const row = ({ name, note, figure, beside }: Item, i: number) => {
    const right = Math.max(widthOf(figure.text, size), dense ? 0 : widthOf(beside ?? "", SMALL)) + 24
    return (
      <div key={i} style={flex({ width, justifyContent: "space-between", marginTop: i ? (dense ? 18 : ROWS) : 0 })}>
        <div style={column({ alignItems: "flex-start" })}>
          <span style={{ fontSize: size, fontWeight: dense ? 400 : 700, lineHeight: 1.3, ...LINE }}>{cut(name, size, width - right)}</span>
          {!dense && note && <span style={{ fontSize: SMALL, color: QUIET, marginTop: 4, ...LINE }}>{cut(note, SMALL, width - right)}</span>}
        </div>
        <div style={column({ alignItems: "flex-end" })}>
          <span style={{ fontSize: size, fontWeight: 700, lineHeight: 1.3, color: colorOf(figure.way), ...LINE }}>{figure.text}</span>
          {!dense && beside && <span style={{ fontSize: SMALL, color: QUIET, marginTop: 4, ...LINE }}>{beside}</span>}
        </div>
      </div>
    )
  }
  return (
    <div style={column()}>
      {head && <div style={flex({ justifyContent: "space-between", alignItems: "baseline", fontSize: SMALL, color: QUIET, marginBottom: 26 })}><span style={todo ? { fontSize: BODY, fontWeight: 700, color: INK, padding: "0 8px", marginLeft: -8, ...marked(56, 94) } : {}}>{head[0]}</span><span>{head[1] ?? ""}</span></div>}
      <div style={flex({ columnGap: COLUMNS, alignItems: "flex-start" })}>
        <div style={column({ width })}>{items.slice(0, half).map(row)}</div>{dense && <div style={column({ width })}>{items.slice(half).map(row)}</div>}
      </div>
    </div>
  )
}

type Table = Extract<Block, { kind: "table" }>
/** Figures under each other. Many columns share the room evenly, a few stand at the right edge, at the same place in `all` tables of a card. */
function table({ title = "", heads, rows }: Table, all: Table[]) {
  const across = heads.length, own = heads.map((head, k) => Math.max(widthOf(head, SMALL), widest(all.flatMap((t) => t.rows.map((r) => r.figures[k]?.text ?? "")), 31)))
  const swatch = rows.some((r) => r.line) ? 50 : 0, first = swatch + widest(rows.map((r) => r.name), 31) + 20, even = (ROOM - first) / across, widths = across > 3 ? own.map(() => even) : own.map((w, k) => (k ? w + 56 : w))
  const name = ROOM - widths.reduce((sum, w) => sum + w, 0), apart = widthOf(title, SMALL) > name // else it stands in the row of the heads
  return (
    <div style={column({ rowGap: 20 })}>
      {apart && <span style={{ fontSize: SMALL, color: QUIET }}>{title}</span>}
      <div style={flex({ fontSize: SMALL, color: QUIET, marginBottom: 6 })}><span style={{ width: name, ...LINE }}>{apart ? "" : title}</span>{widths.map((width, k) => <div key={k} style={flex({ width, justifyContent: "flex-end" })}>{heads[k]}</div>)}</div>
      {rows.map((r, i) => (
        <div key={i} style={flex({ alignItems: "center", fontSize: 31, lineHeight: 1.35 })}>
          <div style={flex({ width: name, alignItems: "center", columnGap: 16 })}>{r.line && stroke(r.line)}<span style={{ fontWeight: r.strong ? 700 : 400, ...LINE }}>{cut(r.name, 31, name - swatch)}</span></div>
          {widths.map((width, k) => <div key={k} style={flex({ width, justifyContent: "flex-end", fontWeight: r.strong || r.figures[k]?.way ? 700 : 400, color: r.figures[k]?.way || r.strong ? colorOf(r.figures[k]?.way) : QUIET, ...LINE })}>{r.figures[k]?.text ?? ""}</div>)}
        </div>
      ))}
    </div>
  )
}

const bars = (list: Bar[]) => (
  <div style={column({ rowGap: 52 })}>
    {list.map(({ name, color, at, most = at, value, range, note }) => (
      <div key={name} style={column()}>
        <div style={flex({ justifyContent: "space-between", alignItems: "baseline" })}>
          <span style={{ fontSize: BODY, fontWeight: 700 }}>{name}</span>
          <div style={flex({ alignItems: "baseline", columnGap: 16 })}>{range && <span style={{ fontSize: SMALL, color: QUIET }}>{range}</span>}<span style={{ fontSize: 48, fontWeight: 700, letterSpacing: "-0.02em" }}>{value}</span></div>
        </div>
        <div style={flex({ position: "relative", height: 14, marginTop: 8, borderRadius: 7, background: FAINT })}>
          {most > at && <div style={{ position: "absolute", left: 0, width: (most / 100) * ROOM, height: 14, borderRadius: 7, background: c(color), opacity: 0.28 }} />}
          <div style={{ position: "absolute", left: 0, width: Math.max((at / 100) * ROOM, 14), height: 14, borderRadius: 7, background: c(color) }} />
        </div>
        <span style={{ fontSize: SMALL, color: QUIET, marginTop: 14 }}>{note}</span>
      </div>
    ))}
  </div>
)

const TALL = 400, TAG = 34, AXIS = 26 // px: the plot, a tag on it, its small print
const GOAL = "#d79a1e"
type Put = { left: number; wide: number; top: number; text: string }

/**
 * Candles or lines over time. No grid and no scale: every line has its name at its end, the highest and the lowest price are written
 * where they were, and what else there is to read stands under the plot. The entry into a portfolio is a flag over its day, and the
 * reports of the clubs have a lane of their own along the bottom.
 */
function chart({ title, dates, lines, candles, ends, reports = [], targets: expected = [], entries = [] }: Chart) {
  const seen = [...(candles ? [...candles.high, ...candles.low] : []), ...lines.flatMap((line) => line.values)].filter((v) => v !== null)
  let low = Math.min(...seen), high = Math.max(...seen)
  const reach = 0.6 * (high - low), targets = expected.filter((t) => t.price < high + reach && t.price > low - reach), lasting = targets.filter((t) => t.to === dates.length - 1).at(-1) // a target far away would flatten the price
  low = Math.min(low, ...targets.map((t) => t.price)); high = Math.max(high, ...targets.map((t) => t.price))
  const named = [
    ...lines.flatMap(({ name, color, dashed, quiet, values }) => { const value = values.at(-1); return value == null ? [] : [{ name, color: c(color), text: quiet ? QUIET : INK, dashed, quiet, value }] }),
    ...(lasting ? [{ name: "목표가", color: GOAL, text: "#96690a", dashed: true, quiet: true, value: lasting.price }] : []),
  ]
  const width = ROOM - widest(named.map((n) => n.name), AXIS) - (candles ? 18 : 44), step = width / dates.length, x = (i: number) => (i + 0.5) * step, floor = TALL - (reports.length ? TAG + 12 : 0), margin = ends ? TAG + 10 : 6

  /** Where everything stands with so much room over the highest price. */
  const laid = (above: number) => {
    const y = (value: number) => above + (floor - above - margin) * (1 - (value - low) / (high - low || 1)), taken: Put[] = []
    /** Whether something is drawn there: another text, a candle or a line. */
    const covered = ({ left, wide, top }: Put) => {
      const from = Math.max(0, Math.floor(left / step)), to = Math.min(dates.length, Math.ceil((left + wide) / step)), hits = (one: number, other = one) => y(one) < top + TAG && y(other) > top
      return taken.some((t) => left < t.left + t.wide && t.left < left + wide && Math.abs(t.top - top) < TAG)
        || dates.slice(from, to).some((_, k) => (candles && hits(candles.high[from + k]!, candles.low[from + k]!)) || lines.some((line) => { const value = line.values[from + k]; return value != null && hits(value) }))
    }
    /** A text at its day, moved on until nothing is under it. */
    const put = (middle: number, text: string, size: number, top: number, away: 1 | -1, room = 0): Put => {
      const wide = widthOf(text, size) + room, own = { left: Math.min(Math.max(middle - wide / 2, 0), width - wide), wide, top, text }
      for (let moved = 0; moved < 120 && covered(own) && own.top + away * 4 + TAG <= floor; moved += 4) own.top += away * 4
      taken.push(own)
      return own
    }
    const flags = entries.map(({ at, name, color }) => ({ ...put(x(at), name, 23, y(candles?.high[at] ?? high) - TAG - 20, -1, 22), color, x: x(at), to: y(candles?.high[at] ?? high) - 4 }))
    const highest = candles && candles.high.indexOf(Math.max(...candles.high)), lowest = candles && candles.low.indexOf(Math.min(...candles.low)), goal = lasting ? undefined : targets.at(-1)
    const texts = ends && candles ? [put(x(highest!), ends.high, AXIS, y(candles.high[highest!]!) - TAG - 4, -1), put(x(lowest!), ends.low, AXIS, y(candles.low[lowest!]!) + 4, 1)] : []
    const wanted = goal && put(x(goal.from) + widthOf("목표가", 23) / 2, "목표가", 23, y(goal.price) - TAG - 4, -1)
    return { y, texts, wanted, flags, least: Math.min(0, ...taken.map((t) => t.top)) }
  }
  const first = laid(margin), { y, texts, wanted, flags } = first.least < 0 ? laid(margin - first.least) : first, at = (i: number, value: number) => `${x(i).toFixed(1)},${y(value).toFixed(1)}`
  const drawn = (values: (number | null)[]) => values.reduce<string>((d, value, i) => (value === null ? d : `${d}${i && values[i - 1] !== null && d ? "L" : "M"}${at(i, value)}`), "")
  const body = Math.max(1, step * 0.64), side = (up: boolean) => {
    const days = dates.flatMap((_, i) => (candles && candles.close[i]! >= candles.open[i]! === up ? [i] : []))
    return {
      wicks: days.map((i) => `M${at(i, candles!.high[i]!)}L${at(i, candles!.low[i]!)}`).join(""),
      bodies: days.map((i) => { const [a, b] = [y(candles!.open[i]!), y(candles!.close[i]!)], h = Math.max(1.5, Math.abs(a - b)); return `M${(x(i) - body / 2).toFixed(1)},${Math.min(a, b).toFixed(1)}h${body.toFixed(1)}v${h.toFixed(1)}h${(-body).toFixed(1)}z` }).join(""),
    }
  }
  const tags = crowd(reports.map((r) => x(r.at)), 100).map(([from, to]) => {
    const group = reports.slice(from, to + 1), text = group.length > 1 ? `${group.length}건` : group[0]!.name, wide = widthOf(text, 23) + 22
    return { text, wide, left: Math.min(Math.max((x(group[0]!.at) + x(group.at(-1)!.at) - wide) / 2, 0), width - wide), top: TALL - TAG }
  })

  // The names at the ends of the lines, apart by at least a line of text.
  const said = named.map((n) => ({ ...n, top: y(n.value) - TAG / 2 })).sort((a, b) => a.top - b.top)
  for (let i = 1; i < said.length; i++) said[i]!.top = Math.max(said[i]!.top, said[i - 1]!.top + TAG)
  for (let i = said.length - 1, last = TALL - TAG; i >= 0; last = said[i]!.top - TAG, i--) said[i]!.top = Math.min(said[i]!.top, last)
  const pill = ({ left, wide, top, text }: Put, background: string, color: string, i: number) => <div key={i} style={flex({ position: "absolute", left, top, width: wide, height: TAG, alignItems: "center", justifyContent: "center", borderRadius: 8, fontSize: 23, fontWeight: 700, background, color })}>{text}</div>
  const small = ({ left, top, text }: Put, size: number, color: string) => <span key={text} style={{ position: "absolute", left, top, fontSize: size, lineHeight: `${TAG}px`, color, ...LINE }}>{text}</span>
  return (
    <div style={column()}>
      {title && <span style={{ fontSize: SMALL, color: QUIET, marginBottom: 14 }}>{title}</span>}
      <div style={flex({ position: "relative", width: ROOM, height: TALL + 48 })}>
        <svg width={width} height={TALL} viewBox={`0 0 ${width} ${TALL}`} style={{ position: "absolute", left: 0, top: 0 }}>
          {!candles && low < 0 && high > 0 && <path d={`M0,${y(0).toFixed(1)}H${width}`} stroke={FAINT} strokeWidth={3} />}
          {targets.map((t, i) => <path key={i} d={`M${x(t.from).toFixed(1)},${y(t.price).toFixed(1)}H${x(t.to).toFixed(1)}`} stroke={GOAL} strokeWidth={3} strokeDasharray="4 8" strokeLinecap="round" />)}
          {candles && [true, false].map((up) => { const { wicks, bodies } = side(up), color = c(up ? "--up" : "--down"); return <g key={String(up)}><path d={wicks} stroke={color} strokeWidth={Math.max(1, step * 0.14)} /><path d={bodies} fill={color} /></g> })}
          {[...lines].reverse().map((line) => <path key={line.name} d={drawn(line.values)} fill="none" stroke={c(line.color)} strokeWidth={candles ? 3 : 5} strokeLinejoin="round" strokeLinecap="round" strokeDasharray={line.dashed ? "2 9" : undefined} />)}
          {flags.map((flag, i) => <path key={i} d={`M${flag.x.toFixed(1)},${flag.top + TAG}V${Math.max(flag.to, flag.top + TAG).toFixed(1)}`} stroke={c(flag.color)} strokeWidth={3} />)}
        </svg>
        {said.map((n) => (
          <div key={n.name} style={flex({ position: "absolute", left: width + 18, top: n.top, height: TAG, alignItems: "center", columnGap: 10 })}>
            {!candles && <div style={{ width: 16, height: 16, borderRadius: 8, border: `4px solid ${n.color}`, background: n.dashed ? PAPER : n.color }} />}
            <span style={{ fontSize: AXIS, color: n.text, fontWeight: n.quiet ? 400 : 700, ...LINE }}>{n.name}</span>
          </div>
        ))}
        {texts.map((text) => small(text, AXIS, QUIET))}
        {wanted && small(wanted, 23, "#96690a")}
        {flags.map((flag, i) => pill(flag, c(flag.color), PAPER, i))}
        {tags.map((tag, i) => pill(tag, MARKER, INK, i))}
        {timeSteps(dates).map(({ at: i, text }) => <span key={i} style={{ position: "absolute", left: Math.min(x(i), width - 60), top: TALL + 12, fontSize: AXIS, color: QUIET }}>{text}</span>)}
      </div>
    </div>
  )
}

function drawn(block: Block, all: Block[]): ReactNode {
  switch (block.kind) {
    case "part": return named(block.title, block.color)
    case "lead": return lead(block.text, block.marked ?? false)
    case "hero": return (
      <div style={column()}>
        {block.label && <span style={{ fontSize: SMALL, color: QUIET }}>{block.label}</span>}
        <span style={{ fontSize: HERO, fontWeight: 700, letterSpacing: "-0.035em", lineHeight: 1.14, marginLeft: -4, color: colorOf(block.figure.way), ...LINE }}>{block.figure.text}</span>
        <div style={flex({ flexWrap: "wrap", columnGap: 32, marginTop: 4 })}>{(block.beside ?? []).map((b) => <span key={b.text} style={{ fontSize: b.way ? BODY : 30, fontWeight: b.way ? 700 : 400, color: b.way ? colorOf(b.way) : QUIET, ...LINE }}>{b.text}</span>)}</div>
      </div>
    )
    case "facts": return (
      <div style={flex()}>
        {block.facts.map(({ label, text, way, note, quiet }, i) => (
          <div key={label} style={column({ width: block.facts.length > 3 ? ROOM / block.facts.length : THIRDS[i]!, rowGap: 4 })}>
            <span style={{ fontSize: SMALL, color: QUIET, ...LINE }}>{label}</span>
            <span style={{ fontSize: 40, fontWeight: 700, letterSpacing: "-0.01em", color: quiet ? QUIET : colorOf(way), ...LINE }}>{text}</span>
            {note && <span style={{ fontSize: 26, color: QUIET, ...LINE }}>{note}</span>}
          </div>
        ))}
      </div>
    )
    case "pairs": {
      if (!block.wide) return (
        <div style={flex({ flexWrap: "wrap", columnGap: COLUMNS, rowGap: 22 })}>
          {block.pairs.map(({ label, text, note }) => (
            <div key={label} style={flex({ width: (ROOM - COLUMNS) / 2, justifyContent: "space-between", alignItems: "baseline" })}>
              <span style={{ fontSize: SMALL, color: QUIET, ...LINE }}>{label}</span>
              <div style={flex({ alignItems: "baseline", columnGap: 14 })}>{note && <span style={{ fontSize: 26, color: QUIET, ...LINE }}>{note}</span>}<span style={{ fontSize: 31, fontWeight: 700, ...LINE }}>{text}</span></div>
            </div>
          ))}
        </div>
      )
      const left = widest(block.pairs.map((p) => p.label), SMALL) + 28
      return (
        <div style={column({ rowGap: 14 })}>
          {block.pairs.map(({ label, text }, i) => <div key={i} style={flex()}>{label && <span style={{ width: left, flexShrink: 0, fontSize: SMALL, lineHeight: `${1.45 * BODY}px`, color: QUIET, ...LINE }}>{label}</span>}{words(text, BODY, { width: label ? ROOM - left : ROOM, fontWeight: block.strong ? 700 : 400 })}</div>)}
        </div>
      )
    }
    case "list": return list(block)
    case "table": return table(block, all.filter((b) => b.kind === "table"))
    case "bars": return bars(block.bars)
    case "chart": return chart(block.chart)
    case "text": return <div style={column({ rowGap: 8 })}>{block.lines.map((line, i) => <div key={i} style={flex()}>{words(line, BODY)}</div>)}</div>
  }
}

/** The room over a block. What answers its title stands close to it. */
const over = (block: Block, before: Block | undefined) =>
  block.kind === "part" ? PARTS : block.kind === "lead" ? 18 : block.kind === "hero" ? 52 : (block.kind === "pairs" && block.wide) || block.kind === "text" ? 40 : before?.kind === "lead" || block.kind === "facts" ? 60 : GROUPS

/** The card as one picture for a phone. Its height is what the content needs. */
export async function drawCard({ title, color, sub, stamp, blocks }: Card): Promise<Uint8Array> {
  const several = blocks[0]?.kind === "part" // each part has a title of its own, and the card's is a small line over them
  const image = new ImageResponse(
    <div style={column({ width: WIDTH, padding: PAD, background: PAPER, color: INK, fontFamily: "Pretendard", fontSize: BODY })}>
      <div style={flex({ justifyContent: "space-between", alignItems: several ? "baseline" : "center", columnGap: 40 })}>
        {several ? <span style={{ fontSize: SMALL, color: QUIET }}>{title}</span> : named(title, color)}
        {stamp && <span style={{ fontSize: SMALL, color: QUIET, flexShrink: 0, ...LINE }}>{stamp}</span>}
      </div>
      {sub && <span style={{ fontSize: SMALL, color: QUIET, marginTop: 6 }}>{sub}</span>}
      {blocks.map((block, i) => <div key={i} style={column({ width: ROOM, marginTop: several && i === 0 ? 60 : over(block, blocks[i - 1]) })}>{drawn(block, blocks)}</div>)}
    </div>,
    // Without a height the picture is as high as what is in it; the type asks for a number.
    { width: WIDTH, height: undefined as unknown as number, fonts: await loadFonts() })
  return new Uint8Array(await image.arrayBuffer())
}
