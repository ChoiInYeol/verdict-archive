import "server-only"

import { fundNamed, fundOf } from "@/lib/board-data"
import { boardData, ideasData, largest, marketData, navData, oddsLines, rankData, stocksData, strategiesData, tradesData, universeData, type FollowedStrategy } from "@/lib/data"
import type { History } from "@/lib/prices/contract"
import { knownOf, latest } from "@/lib/prices/latest"
import { history, largestAmerican, UnknownSymbol, volumeOf } from "@/lib/prices/yahoo"
import type { BoardStrategy, Market } from "@/lib/schemas"
import { sharePage } from "@/lib/share-page"
import { shareOf } from "@/lib/universe"

import { boardPath, fitting, held } from "../board.ts"
import type { Quotes } from "../book.ts"
import { SITE, stockPath } from "../links.ts"
import { PLACE } from "../moments.ts"
import { INSTRUMENTS } from "../prices/instruments.ts"
import type { RangeKey } from "../ranges.ts"
import { findShares, indexOf, type Index } from "../search.ts"
import { amountText, DEFAULT_CAPITAL } from "../sizing.ts"
import { KEYS, strategyPath, type StrategyKey } from "../strategies.ts"
import { pastOf, pricedBy, type Pasts } from "../trade.ts"
import { leadersOf, leagueCard, LEAGUES, oneEach, regimeCard, strategiesNamed, strategyCard, strategyPages, tradingOf, twinOf } from "./board.ts"
import { bookCard, bookPages } from "./book.ts"
import type { Card } from "./card.ts"
import { marketCard, MARKET_PERIODS, returnCard, RETURN_PERIODS } from "./compare.ts"
import { assetCard, tradePages, tradesCard } from "./ledger.ts"
import { MONTHLY, oddsAnswer, planWords, YEARS } from "./odds.ts"
import { nextBell, ordersCard } from "./orders.ts"
import { PERIODS, rankCard, type Period, type Ranked, type Ranking } from "./rank.ts"
import { argsOf, unreadText, type Args, type Intent } from "./read.ts"
import { priceCard, rangeOf, seek, shareCard, sinceOf } from "./share.ts"
import { todayCard } from "./today.ts"
import { INDEX, nameOf, TAG, tagOf, won } from "./words.ts"

/** A button under a message, as Telegram wants it. What is behind one is read as if it had been typed; with a ~ before it the answer takes the place of the picture above. */
type Button = { text: string; callback_data: string } | { text: string; url: string }
export type Answer = ({ card: Card } | { text: string }) & { press?: Button[][] }

const go = (text: string, ask: string): Button => ({ text, callback_data: ask.trim() })
/** One of several ways to see the same: the one that is seen is ticked. */
const turn = (text: string, ask: string, on: boolean): Button => ({ text: on ? `✓ ${text}` : text, callback_data: `~${ask.trim()}` })
const onSite = (path: string): Button => ({ text: "WEB", url: `${SITE}${path}` })

const WIDE = 24 // letters that a row of buttons has room for
const OFFERED = 6 // shares, or strategies
/** Shares, indices or strategies to look at, as many in a row as can be read. */
function choices(names: { name: string; ask: string }[], command = "/stock"): Button[][] {
  const rows: Button[][] = []
  let room = 0
  for (const { name, ask } of names) {
    if (room < name.length || rows.at(-1)!.length > 2) { rows.push([]); room = WIDE }
    rows.at(-1)!.push(go(name, `${command} ${ask}`))
    room -= name.length + 2
  }
  return rows
}
const picks = (shares: { market: Market; ticker: string; name: string }[]) => choices([...new Map(shares.map((s) => [s.ticker, { name: nameOf(s), ask: s.ticker }])).values()].slice(0, OFFERED))
const opened = (list: BoardStrategy[], among = true, most = OFFERED) => choices(list.slice(0, most).map((s) => ({ name: tagOf(s, among), ask: s.key })), "/strategy")
/** The main functions, for whoever does not know a command. */
export const MENU: Button[][] = [
  [go("TODAY", "/today"), go("PORTFOLIO", "/portfolio"), go("TRADES", "/trades")], [go("ASSET", "/asset"), go("RETURN", "/return"), go("ODDS", "/odds")],
  [go("ORDERS", "/orders"), go("RANK", "/rank"), go("REGIME", "/regime")], [go("CAP", "/cap"), go("VOLUME", "/volume"), go("GAINERS", "/gainers")], [go("MARKET", "/market"), go("KOSPI", "/stock 코스피"), go("S&P 500", "/stock S&P 500")],
]
const AMOUNTS = [10_000_000, 30_000_000, 100_000_000]
const amounts = (ask: (won: string) => string, now: number | null) => AMOUNTS.map((sum) => turn(won(sum), ask(`${sum / 10_000}만`), sum === now))
const sumOf = (capital: number | null) => (capital === null ? "" : amountText(capital).replaceAll(/[,\s원]/g, ""))
const paged = (ask: string, page: number, pages: number): Button[][] => (pages < 2 ? [] : [[...(page > 1 ? [turn("◀", `${ask} p${page - 1}`, false)] : []), ...(page < pages ? [turn("▶", `${ask} p${page + 1}`, false)] : [])]])
const byCountry = (ask: (where: string) => string, now: Market) => (["KR", "US"] as const).map((market) => turn(market, ask(market.toLowerCase()), market === now))
const byStrategy = (command: string, now: StrategyKey, after = "") => KEYS.map((key) => turn(TAG[key], `${command} ${key} ${after}`, key === now))

