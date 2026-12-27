import {
  BoardSchema, CalendarSchema, ClubsSchema, ExitsSchema, FactorySchema, GrowthSchema, IdeasSchema, LabSchema, LinesSchema, MarketSchema, NavSchema, OverfitSchema, RankSchema, ReportsSchema, RsHistorySchema, SectorsSchema, StatsSchema,
  StocksSchema, TradesSchema, TrendSchema, UniverseSchema,
} from "./schemas.ts"

/**
 * Every file in data/ and the schema it must match. lib/data.ts parses with this list when the site is built;
 * scripts/check-data.ts parses with it right after the export and fails on a file that is missing here.
 */
export const CONTRACT = {
  calendar: CalendarSchema, // read by the browser's own clock (lib/prices/session.ts), not through lib/data.ts
  clubs: ClubsSchema,
  exits: ExitsSchema,
  factory: FactorySchema,
  growth: GrowthSchema,
  ideas: IdeasSchema,
  lab: LabSchema,
  market: MarketSchema,
  nav: NavSchema,
  overfit: OverfitSchema,
  rank: RankSchema,
  reports: ReportsSchema,
  "rs-history": RsHistorySchema,
  sectors: SectorsSchema,
  stats: StatsSchema,
  stocks: StocksSchema,
  strategies: BoardSchema,
  "strategy-lines": LinesSchema,
  trades: TradesSchema,
  trend: TrendSchema,
  universe: UniverseSchema,
} as const
