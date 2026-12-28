import type { Market } from "@/lib/schemas"

import { LIMITS, parseAmount } from "../sizing.ts"
import { KEYS, STRATEGIES, type StrategyKey } from "../strategies.ts"
import { TAG } from "./words.ts"

/** `query`: the words that are no amount: a share, what /odds is asked, or what `argsOf` reads. */
export type Intent = { command: string; capital: number | null; query: string; textOnly: boolean }

// The words on the buttons under the input box. Telegram sends a pressed one back as plain text, and phones may still show the older ones.
const BUTTONS: Record<string, string> = {
  "오늘 매매": "/today", "포트폴리오": "/portfolio", "매매 내역": "/trades", "자산 변화": "/asset", "수익률 비교": "/return", "시총 순위": "/cap", "거래대금 순위": "/volume", "수익률 순위": "/gainers",
  "시장 시총 변화": "/market", "종목 분석": "/stock", "다음 주문": "/orders", "목표 확률": "/odds", "전략 순위": "/rank", "지금 시장": "/regime", "도움말": "/help",
  ...Object.fromEntries(KEYS.flatMap((key) => [[TAG[key], `/${key}`], [STRATEGIES[key].short, `/${key}`], [STRATEGIES[key].name, `/${key}`]])),
  "오늘 할 일": "/today", "매매 대기": "/today", "현재 포트폴리오": "/portfolio", "포폴": "/portfolio", "내 보유": "/portfolio", "모델 보유": "/portfolio", "모델 비중": "/portfolio", "현황": "/portfolio",
  "보유 종목과 수량": "/buy", "보유와 수량": "/buy", "매수 후보": "/buy", "살 종목": "/buy", "추천 종목": "/buy", "따라 사기": "/buy", "체결 내역": "/trades", "목표 금액 확률": "/odds", "목표 금액": "/odds",
}
// Commands of earlier versions.
const MERGED: Record<string, string> = { "/holdings": "/portfolio", "/status": "/portfolio", "/follow": "/buy", "/picks": "/buy", "/signals": "/today" }

/** What people type without knowing a command, with the spaces and the polite ends taken off. A share's name is none of these. */
const ENDS = /(은|는|이|가|을|를|좀)?(보여|알려|말해|해)?(줘|주세요|줄래)?(요|뭐야|뭐지|어때|얼마야|궁금해)?$/
const TALK: [RegExp, string][] = [
  [/^(오늘|지금|내일)?(뭐|뭘|무엇을)(사|살까|사지|사면돼|사야해|사야돼|사야하지|팔까|팔지|팔아|팔아야해|해야해|해야돼|하지)$|^(오늘|지금)(은|할일|매매|종목|추천|신호)?$|^(신호|시그널|추천)$/, "/today"],
  [/^(다음|오늘|내일|아침|시가|종가|etf)?주문(가격|표)?$/, "/orders"],
  [/^(내)?(보유)?(종목|주식|보유종목|보유)$/, "/portfolio"],
  [/^(내)?(매매|거래|체결|편입편출|편출편입|편입|편출)(내역|기록|일지)?$/, "/trades"],
  [/^(내)?(자산|계좌|잔고|평가금액|돈)(변화|추이|과정|현황|곡선)?$/, "/asset"],
  [/^(전략)?(수익률?|성과|성적|실적|백테스트)(비교)?$/, "/return"],
  [/^(시총|시가총액)(순위|랭킹|상위|순|top)?$/, "/cap"],
  [/^(거래량|거래대금)(순위|랭킹|상위|순|top)?$/, "/volume"],
  [/^(급락주?|급락종목|하락률?|하락종목)(순위|랭킹|상위|순)?$|^(뭐가|많이)(내렸어|떨어졌어|내린종목|떨어진종목)$/, "/gainers down"],
  [/^(최근)?(급등주?|급등종목|상승률?|상승종목|등락률?|수익률)(순위|랭킹|상위|순|top)$|^(급등주?|급등종목|상승률|등락률)$|^(뭐가|많이)(올랐어|오른종목)$/, "/gainers"],
  [/^(전략|팩터)(별)?(순위|랭킹|목록|종류|비교)?$|^전략별(수익률|성과)(순위)?$/, "/rank"],
  [/^(지금|요즘|현재|오늘)(시장|증시|장)(은|상황|상태)?$|^(시장|증시|장)(상황|상태|국면|분위기|어때)$|^(장세|국면|시황)$/, "/regime"],
  [/^(시장|마켓|증시)(별)?(시총|시가총액|규모)?(변화|변화과정|추이|과정|흐름)?$|^(시총|시가총액)(변화|변화과정|추이|과정|흐름)$/, "/market"],
  [/^(목표)?(확률|가능성)$/, "/odds"],
  [/^(명령어?|명령어?목록|도움|도와|메뉴|기능|사용법|설명서?|help|menu|안녕|안녕하세|하이|hi|hello|시작|start|처음|뭐할수있어|뭐돼|\?+)$/, "/help"],
]
const MARKET: [RegExp, Market][] = [[/^(us|미국|미장|나스닥|nasdaq|s&p)$/, "US"], [/^(kr|한국|국내|국장|코스피|kospi)$/, "KR"]]
export const marketOf = (word: string) => MARKET.find(([words]) => words.test(word))?.[1]

