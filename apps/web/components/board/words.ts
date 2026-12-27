import type { Board, BoardStrategy, LineKind, Market } from "@/lib/schemas"

import { bestOf } from "../../lib/board.ts"
import { date, num, pct, rounded } from "../../lib/format.ts"
import { josa } from "../../lib/josa.ts"

/** What a line of the board is, in the word of its mark. */
export const KINDS: Record<LineKind, string> = { followed: "매일 알림", factor: "전략", trade: "ETF 매매", mix: "전략 배분", index: "지수", fund: "ETF" }
/** Fewer months than this may be chance, and the page says so. */
const FEW = 12

/** What a strategy is called where its market has been said already: without the country. */
export const nameIn = (market: Market | "ALL", s: Pick<BoardStrategy, "name" | "title" | "market">) => (s.market === market ? s.name : s.title)

/** What stands over the list of a market: which months were counted, and whether they are few. */
export const monthsText = (since: number, months: number) => `${since}년부터 이런 시장이던 ${months}개월의 월평균 수익률입니다.${months < FEW ? " 달 수가 적어 우연일 수 있습니다." : ""}`

/** Whether the leaders of a kind of market stayed in front later on, so that nobody takes the lists for certain. */
export const lastingText = ({ of, kept, chance }: Board["lasting"]) =>
  `과거를 앞뒤로 나눠 확인하면, 앞 기간에 1~3위였던 전략이 뒤 기간의 같은 시장에서도 상위 절반에 든 것은 ${of}번 중 ${kept}번입니다. 우연이라면 ${chance}번쯤입니다.${kept > chance ? "" : " 순위가 이어졌다고 볼 수 없습니다."}`

/** Whether the first place changed hands from year to year. */
export function leadersText(board: Board, market: Market): string {
  const all = bestOf(board, market).flatMap(({ best }) => best ?? []), titles = [...new Set(all.map((r) => r.title))]
  const wins = titles.map((title) => ({ title, years: all.filter((r) => r.title === title).length })).sort((a, b) => b.years - a.years), [most] = wins
  if (!most) return ""
  if (most.years <= all.length / 2) return `${all.length}년 동안 전략 ${titles.length}개가 번갈아 1위였습니다.`
  const made = board.strategies.find((s) => s.title === most.title)!.made
  return `${all.length}년 중 ${most.years}년은 ${josa(most.title, "이/가")} 1위였습니다.${made ? " 이 기간의 결과를 보고 규칙을 정한 전략입니다." : ""}`
}

/** Whether going from strategy to strategy paid: against holding all of them in equal parts, and against the index. */
export function switchingText(board: Board, market: Market): string {
  const { index } = board.markets.find((m) => m.key === market)!, mixes = board.strategies.filter((s) => s.mix && s.market === market)
  const equal = mixes.find((s) => s.mix!.by === "all")!, moving = mixes.filter((s) => s !== equal)
  const above = (other: number | null) => moving.filter((s) => s.cagr! > other!), names = (of: typeof moving) => of.map((s) => s.name).join(", ")
  const better = above(equal.cagr), best = above(index.cagr), all = (of: typeof moving) => of.length === moving.length
  const first = all(better) ? `바꿔 가며 보유한 쪽이 모두 ${equal.name}보다 수익률이 높았` : better.length ? `${names(better)}만 ${equal.name}보다 수익률이 높았` : `바꿔 가며 보유한 쪽은 모두 ${equal.name}보다 수익률이 낮았`
  const then = all(best) ? `${index.name}보다도 모두 높았습니다` : best.length ? `${index.name}보다 높은 것은 ${names(best)}뿐입니다` : `${index.name}보다 높은 것은 없습니다`
  return `${first}${better.length > 0 === best.length > 0 ? "고" : "지만"}, ${then}.`
}

/** That a rule was made after a look at the very years it is shown on. */
export const madeText = ({ made, tried }: Pick<BoardStrategy, "made" | "tried">) =>
  (made ? `${tried ? `약 ${num(tried)}가지 조건을 시험해 ` : ""}${date(made)}에 정한 규칙이라, 앞으로의 수익률은 이보다 낮을 수 있습니다.` : null)

/** 1.04, 4.9: a payoff or a TPI near 1 needs its second digit. */
export const ratioText = (value: number) => num(value, value < 2 ? 2 : 1)

/** What the ETF of the same idea made beside the strategy itself, for a reader who would rather buy one fund. For one that trades funds, what simply holding the fund made. */
export function fundText({ cagr, fund, trade }: Pick<BoardStrategy, "cagr" | "fund" | "trade">, since: number): string | null {
  if (!fund || fund.cagr === null || cagr === null) return null
  if (trade) return `${josa(fund.name, "을/를")} 계속 보유했다면 ${since}년부터 연평균 ${pct(fund.cagr, 1, false)}, 최대 낙폭 ${pct(fund.mdd)}였습니다.`
  const lead = rounded(fund.cagr, 1) - rounded(cagr, 1)
  return `비슷한 방식의 ETF인 ${josa(fund.name, "은/는")} ${since}년부터 연평균 ${pct(fund.cagr, 1, false)}로 이 전략${lead === 0 ? "과 같았습니다" : `보다 ${num(Math.abs(lead), 1)}%p ${lead > 0 ? "높았습니다" : "낮았습니다"}`}.`
}