/** Prices as of now, or none: an answer says what it can without them. */
async function pricesNow(keys: string[]): Promise<Quotes> {
  try { return await latest(knownOf(keys)) } catch (error) { console.error("telegram quotes:", error); return {} }
}
/** `unknown`: there is no such symbol. Null when the source does not answer. */
async function pricesOf(ticker: string, symbol: string, since: Date): Promise<History | "unknown" | null> {
  try { return await history(ticker, symbol, since) } catch (error) {
    if (error instanceof UnknownSymbol) return "unknown"
    console.error(`telegram prices ${ticker}:`, error)
    return null
  }
}

/** The sessions of the funds that strategies trade, since what is held now was bought. */
async function pastsOf(trading: BoardStrategy[]): Promise<Pasts> {
  const since = new Map<string, number>()
  for (const { trade } of trading) for (const key of pricedBy(trade!)) since.set(key, Math.min(since.get(key) ?? Infinity, Date.parse(trade!.held[0]?.since ?? trade!.as_of)))
  const found = await Promise.all([...since].map(async ([ticker, day]) => [ticker, await pricesOf(ticker, knownOf([ticker])[0]!.symbol, new Date(day - 10 * 86_400_000))] as const))
  return Object.fromEntries(found.flatMap(([ticker, own]) => (own && own !== "unknown" ? [[ticker, pastOf(own)]] : [])))
}

/** What the strategies hold, or with an amount how many shares of each to buy. */
async function book(strategies: FollowedStrategy[], capital: number | null, page: number, now: Date): Promise<Answer> {
  const items = strategies.flatMap((s) => [...s.items, ...s.leaving]), quotes = capital === null ? await pricesNow([...new Set(items.map((i) => i.ticker)), "KOSPI", "SP500", "NASDAQ100", "USDKRW"]) : {}
  const [only] = strategies, single = strategies.length === 1, own = single ? only!.key : "", pages = single ? bookPages(only!, capital !== null) : 1, sum = sumOf(capital)
  return {
    card: bookCard(strategies, { quotes, levels: ideasData, now, capital, page }),
    press: [
      ...paged(`/portfolio ${own} ${sum}`, Math.min(page, pages), pages), [turn("ALL", `/portfolio ${sum}`, !single), ...KEYS.map((key) => turn(TAG[key], `/portfolio ${key} ${sum}`, own === key))],
      [turn("RETURN %", `/portfolio ${own}`, capital === null), ...amounts((words) => `/portfolio ${own} ${words}`, capital).slice(1)], ...picks(items), [go("TRADES", `/trades ${own}`), go("ASSET", `/asset ${own} ${sum}`), go("RANK", `/rank ${boardData.strategies.find((s) => s.key === own)?.beside.toLowerCase() ?? ""}`), onSite(single ? strategyPath(only!.key) : "/strategy")],
    ],
  }
}

