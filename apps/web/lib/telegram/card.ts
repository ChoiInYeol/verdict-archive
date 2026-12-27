import { direction, pct, rounded, type Direction } from "../format.ts"

/**
 * An answer of the bot, described once: image.tsx makes a picture of it, and `wordsOf` says the same in text, for a reader
 * who asks for text and for when no picture can be drawn or sent. It holds names and figures, and no sentences.
 */
export type Figure = { text: string; /** Red for up, blue for down; plain without it. */ way?: Direction | undefined }
/** A change in %, in its colour. */
export const change = (value: number | null | undefined, digits = 1): Figure => ({ text: pct(value, digits), way: value == null ? undefined : direction(rounded(value, digits)) })
/** What a change is compared with: grey, so that the colours belong to what the card is about. */
export const beside = (value: number | null | undefined): Pick<Fact, "text" | "quiet"> => ({ text: pct(value), quiet: true })
export type Fact = Figure & { label: string; note?: string | undefined; quiet?: boolean }
export type Line = { name: string; /** A token of the site's theme. */ color: string; dashed?: boolean; /** Its name is grey: the others are compared with it. */ quiet?: boolean; values: (number | null)[] }
export type Side = "buy" | "sell"
export type Chart = {
  title?: string
  /** What a reader of the text is told instead. */
  words: string
  /** One a point. */
  dates: string[]
  lines: Line[]
  candles?: { open: number[]; high: number[]; low: number[]; close: number[] }
  /** The highest and the lowest value of the candles, or else of the first line, as they are written beside it. */
  ends?: { high: string; low: string }
  /** Reports of the clubs, by the index of their day, and the prices they expected. */
  reports?: { at: number; name: string }[]
  targets?: { from: number; to: number; price: number }[]
  /** What was bought and sold on a day, on a flag over it. */
  flags?: { at: number; name: string; color: string }[]
  /** The same where there are too many for words: a mark under the days that bought or sold. */
  marks?: { at: number; side: Side }[]
}
export type Bar = { name: string; color: string; /** From 0 to 100, and how far it may reach. */ at: number; most?: number; value: string; /** Beside the value, small. */ range?: string; note: string }
/** `line`: the colour of its line in the chart above, dashed as that is. `strong`: the one that the others are compared with. */
export type Row = { name: string; line?: Pick<Line, "color" | "dashed">; strong?: boolean; figures: Figure[] }
export type Pair = { label: string; text: string; /** Before the value, small. */ note?: string }
/** A bar to one side of nothing, as long as its `part` of the longest, from -1 to 1. `against`: the others are compared with it. `quiet`: it stands beside them. `note`: a second figure. */
export type Part = { name: string; place?: number; part: number; figure: Figure; note?: string; against?: boolean; quiet?: boolean }
/** `cells`: the first at the left edge, the others at the right one of their column. `bar`: how much of the row is shaded, from 0 to 1. `group`: a line of its own over the rows it names. */
export type Cells = { cells: Figure[]; place?: number; bar?: number } | { group: string; marked?: boolean }
export type Block =
  /** One strategy of several on a card. */
  | { kind: "part"; title: string; color: string }
  /** What it is about, in a few large words. `marked`: there is something to do. `strong`: there is not, but it is what the card says. */
  | { kind: "lead"; text: string; marked?: boolean; strong?: boolean }
  /** The one number that the card is about. */
  | { kind: "hero"; label?: string; figure: Figure; beside?: Figure[] }
  /** Values under their labels, side by side. */
  | { kind: "facts"; facts: Fact[] }
  /** A label and what belongs to it on one line. `wide`: names, which may take several, `strong` where they are what is to be done; else short values in two columns. */
  | { kind: "pairs"; pairs: Pair[]; wide?: boolean; strong?: boolean }
  /** Rows and columns as in a spreadsheet. The first head, over the names, says what they are; empty where the title has said it. */
  | { kind: "sheet"; heads: string[]; rows: Cells[] }
  /** Who added how much to a sum, or took from it, or who made how much. `heads`: over the figure and over the note. */
  | { kind: "shares"; title?: string; heads?: [string, string?]; rows: Part[] }
  /** Many names, each with a day or so, in as many columns as there is room for. `head`: over the notes. */
  | { kind: "names"; title: string; head: string; names: { text: string; note: string }[] }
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
  /** Under the picture: what a notification shows. */
  caption: string[]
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
    case "sheet": return ["", ...(block.heads[0] ? [block.heads[0]] : []), ...block.rows.map((row) => ("group" in row ? row.group : `${row.place ? `${row.place}. ` : ""}${row.cells[0]!.text}: ${joined(row.cells.slice(1).map(({ text }, i) => text && joined([block.heads[i + 1], text], " ")), ", ")}`))]
    case "shares": return ["", ...(block.title ? [block.title] : []), ...block.rows.map(({ name, place, note, figure }) => `${place ? `${place}. ` : ""}${name}: ${joined([figure.text, note && joined([block.heads?.[1], note], " ")], ", ")}`)]
    case "names": return ["", joined([block.title, block.head], ", "), ...block.names.map(({ text, note }) => `${text}: ${note}`)]
    case "table": return ["", ...(block.title ? [block.title] : []), ...block.rows.map(({ name, figures }) => `${name}: ${joined(figures.map(({ text }, i) => text && joined([block.heads[i], text], " ")), ", ")}`)]
    case "bars": return ["", ...block.bars.flatMap((b) => [`${b.name}: ${b.value}${b.range ? ` (${b.range})` : ""}`, `  ${b.note}`])]
    case "chart": return ["", block.chart.words]
  }
}

/** The same in text. */
export const wordsOf = ({ title, sub, stamp, blocks }: Card) =>
  [joined([title, stamp], ", "), ...(sub ? [sub] : []), "", ...blocks.flatMap(linesOf)].filter((line, i, all) => line || all[i - 1]).join("\n").trim()
const MOST = 1000 // letters: Telegram takes 1,024 under a picture
/** What is over that goes line by line, from the end. */
export const captionOf = ({ caption }: Pick<Card, "caption">) => caption.filter((_, i) => caption.slice(0, i + 1).join("\n").length <= MOST).join("\n")
