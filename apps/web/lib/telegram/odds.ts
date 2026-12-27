import { lookOf } from "../../components/strategy/lines.ts"
import { chanceText, LONGEST, oddsOf, USUAL, type MonthLine, type Plan } from "../odds.ts"
import { parseAmount } from "../sizing.ts"
import { STRATEGIES, type StrategyKey } from "../strategies.ts"
import type { Bar, Card } from "./card.ts"
import { INDEX, indexName, TAG, won } from "./words.ts"

const ASKED = "/odds 3000만 월 200만 10억 10년"

type Slot = "start" | "monthly" | "goal"
const NAMED: [Slot, RegExp][] = [["monthly", /^(매월|매달|월)$/], ["goal", /^목표(금액|액)?[은는]?$/], ["start", /^(처음|시작|지금|현재)$/]]
const FILLER = /^(금액[은는]?|안에|이내|동안|뒤|후|저축|적립|투자|확률)$/
const LEAST_GOAL = 100_000, TEN_MILLION = 10_000_000

/**
 * "3000만 월 200만 10억 10년": what one has, puts in each month, wants, and by when. An amount is known by the word beside it, or by
 * its place among the others. What is left out is as usual; null when something cannot be read, for a guess would give a wrong chance.
 */
export function readPlan(text: string): Plan | null {
  const plan = { ...USUAL }, period = /(\d+)\s*년/.exec(text)
  const words = text.replace(/(\d+)\s*년/, " ").replace(/,(?=\s|$)/g, " ").replace(/(매월|매달|월|목표|처음)(?=\d)/g, "$1 ").split(/\s+/).filter((word) => word && !FILLER.test(word))
  const slotOf = (word: string | undefined) => NAMED.find(([, name]) => word !== undefined && name.test(word))?.[0]
  if (period) plan.years = Number(period[1])
  else if (words.length > 1 && /^\d{1,2}$/.test(words.at(-1)!) && !slotOf(words.at(-2))) plan.years = Number(words.pop()) // "10억 10"
  if (plan.years < 1 || plan.years > LONGEST) return null

  const sums: { slot?: Slot; won: number; eok: boolean }[] = []
  for (const [i, word] of words.entries()) {
    const slot = slotOf(word), won = parseAmount(word.replace(/씩$/, ""), 0)
    if (slot) { // it names the amount after it, or else the one before: "월 200만", "10억 목표"
      const next = words[i + 1], last = sums.at(-1)
      if (next === undefined || parseAmount(next.replace(/씩$/, ""), 0) === null) { if (!last || last.slot) return null; last.slot = slot }
    } else if (won === null) return null
    else sums.push({ slot: word.endsWith("씩") ? "monthly" : slotOf(words[i - 1]), won, eok: /억원?$/.test(word) })
  }
  // "1억 5천" is one sum; "1억 100만 10억" are three.
  const join = (from: number) => {
    for (let i = sums.length - 1; i > 0; i--) if (sums[i - 1]!.eok && !sums[i]!.slot && sums[i]!.won < 100_000_000 && sums[i]!.won >= from) sums[i - 1] = { ...sums[i - 1]!, won: sums[i - 1]!.won + sums.splice(i, 1)[0]!.won, eok: false }
  }
  join(TEN_MILLION)
  if (sums.length !== 3) join(1)

  const free = (["start", "monthly", "goal"] as const).filter((slot) => !sums.some((sum) => sum.slot === slot)), bare = sums.filter((sum) => !sum.slot), [first, second] = bare
  if (bare.length > free.length || sums.length - bare.length + free.length > 3) return null
  if (bare.length === 1) {
    const after = sums.findIndex((sum) => sum.slot === "monthly"), wanted = first!.won >= USUAL.goal || (after >= 0 && after < sums.indexOf(first!)) // "월 50만 5억"
    first!.slot = free.includes("goal") && (wanted || !free.includes("start")) ? "goal" : free[0]
  } else if (bare.length === 2) {
    if (!free.includes("goal")) [first!.slot, second!.slot] = ["start", "monthly"]
    else if (free.length === 3 && second!.won <= first!.won) [first!.slot, second!.slot] = ["start", "monthly"] // no goal is below what one has
    else { const small: Slot = free.includes("start") ? "start" : "monthly", [less, more] = [...bare].sort((a, b) => a.won - b.won); less!.slot = small; more!.slot = "goal" }
  } else bare.forEach((sum, i) => { sum.slot = free[i] })
  for (const { slot, won } of sums) plan[slot!] = won
  return plan.goal >= LEAST_GOAL ? plan : null
}

export const MONTHLY = [0, 1_000_000, 2_000_000, 4_000_000], YEARS = [5, 10, 15, 20]
const MAN = 10_000
/** A plan as words that `readPlan` reads back, short enough for a button. */
export const planWords = ({ start, monthly, goal, years }: Plan) => `${start / MAN}만 월 ${monthly / MAN}만 목표 ${goal / MAN}만 ${years}년`

const MILLION = 1_000_000
const rounded = (value: number) => won(Math.round(value / MILLION) * MILLION)

/** The chance to reach a sum with each strategy and each index; words alone when it cannot be counted. */
export function oddsAnswer(query: string, lines: MonthLine[]): { card: Card; plan: Plan } | { text: string } {
  const plan = readPlan(query)
  if (!plan) return { text: `? ~${LONGEST}년\n${ASKED}` }
  const { start, monthly, goal, years } = plan
  if (start >= goal) return { text: `${won(start)} ≥ ${won(goal)}\n${ASKED}` }
  const odds = oddsOf(lines, plan), title = `${won(goal)} IN ${years}Y`
  const tagOf = (key: string) => TAG[key as StrategyKey] ?? INDEX[key as "KOSPI"]
  const bars = lines.map(({ key }): Bar => {
    const [same, half, none] = odds[key]!, usual = half ?? same!
    return {
      name: STRATEGIES[key as StrategyKey]?.short ?? indexName(key as "KOSPI"), color: lookOf({ key }).color, value: chanceText(usual.reached), at: usual.reached, ...(half ? { most: same!.reached } : {}),
      ...(none ? { range: `${chanceText(none.reached)} ~ ${chanceText(same!.reached)}` } : {}), note: `중간 ${rounded(usual.mid)}, 하위 10% ${rounded(usual.low)}`,
    }
  })
  return { plan, card: {
    title: `${years}년 안에 ${won(goal)}`, stamp: "시뮬레이션", caption: [title, ...lines.map(({ key }, i) => `${tagOf(key)} ${chance(bars[i]!.at)}`)],
    blocks: [{ kind: "facts", facts: [{ label: "시작 금액", text: won(start) }, { label: "매월 적립", text: won(monthly) }, { label: "총 납입액", text: won(start + 12 * years * monthly) }] }, { kind: "bars", bars }],
  } }
}
const chance = (value: number) => chanceText(value).replace("1% 미만", "< 1%").replace("99% 이상", "> 99%")