/** What there is to order at the next open or close of a country, or of the one whose comes first. */
async function orders({ market }: Args, now: Date): Promise<Answer> {
  const place = market ?? (nextBell("KR", now).time < nextBell("US", now).time ? "KR" : "US"), where = place.toLowerCase(), trading = leadersOf(boardData, place, "1Y").filter((s) => s.trade)
  return {
    card: ordersCard(place, trading, strategiesData, await pastsOf(trading), now),
    press: [byCountry((country) => `/orders ${country}`, place), [turn("REFRESH", `/orders ${where}`, false)], ...opened(trading), [go("TODAY", "/today"), go("RANK", `/rank ${where}`), onSite("/strategy")]],
  }
}

/** All strategies of a country in one order, with the index and the ETFs among them. */
function league({ market, period }: Args, now: Date): Answer {
  const place = market ?? "KR", where = place.toLowerCase(), by = LEAGUES.find(([name]) => name === period)?.[0] ?? "1Y"
  return {
    card: leagueCard(boardData, place, by, now),
    press: [byCountry((country) => `/rank ${country} ${by}`, place), LEAGUES.map(([name]) => turn(name, `/rank ${where} ${name}`, name === by)), ...opened(leadersOf(boardData, place, by)), [go("REGIME", `/regime ${where}`), go("RETURN", "/return"), onSite("/strategy")]],
  }
}
function regime({ market }: Args, now: Date): Answer {
  const place = market ?? "KR", where = place.toLowerCase(), { index, strategies } = fitting(boardData, place), { name } = INSTRUMENTS[index.key as keyof typeof INDEX]
  return { card: regimeCard(boardData, place, now), press: [byCountry((country) => `/regime ${country}`, place), ...opened(strategies.map((own) => own.strategy)), [go(INDEX[index.key as keyof typeof INDEX], `/stock ${name}`), go("RANK", `/rank ${where}`), onSite("/strategy")]] }
}

/** The strategies that words mean: the picture of the only one, or a button for each. Those that are followed have a picture of their own, and counts for an amount. */
async function strategy(found: BoardStrategy[], words: string, { page = 1, capital = null, now }: { page?: number; capital?: number | null; now: Date }): Promise<Answer> {
  const each = oneEach(found), [s] = each, followed = strategiesData.find((own) => own.key === s?.key)
  if (!s) return { text: `? ${words}\n/strategy ${boardData.strategies.find((own) => own.kind === "factor")!.title}`, press: [[go("RANK", "/rank"), go("REGIME", "/regime")]] }
  if (each.length > 1) return { text: `${words}?${each.length > OFFERED ? ` +${each.length - OFFERED}` : ""}`, press: opened(each, false) }
  if (followed) return book([followed], capital, page, now)
  const twin = twinOf(boardData, s), pages = strategyPages(boardData, s), where = s.beside.toLowerCase(), pasts = await pastsOf(tradingOf(boardData, s))
  return {
    card: strategyCard(boardData, s, now, page, pasts),
    press: [
      ...paged(`/strategy ${s.key}`, Math.min(page, pages), pages), ...(twin ? [byCountry((country) => `/strategy ${(country === where ? s : twin).key}`, s.beside)] : []),
      ...(s.mix ? opened(held(boardData, s.mix)[0]?.strategies ?? [], s.market !== "ALL", s.mix.of.length) : picks([...(s.trade?.funds ?? []), ...(s.holding?.held ?? []), ...(s.holding?.waiting ?? [])])), ...(s.fund && !s.trade ? [[go(s.fund.name, `/stock ${s.fund.code}`)]] : []),
      [...(s.trade ? [go("ORDERS", `/orders ${where}`)] : []), go("RANK", `/rank ${where}`), go("REGIME", `/regime ${where}`), onSite(boardPath(s.key))],
    ],
  }
}

let index: Index | undefined
const shares = () => (index ??= indexOf(universeData.shares, { model: [], large: largest }))
const EXAMPLES = "삼성전자, 005930, NVDA, KOSPI", SILENT = "NO PRICE NOW\n잠시 뒤 다시 / TRY AGAIN"
const unknown = (words: string): Answer => ({ text: `? ${words}\n${EXAMPLES}`, press: MENU })
const CHARTS = ["3M", "6M", "1Y", "3Y", "5Y", "10Y"] as const

