import { direction, pct, rounded, type Direction } from "../format.ts"

/**
 * An answer of the bot, described once: image.tsx makes a picture of it, and `wordsOf` says the same in text, for a reader
 * who asks for text and for when no picture can be drawn or sent. The picture holds names and figures; a sentence that a
 * figure cannot do without goes into `notes`, which stand under the picture, where the phone sets them in its own size.
 */
export type Figure = { text: string; /** Red for up, blue for down; plain without it. */ way?: Direction | undefined }
/** A change in %, in its colour. */
export const change = (value: number | null | undefined, digits = 1): Figure => ({ text: pct(value, digits), way: value == null ? undefined : direction(rounded(value, digits)) })
/** What a change is compared with: grey, so that the colours belong to what the card is about. */
export const beside = (value: number | null | undefined): Pick<Fact, "text" | "quiet"> => ({ text: pct(value), quiet: true })
export type Fact = Figure & { label: string; note?: string | undefined; quiet?: boolean }
export type Item = { name: string; /** Small, under the name. */ note?: string | undefined; figure: Figure; /** Small, under the figure. */ beside?: string | undefined }
/** More shares than these are a long list, which stands in two columns by names and figures alone. */
export const LONG = 8
export type Line = { name: string; /** A token of the site's theme. */ color: string; dashed?: boolean; /** Its name is grey: the others are compared with it. */ quiet?: boolean; values: (number | null)[] }
export type Chart = {
  title?: string
  /** What a reader of the text is told instead. */
  words: string
  /** One a point. */
  dates: string[]
  lines: Line[]
  candles?: { open: number[]; high: number[]; low: number[]; close: number[] }
  /** The highest and the lowest price, as they are written beside their candles. */
  ends?: { high: string; low: string }
  /** Reports of the clubs, by the index of their day, and the prices they expected. */
  reports?: { at: number; name: string }[]
  targets?: { from: number; to: number; price: number }[]
  /** The day the share came into a strategy's portfolio, in that strategy's colour. */
  entries?: { at: number; name: string; color: string }[]
}
export type Bar = { name: string; color: string; /** From 0 to 100, and how far it may reach. */ at: number; most?: number; value: string; /** Beside the value, small. */ range?: string; note: string }
/** `line`: the colour of its line in the chart above, dashed as that is. `strong`: the one that the others are compared with. */
export type Row = { name: string; line?: Pick<Line, "color" | "dashed">; strong?: boolean; figures: Figure[] }
export type Pair = { label: string; text: string; /** Before the value, small. */ note?: string }
export type Block =
  /** One strategy of several on a card. */
  | { kind: "part"; title: string; color: string }
  /** What it is about, in a few large words. `marked`: there is something to do. */
  | { kind: "lead"; text: string; marked?: boolean }
  /** The one number that the card is about. */
  | { kind: "hero"; label?: string; figure: Figure; beside?: Figure[] }
  /** Values under their labels, side by side. */
  | { kind: "facts"; facts: Fact[] }
  /** A label and what belongs to it on one line. `wide`: words, which may take several, `strong` where they are what is to be done; else short values in two columns. */
  | { kind: "pairs"; pairs: Pair[]; wide?: boolean; strong?: boolean }
  /** Shares: a name and a figure, each with something small under it. `head` says what stands left and right; `marked`: it is still to be done. `dense`: in two columns, without what is small. */
  | { kind: "list"; head?: [string, string?]; marked?: boolean; dense?: boolean; items: Item[] }
  /** Figures under each other, with what stands over each of their columns. */
  | { kind: "table"; title?: string; heads: string[]; rows: Row[] }
  | { kind: "bars"; bars: Bar[] }
  | { kind: "chart"; chart: Chart }
  | { kind: "text"; lines: string[] }
export type Card = {
  title: string
  /** Of the strategy that the card is about. */
  color?: string
  /** Under the title, small. */
  sub?: string
  /** At the right of the title, small: for how much money, or of when the prices are. */
  stamp?: string | undefined
  blocks: Block[]
  /** Under the picture, first: what a notification shows. */
  caption: string[]
  /** Under the picture, after that. */
  notes: string[]
}

const joined = (parts: (string | undefined | false)[], by: string) => parts.filter(Boolean).join(by)

function linesOf(block: Block): string[] {
  switch (block.kind) {
    case "part": return ["", `[${block.title}]`]
    case "lead": return [block.text]
    case "text": return block.lines
    case "hero": return [joined([block.label, block.figure.text], " "), ...(block.beside ?? []).map((b) => b.text)]
    case "facts": return block.facts.map(({ label, text, note }) => `${label} ${text}${note ? ` (${note})` : ""}`)
    case "pairs": return block.pairs.map(({ label, text, note }) => joined([label, text], block.wide ? ": " : " ") + (note ? ` (${note})` : ""))
    case "list": return ["", ...(block.head ? [block.head[0]] : []), ...block.items.map(({ name, note, figure, beside: also }) => `${name}: ${joined([figure.text, also, note], ", ")}`)]
    case "table": return ["", ...(block.title ? [block.title] : []), ...block.rows.map(({ name, figures }) => `${name}: ${joined(figures.map(({ text }, i) => text && joined([block.heads[i], text], " ")), ", ")}`)]
    case "bars": return ["", ...block.bars.flatMap((b) => [`${b.name}: ${b.value}${b.range ? ` (${b.range})` : ""}`, `  ${b.note}`])]
    case "chart": return ["", block.chart.words]
  }
}

/** The same in text. */
export const wordsOf = ({ title, sub, stamp, blocks, notes }: Card) =>
  [joined([title, stamp], ", "), ...(sub ? [sub] : []), "", ...blocks.flatMap(linesOf), "", ...notes].filter((line, i, all) => line || all[i - 1]).join("\n").trim()
const MOST = 1000 // letters: Telegram takes 1,024 under a picture
/** What stands under the picture: the caption, and as many whole notes as there is room for, `folded` away in a quotation that a tap opens. */
export function captionOf({ caption, notes }: Pick<Card, "caption" | "notes">) {
  const text = caption.join("\n").slice(0, MOST), full = notes.findIndex((_, i) => `${text}\n${notes.slice(0, i + 1).join("\n")}`.length > MOST)
  const quote = notes.slice(0, full < 0 ? undefined : full).join("\n").trim()
  return quote ? { text: `${text}\n${quote}`, folded: [{ type: "expandable_blockquote", offset: text.length + 1, length: quote.length }] } : { text, folded: [] }
}
