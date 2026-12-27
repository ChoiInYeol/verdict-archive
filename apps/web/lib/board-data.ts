import "server-only"

import strategiesJson from "@/data/strategies.json"
import { CONTRACT } from "@/lib/contract"

// Apart from lib/data.ts, as lib/universe.ts is: the price routes read in it which funds there are beside the shares.
export const boardData = CONTRACT.strategies.parse(strategiesJson)

const funds = new Map(boardData.strategies.flatMap((s) => [...(s.fund ? [{ ticker: s.fund.code, name: s.fund.name, market: s.beside }] : []), ...(s.trade?.funds ?? [])])
  .map((fund) => [fund.ticker, { ...fund, symbol: fund.market === "KR" ? `${fund.ticker}.KS` : fund.ticker }]))
/** A fund that a strategy goes in and out of, or that can be bought instead of one: its name, and where to ask for its price. */
export const fundOf = (ticker: string) => funds.get(ticker)

const plain = (text: string) => text.toLowerCase().replace(/\s/g, "").replace("코덱스", "kodex")
/** The code of such a fund by its whole name, as it may be typed: "코덱스 레버리지". */
export const fundNamed = (words: string) => [...funds.values()].find((fund) => plain(fund.name) === plain(words))?.ticker