function talked(text: string): { command: string; query: string } | null {
  const words = text.toLowerCase().replace(/[?!.~]+(?=.)|(?<=.)[?!.~]+/g, "").split(" "), markets = words.length > 1 ? words.flatMap((word) => marketOf(word) ?? []) : []
  const whole = (markets.length ? words.filter((word) => !marketOf(word)) : words).join(""), tried = [whole, whole.replace(ENDS, "")]
  const found = TALK.find(([asks]) => tried.some((one) => asks.test(one)))
  if (!found) return null
  const [command = "", ...more] = found[1].split(" ")
  return { command, query: [...markets.slice(0, 1).map((m) => m.toLowerCase()), ...more].join(" ") }
}

/** They read their words themselves: "2020" is a year to them. */
const NO_SUM = ["/odds", "/rank", "/regime"]
/**
 * What a message asks for. An amount alone asks for the shares of every strategy, and words that are neither a button nor something people
 * ask of the bot are a share to look up, as are six digits, which are a Korean share's code. Plain words are read only in a private
 * chat: a group has other conversations.
 */
export function readMessage(text: string, plain: boolean): Intent | null {
  const whole = text.trim().replace(/\s+/g, " "), trimmed = whole.replace(/ (text|텍스트)$/i, ""), textOnly = trimmed !== whole
  if (!trimmed || (trimmed.length > 60 && !trimmed.startsWith("/"))) return null
  let command: string, rest = trimmed
  if (trimmed.startsWith("/")) {
    const [head = "", ...words] = trimmed.split(" "), typed = head.split("@", 1)[0]!.toLowerCase()
    command = MERGED[typed] ?? typed
    rest = words.join(" ")
  } else {
    if (!plain) return null
    const button = Object.keys(BUTTONS).sort((a, b) => b.length - a.length).find((label) => trimmed.toUpperCase() === label || trimmed.toUpperCase().startsWith(`${label} `)), asked = talked(trimmed)
    if (button) {
      command = BUTTONS[button]!
      rest = trimmed.slice(button.length).replace(/[?!.~]+$/, "").replace(ENDS, "").trim().replace(/^(좀|다시|그냥)$/, "")
    } else if (asked) { command = asked.command; rest = asked.query } else command = parseAmount(trimmed) == null || /^\d{6}$/.test(trimmed) ? "/stock" : "/buy"
  }
  if (NO_SUM.includes(command)) return { command, capital: null, query: rest, textOnly }
  // "/stock 삼성전자 3000만", "/asset 3000만 dual": the amount is the longest run of words that reads as one, for a share or a strategy the longest tail. A share's code alone ("005930") is none, nor is the number of "S&P 500".
  const words = rest.split(" ").filter(Boolean), named = command === "/stock" || command === "/strategy"
  let capital: number | null = null
  for (let end = words.length; end > (named ? words.length - 1 : 0) && capital == null; end--) for (let i = named ? 1 : 0; i < end && capital == null; i++) {
    const run = words.slice(i, end).join(" ")
    capital = named && /^\d{1,3}( |$)/.test(run) ? null : parseAmount(run)
    if (capital != null) words.splice(i, end - i)
  }
  return { command, capital, query: words.join(" "), textOnly }
}

const PERIOD: [RegExp, string][] = [
  [/^(1d|1일|하루|오늘|당일)$/, "1D"], [/^(1m|1개월|한달|1달)$/, "1M"], [/^(3m|3개월)$/, "3M"], [/^(6m|6개월|반년)$/, "6M"], [/^(1y|1년|일년)$/, "1Y"], [/^(3y|3년)$/, "3Y"], [/^(5y|5년)$/, "5Y"], [/^(10y|10년)$/, "10Y"], [/^(all|전체|최대)$/, "ALL"], [/^2020년?(부터)?$/, "2020"],
]
/** What may follow a command, in any order. `rest`: the words that say nothing to it. */
export type Args = { key: StrategyKey | null; market: Market | null; period: string | null; down: boolean; page: number; rest: string[] }
export function argsOf(query: string): Args {
  const args: Args = { key: null, market: null, period: null, down: false, page: 1, rest: [] }
  for (const word of query.toLowerCase().replace("top 3", "top3").split(" ").filter(Boolean)) {
    const period = PERIOD.find(([words]) => words.test(word))?.[1], market = marketOf(word), page = /^p(\d{1,2})$/.exec(word)
    if ((KEYS as readonly string[]).includes(word)) args.key = word as StrategyKey
    else if (market) args.market = market
    else if (period) args.period = period
    else if (/^(down|losers|하락|급락)$/.test(word)) args.down = true
    else if (page) args.page = Math.max(1, Number(page[1]))
    else args.rest.push(word)
  }
  return args
}

/** The buttons that stay under the input box, in a chat of two. */
export const KEYBOARD = {
  keyboard: [["오늘 매매", "다음 주문", "포트폴리오"], ["매매 내역", "자산 변화", "수익률 비교"], ["전략 순위", "지금 시장", "종목 분석"], ["시총 순위", "거래대금 순위", "수익률 순위"], ["시장 시총 변화", "목표 확률"]].map((row) => row.map((text) => ({ text }))),
  is_persistent: true, resize_keyboard: true, input_field_placeholder: "삼성전자, NVDA, 3000만",
}

/** For words after a command that are no amount: counting for another one would be a wrong answer. */
export const unreadText = (command: string) => `₩? ${LIMITS}\n${command} 3000만`