async function stock({ query, capital }: Intent, strategies: FollowedStrategy[], now: Date): Promise<Answer> {
  const { words: typed, range } = rangeOf(query), words = fundNamed(typed) ?? typed, sought = words ? seek(shares(), words) : null, sum = sumOf(capital)
  const periods = (ask: string): Button[][] => [CHARTS.map((key) => turn(key, `/stock ${ask} ${key} ${sum}`, key === range))]
  if (!words) return { text: EXAMPLES, press: [...choices((["KOSPI", "SP500", "NASDAQ100"] as const).map((key) => ({ name: INDEX[key], ask: INSTRUMENTS[key].name }))), ...picks(strategies.flatMap((s) => s.items))] }
  // A strategy goes by its whole name, unless a share or an index has the same; the shares that the name only resembles are a press away.
  const { called, like } = strategiesNamed(boardData, words), near = called.length ? findShares(shares(), words) : null, nobody = () => (like.length ? strategy(like, words, { capital, now }) : unknown(words))
  if (near?.fit && sought?.kind !== "index") { const told = await strategy(called, words, { capital, now }); return { ...told, press: [...told.press!, ...picks(near.shares)] } }
  if (!sought) return nobody()
  if (sought.kind === "choices") return { text: `${words}?${sought.more > 0 ? ` +${sought.more}` : ""}`, press: choices(sought.shares.map((s) => ({ name: nameOf(s), ask: `${s.ticker} ${range} ${sum}` }))) }
  const since = sinceOf(range, now)
  if (sought.kind === "index") {
    const { name, symbol, market } = INSTRUMENTS[sought.key], fund = symbol.endsWith(".KS"), past = await pricesOf(sought.key, symbol, since), title = sought.key === "USDKRW" ? "USD/KRW" : sought.key in INDEX ? INDEX[sought.key as keyof typeof INDEX] : name
    return past && past !== "unknown" ? { card: priceCard({ title: name, tag: title, sub: fund ? `${symbol.slice(0, -3)}, ETF` : "", market, index: !fund }, past, range, now), press: [...periods(name.replace("원/달러", "환율")), ...(sought.key in INDEX && sought.key !== "NASDAQ100" ? [[go("MARKET", `/market ${market.toLowerCase()}`), go("REGIME", `/regime ${market.toLowerCase()}`)]] : [])] } : { text: SILENT }
  }
  if (sought.kind === "code") {
    const { code } = sought, korean = /^\d/.test(code)
    let past = await pricesOf(code, korean ? `${code}.KS` : code, since)
    if (korean && past === "unknown") past = await pricesOf(code, `${code}.KQ`, since)
    if (past === "unknown") return nobody()
    if (!past) return { text: SILENT }
    const market = korean ? "KR" as const : "US" as const, traders = boardData.strategies.filter((s) => s.trade?.funds.some((f) => f.ticker === code))
    return { card: priceCard({ title: korean ? fundOf(code)?.name ?? past.name ?? code : code, sub: [korean ? code : past.name, PLACE[market]].filter(Boolean).join(", "), market, index: false }, past, range, now), press: [...periods(code), ...opened(traders)] }
  }
  const page = sharePage(sought.ticker)!, held = strategies.some((s) => s.items.some((i) => i.ticker === sought.ticker && i.signal))
  const [past, others] = await Promise.all([page.share.symbol ? pricesOf(sought.ticker, page.share.symbol, since) : null, held ? pricesNow(["KOSPI", "SP500", "NASDAQ100", "USDKRW"]) : {}]), known = past === "unknown" ? null : past
  const quotes = known ? { ...others, [sought.ticker]: { ...known, day: [] } } : {} // the return stands at the price the picture shows, or at the published close
  return { card: shareCard(page, known, { range, capital, strategies, trades: tradesData, levels: ideasData, quotes, now }), press: [...(known ? periods(sought.ticker) : []), [onSite(stockPath(sought.ticker))]] }
}

const LARGE = 200 // the largest shares of a market, among which those that rose most are looked for
const known = (market: Market, ticker: string) => ({ market, ticker, name: shareOf(ticker)?.name ?? ticker })
const bySize = (market: Market) => stocksData.stocks.filter((s) => s.market === market && s.size !== null && s.size <= LARGE).sort((a, b) => a.size! - b.size!)
const highest = (rows: Ranked[]) => rows.sort((a, b) => (b.value ?? -Infinity) - (a.value ?? -Infinity))
/** Shares with their latest price and what `measure` makes of it. Those without one are left out; none at all when the source is silent. */
async function measured(market: Market, tickers: string[], measure: (ticker: string, price: number, day: number | null) => number | null): Promise<Ranked[]> {
  const quotes = await pricesNow(tickers)
  return highest(tickers.flatMap((ticker): Ranked[] => {
    const quote = quotes[ticker]
    if (!quote) return []
    const day = quote.previous ? (quote.price / quote.previous - 1) * 100 : null
    return [{ ...known(market, ticker), price: quote.price, day, at: quote.at, value: measure(ticker, quote.price, day) }]
  }).filter((r) => r.value !== null))
}

