import { placesOf } from "@/components/board/api"
import { download } from "@/lib/download"
import { industryPath } from "@/lib/links"
import { PAGES } from "@/lib/nav"
import { indexOf, industriesOf, type Index, type Place } from "@/lib/search"

/** What the server tells the search about this site: what the model does with a share, by ticker; the largest shares; the clubs. */
export type SearchContext = { tags: Record<string, string>; large: string[]; clubs: Place[] }
export type Lists = { index: Index; industries: Place[]; strategies: Place[] }

let ready: Lists | null = null
let loading: Promise<Lists> | null = null

export const listsNow = () => ready

/** The strategies of the board. Without them the search still finds all else. */
async function strategies(): Promise<Place[]> {
  try {
    const [response, { NamesSchema }] = await Promise.all([fetch("/api/strategies"), import("@/components/board/contract")])
    return placesOf(NamesSchema.parse(await response.json()), PAGES.map((page) => page.href))
  } catch {
    return []
  }
}

/** Every share of the site, downloaded and prepared once per visit, and the strategies. A failure can be tried again. */
export function prepare({ tags, large }: SearchContext): Promise<Lists> {
  loading ??= Promise.all([download("universe"), strategies()]).then(([{ shares }, strategies]) => (ready = {
    index: indexOf(shares, { model: Object.keys(tags), large }), strategies,
    industries: industriesOf(shares).map((i) => ({ href: industryPath(i.market, i.name), name: i.name, note: `${i.market === "US" ? "미국" : "국내"} ${i.stocks}종목` })),
  })).catch((error: unknown) => {
    loading = null
    throw error
  })
  return loading
}