async function ranked(kind: Ranking, market: Market, period: Period): Promise<{ rows: Ranked[]; /** The prices are those of the last published close. */ published?: boolean }> {
  const plainly = (tickers: string[]) => ({ rows: tickers.map((ticker): Ranked => ({ ...known(market, ticker), value: null, price: null, day: null, at: null })), published: true })
  if (kind === "cap") {
    if (market === "KR") {
      const rows = await measured(market, Object.keys(rankData.listed), (ticker, price) => price * rankData.listed[ticker]!)
      return rows.length ? { rows } : plainly(bySize(market).map((s) => s.ticker))
    }
    try {
      return { rows: (await largestAmerican()).map((s) => ({ market, ticker: s.symbol, name: s.longName ?? s.symbol, value: s.marketCap, price: s.regularMarketPrice, day: s.regularMarketChangePercent, at: s.regularMarketTime })) }
    } catch (error) { console.error("telegram largest:", error); return plainly(bySize(market).map((s) => s.ticker)) }
  }
  if (kind === "volume") {
    const tickers = rankData.busiest[market], rows = await measured(market, tickers, (ticker, price) => { const volume = volumeOf(shareOf(ticker)?.symbol ?? ""); return volume ? volume * price : null })
    return rows.length ? { rows } : plainly(tickers)
  }
  const sign = kind === "losers" ? -1 : 1, field = { "1M": "return_1m", "3M": "return_3m", "1Y": "return_12m" } as const
  const rows = period === "1D" ? await measured(market, bySize(market).map((s) => s.ticker), (_, __, day) => day)
    : bySize(market).flatMap((s): Ranked[] => { const value = s[field[period]]; return value === null ? [] : [{ ...known(market, s.ticker), value, price: null, day: null, at: null }] })
  return { rows: rows.sort((a, b) => sign * (b.value! - a.value!)), published: period !== "1D" }
}

async function ranking(kind: Ranking, { market, period: asked }: Args, now: Date): Promise<Answer> {
  const place = market ?? "KR", period = PERIODS.find((p) => p === asked) ?? "1D", by = kind === "gainers" || kind === "losers", { rows, published } = await ranked(kind, place, period)
  if (!rows.length) return { text: SILENT }
  const command = by ? "/gainers" : `/${kind}`, words = (where: Market, when: Period, down: boolean) => [command, where.toLowerCase(), ...(by ? [when, ...(down ? ["down"] : [])] : [])].join(" "), down = kind === "losers"
  return {
    card: rankCard(kind, place, rows, { period, now, ...(published ? { asOf: marketData.as_of_by_market[place] } : {}), ...(by ? { note: `시가총액 ${LARGE}위 안` } : {}) }),
    press: [
      (["KR", "US"] as const).map((where) => turn(where, words(where, period, down), where === place)),
      ...(by ? [PERIODS.map((when) => turn(when, words(place, when, down), when === period)), [turn("GAINERS", words(place, period, false), !down), turn("LOSERS", words(place, period, true), down)]] : []),
      ...picks(rows.filter((r) => shareOf(r.ticker))),
      [...(kind === "cap" ? [go("MARKET", `/market ${place.toLowerCase()}`)] : [go("CAP", `/cap ${place.toLowerCase()}`)]), kind === "volume" ? go("GAINERS", `/gainers ${place.toLowerCase()}`) : go("VOLUME", `/volume ${place.toLowerCase()}`)],
    ],
  }
}

function odds(query: string): Answer {
  const told = oddsAnswer(query, oddsLines.lines)
  if (!("card" in told)) return told
  const { card, plan } = told
  return { card, press: [
    MONTHLY.map((monthly) => turn(`+${won(monthly)}`, `/odds ${planWords({ ...plan, monthly })}`, monthly === plan.monthly)).slice(0, 2), MONTHLY.map((monthly) => turn(`+${won(monthly)}`, `/odds ${planWords({ ...plan, monthly })}`, monthly === plan.monthly)).slice(2),
    YEARS.map((years) => turn(`${years}Y`, `/odds ${planWords({ ...plan, years })}`, years === plan.years)), [onSite("/strategy/goal")],
  ] }
}

const COUNTED = ["/today", "/portfolio", "/buy", "/asset", ...KEYS.map((key) => `/${key}`)]

/** The answer to a question; null for words that ask nothing of the site. */
export async function answer(intent: Intent, now: Date): Promise<Answer | null> {
  const { command, capital, query } = intent, strategies = strategiesData
  if (command === "/stock") return stock(intent, strategies, now)
  if (command === "/odds") return odds(query)
  const args = argsOf(query)
  if (COUNTED.includes(command) && args.rest.length) return { text: unreadText(command) }
  const own = KEYS.find((key) => command === `/${key}`) ?? args.key, one = strategies.find((s) => s.key === own)
  if (own && (command === `/${own}` || command === "/portfolio" || command === "/buy")) return book([one!], capital ?? (command === "/buy" ? DEFAULT_CAPITAL : null), args.page, now)
  switch (command) {
    case "/today": return { card: todayCard(strategies, capital, ideasData.usdkrw, now), press: [amounts((sum) => `/today ${sum}`, capital), ...picks(strategies.flatMap((s) => s.trades.flatMap((t) => [...t.buy, ...t.sell].map((ticker) => known(t.market, ticker))))), [go("ORDERS", "/orders"), go("PORTFOLIO", "/portfolio"), go("TRADES", "/trades"), onSite("")]] }
    case "/portfolio": return book(strategies, capital, 1, now)
    case "/buy": return book(strategies, capital ?? DEFAULT_CAPITAL, 1, now)
    case "/trades": {
      const s = one ?? strategies[0]!, traded = tradesData.strategies[s.key], pages = tradePages(traded), page = Math.min(args.page, pages), quotes = page === 1 ? await pricesNow([...new Set([...s.items, ...s.leaving].map((i) => i.ticker)), "KOSPI", "SP500", "NASDAQ100", "USDKRW"]) : {}
      return { card: tradesCard(s, traded, page, quotes, ideasData), press: [...paged(`/trades ${s.key}`, page, pages), byStrategy("/trades", s.key), [go("ASSET", `/asset ${s.key}`), go("PORTFOLIO", `/portfolio ${s.key}`), onSite(`${strategyPath(s.key)}#returns`)]] }
    }
    case "/asset": {
      const s = one ?? strategies[0]!, sum = capital ?? DEFAULT_CAPITAL
      return { card: assetCard(s, tradesData.strategies[s.key], navData, sum), press: [byStrategy("/asset", s.key, sumOf(sum)), amounts((words) => `/asset ${s.key} ${words}`, sum), [go("TRADES", `/trades ${s.key}`), go("RETURN", "/return")]] }
    }
    case "/return": {
      const range = RETURN_PERIODS.find((p) => p === args.period) ?? "1Y"
      return { card: returnCard(strategies, navData, range), press: [RETURN_PERIODS.map((p) => turn(p, `/return ${p}`, p === range)), [go("ASSET", "/asset"), go("ODDS", "/odds"), go("RANK", "/rank"), onSite("/strategy/compare")]] }
    }
    case "/market": {
      const market = args.market ?? "KR", range: RangeKey = MARKET_PERIODS.find((p) => p === args.period) ?? "10Y", where = market.toLowerCase()
      return { card: marketCard(rankData, market, range), press: [[turn("KR", `/market kr ${range}`, market === "KR"), turn("US", `/market us ${range}`, market === "US")], MARKET_PERIODS.map((p) => turn(p, `/market ${where} ${p}`, p === range)), [go("REGIME", `/regime ${where}`), go("CAP", `/cap ${where}`), go("VOLUME", `/volume ${where}`), go("GAINERS", `/gainers ${where}`)]] }
    }
    case "/orders": return orders(args, now)
    case "/rank": return league(args, now)
    case "/regime": return regime(args, now)
    case "/strategy": {
      const words = query.replace(/\s*\bp\d{1,2}$/i, ""), { called, like } = strategiesNamed(boardData, words)
      return args.key || args.rest.length ? strategy(called.length ? called : like, words, { page: args.page, capital, now }) : league(args, now)
    }
    case "/cap": case "/volume": return ranking(command.slice(1) as Ranking, args, now)
    case "/gainers": return ranking(args.down ? "losers" : "gainers", args, now)
    default: return null
  }
}
