"""Every strategy on the board, carried on each night: a file in strategies/ with a [show] table is all it takes to be one of them.

Until it was put there a strategy has the past that was run once on the PC (factory/past.py). From there on it is followed like the two that
the evening message tells (factory/followed.py): what it chooses at a month's end is written down once, in
data/gold/strategies/decisions/{key}.jsonl, and its line goes on with what those shares did. Both come from the private nightly database,
so this runs where that is loaded (`va market`, every night) and changes nothing elsewhere. The shares, the days and a line of twenty shares
are published; their prices and accounts are not. One that trades funds (factory/trade.py) follows from public prices alone: nothing of it needs
to be written down, and its trades are worked out anew behind a line that stays as it was shown. What it holds and orders is told up to the last
finished close, in the evening already: the database has that close hours later, New York's only after the next open there. The lines all end on
the database's day, so that they can be compared. When a price of one is missing it stays as last published, with the day it stands on, and holds
up no other.

    lines.json  for each country its sessions since the evening before 2020 and the daily values, 100 on that evening, in won: of its index,
                without dividends as the shares are, of every strategy, and of the ETFs that can be bought instead, distributions reinvested
    board.json  what each holds, since when, and what its last decision changed; what those that trade funds hold, order and did last; which
                strategies a mix holds and held; and how each market stands now and stood at the start of every month (windows.STATES)

    uv run va refresh --from strategies --to export
"""
from __future__ import annotations

import datetime as dt
import json
import sys
from dataclasses import dataclass
from functools import cached_property

import numpy as np
import pandas as pd

from verdict import lake
from verdict.backtest import costs
from verdict.backtest.config import SIM_START
from verdict.factory import history, live, mix, past, spec, tonight, track, trade, windows
from verdict.factory.history import in_won
from verdict.factory.expr import Formulas
from verdict.files import append_block, replace_atomic
from verdict.market import accounts, members
from verdict.portfolio.universe import listed_names
from verdict.prices.calendars import month_ended
from verdict.prices.indices import fetch_yahoo_index

MARKETS = {"KR": "KOSPI", "US": "SP500"}  # the index of each
BEGIN = pd.Timestamp(SIM_START) - pd.Timedelta(days=1)
WAITING = 5
TRADES = 20  # of the last ones that are told


@dataclass(frozen=True)
class Shown:
    """One of them that trades shares, as factory/track.py asks for it."""
    spec: spec.Spec

    @cached_property
    def plan(self) -> spec.Plan:
        return self.spec.plan()

    @property
    def markets(self) -> tuple[str, ...]:
        return (self.plan.universe,)

    @property
    def log(self):
        return lake.GOLD_DECISIONS / f"{self.spec.key}.jsonl"

    @cached_property
    def past(self) -> dict:
        if (found := past.kept(self.spec)) is None:
            raise RuntimeError(f"{self.spec.key} has no past of its present rule; run on the PC: uv run va factory past {self.spec.key}")
        return found

    def decisions(self) -> list[dict]:
        """Those of its past, then those that were written down for the rule as it is now."""
        told = [json.loads(line) for line in self.log.read_text(encoding="utf-8").splitlines()] if self.log.exists() else []
        return [*self.past["decisions"], *(own for own in told if own["rule"] == self.spec.rule and own["day"] > self.past["decisions"][-1]["day"])]


def decide(one: Shown, quotes: live.Quotes, moment: dt.datetime) -> list[dict]:
    """The decisions, with that of the last month's end written down if it was still due. What is written down is never worked out again."""
    known, day = one.decisions(), live.period_ended(one.plan, quotes.days[-1].date())
    if known[-1]["day"] >= day.isoformat():
        return known
    then = quotes.until(day)
    score = Formulas(then.fields, then.member, sessions=then.sessions)(one.plan.score)
    if then.days[-1].date() != day or not past.ready(np.broadcast_to(score, then.member.shape)[-1], then.member[-1]):
        print(f"::warning::{one.spec.key}: too few members have a score on the close of {day}; what was decided before stands")
        return known
    new = {"day": day.isoformat(), "recorded_at": moment.isoformat(timespec="seconds"), "rule": one.spec.rule, "shares": list(live.decide(one.plan, then, set(known[-1]["shares"])).shares)}
    append_block(one.log, (json.dumps(new, ensure_ascii=False) + "\n").encode())
    return [*known, new]


def holding(one: Shown, known: list[dict], quotes: live.Quotes) -> dict:
    """What it holds, strongest first at the last decision, and since which close; what that one changed, and who would come next."""
    since = dict(one.past["since"])
    for own in known:
        if own["day"] > one.past["decisions"][-1]["day"]:
            since = {share: since.get(share, own["day"]) for share in own["shares"]}
    before, last = set(known[-2]["shares"]), known[-1]
    ahead = live.decide(one.plan, quotes, set(last["shares"])).ranked
    return {"decided": last["day"], "told": last.get("recorded_at"), "next": live.period_end(one.plan, dt.date.fromisoformat(last["day"])).isoformat(),
            "held": [{"share": share, "since": since[share]} for share in last["shares"]], "came": [s for s in last["shares"] if s not in before],
            "left": sorted(before - set(last["shares"])), "waiting": [s for s in ahead if s not in last["shares"]][:WAITING]}


def line(one: Shown, known: list[dict], quotes: live.Quotes, shown: pd.Series) -> pd.Series:
    """Its daily values. The account of today is built up again from the last list of its past, which made equal parts of everything; what
    could not be sold then, because it is not traded, counts as sold at its last price."""
    if gone := [share for share in known[-1]["shares"] if share not in quotes.shares or np.isnan(quotes.won[:, quotes.shares.index(share)]).all()]:
        print(f"::warning::{one.spec.key}: no prices of {', '.join(gone)}, which it holds; its part counts as cash")
    begun = max(own["day"] for own in one.past["decisions"] if own["day"] < one.past["dates"][-1])
    records = [{"as_of": own["day"], "parts": {0: {"after": 0, **own}}} | ({"recorded_at": own["recorded_at"]} if "recorded_at" in own else {}) for own in known if own["day"] >= max(begun, f"{quotes.days[0]:%Y-%m-%d}")]
    return history.carried(shown, pd.Series(one.past["values"], pd.to_datetime(one.past["dates"])), track.follow(one, records, quotes))


def traded(s: spec.Spec, until: pd.Timestamp, shown: pd.Series) -> tuple[pd.Series, dict]:
    """Of one that trades funds: its line, and what it holds, orders next and did last, up to the close of `until`."""
    plan, kept = s.trade, past.kept(s)
    own = trade.bars(plan, until)
    found, frozen = trade.run(plan, own, costs.FUND[plan.market][0]), pd.Series(kept["values"], pd.to_datetime(kept["dates"]))
    state = {"as_of": f"{own.days[-1]:%Y-%m-%d}", "held": [{"fund": one.fund, "since": f"{one.since:%Y-%m-%d}", "take": one.take, "until": one.until and f"{one.until:%Y-%m-%d}"} for one in found.held],
             "orders": [{"side": side, "fund": fund} for side, fund in found.orders], **trade.ahead(plan, own, found),
             "trades": [{"fund": t.fund, "bought": f"{t.bought:%Y-%m-%d}", "sold": f"{t.sold:%Y-%m-%d}", "made": round(t.made, 2)} for t in found.trades.iloc[:-TRADES - 1:-1].itertuples()]}
    later = own.days[own.days >= frozen.index[-1]]  # none where the evening's database ends before the past does
    return history.carried(shown, frozen, in_won(found.worth, plan.market, later) if len(later) else frozen.iloc[-1:]), state


def mixed(s: spec.Spec, lines: pd.DataFrame, months: pd.DataFrame, state: pd.Series, shown: pd.Series, following: pd.Period | None) -> tuple[pd.Series, dict]:
    """Of a strategy of strategies: its line, and what it held in the last months. `following`: the month that is chosen for tonight."""
    of, by, pick = s.mix["of"], s.mix["by"], s.mix["pick"]
    found, picks = mix.follow(lines[of], months, state, by, pick)
    if following is not None:
        picks[f"{following}"] = mix.choose(months, state, following, by, pick)
    return history.carried(shown, found.iloc[:1], found), {"of": of, "by": by, "months": [{"month": month, "held": keys} for month, keys in list(picks.items())[-12:]]}


def standing(market: str, months: pd.PeriodIndex, close: pd.Series) -> dict:
    """How the market stands now, since when its index has been on this side of its average and how far from it, and how it stood at the start
    of each month."""
    state = windows.standing(close)
    above = state.to_numpy() < 2
    since = state.index[np.flatnonzero(above != above[-1])[-1] + 1]
    return {"index": MARKETS[market], "now": windows.STATES[state.iloc[-1]], "since": f"{since:%Y-%m-%d}", "gap": round(100 * (float(close.iloc[-1] / close.iloc[-windows.AVERAGE:].mean()) - 1), 2),
            "months": {"from": f"{months[0]}", "keys": [windows.STATES[k] for k in windows.states(close, months)]}}


def last_shown(shown: pd.DataFrame, s: spec.Spec, told: dict[str, dict]) -> pd.Series:
    """Its line as last published, up to the day whose prices it had: a mix those of all it holds. What was shown after that day is made up again."""
    days = [told[key]["as_of"] for key in (s.mix["of"] if s.mix else [s.key]) if key in told]
    return shown.get(s.key, pd.Series(dtype=float)).dropna()[:min(days, default=None)]


def evening(market: str, moment: dt.datetime, shown: pd.DataFrame, told: dict[str, dict]) -> tuple[pd.DataFrame, dict, dict, dict, dict]:
    """The lines of a country, what its strategies hold, those that trade funds do and its mixes hold, and how it stands. `shown`, `told`: the lines,
    and what those that trade funds do, as last published. The lines end with the private database, what those that trade funds do with the last
    finished close. A strategy that has no past yet, and an ETF that has no quotes any more, are left out and hold up no other."""
    own = [s for s in spec.shown() if s.doc["universe"] == market and "follow" not in s.doc]
    if new := {s.key for s in own if not s.mix and past.kept(s) is None}:
        print(f"::warning::{', '.join(sorted(new))} not shown, without a past of the present rule; run on the PC: uv run va factory past {' '.join(sorted(new))}")
    own = [s for s in own if s.key not in new and not (s.mix and new & set(s.mix["of"]))]
    trading, mixes = [Shown(s) for s in own if not s.mix and not s.trade], [s for s in own if s.mix]
    quotes = tonight.quotes(market)
    day = quotes.days[-1].date()
    if market == "US" and any(one.decisions()[-1]["day"] < live.period_ended(one.plan, day).isoformat() for one in trading):
        accounts.refresh([share for share, member in zip(quotes.shares, quotes.member[-1]) if member], pd.Timestamp(day))
        quotes = tonight.quotes(market)
    lines, held, trades = {}, {}, {}
    for one in trading:
        known = decide(one, quotes, moment)
        lines[one.spec.key], held[one.spec.key] = line(one, known, quotes, last_shown(shown, one.spec, told)), holding(one, known, quotes)
    level = tonight.LEVEL[market]()
    for s in (s for s in own if s.trade):
        known, so_far = told.get(s.key), last_shown(shown, s, told)
        try:
            lines[s.key], trades[s.key] = traded(s, level.index[-1], so_far)
        except RuntimeError as late:
            if known is None:
                raise
            print(f"::warning::{s.key} stays as it was on {known['as_of']}: {late}")
            lines[s.key], trades[s.key] = so_far, known
    close = level[:quotes.days[-1]]
    today = pd.DatetimeIndex([BEGIN, *close[pd.Timestamp(SIM_START):].index])
    table = pd.DataFrame({key: own.reindex(today).ffill() for key, own in lines.items()})
    months = {key: mix.monthly(table[key], before(past.kept(spec.load(key)))) for key in lines}
    ended = month_ended(today[-1].date(), market=market) == today[-1].date()  # then the next month is already chosen for
    span = pd.period_range(min(own.index[0] for own in months.values()), today[-1].to_period("M") + int(ended), freq="M")
    states = standing(market, span, close)
    state = pd.Series(states["months"]["keys"], span)
    chosen = {}
    for s in mixes:
        table[s.key], chosen[s.key] = mixed(s, table, pd.DataFrame(months).reindex(columns=s.mix["of"]).reindex(span), state, last_shown(shown, s, told), span[-1] if ended else None)
    table.insert(0, MARKETS[market], in_won(close, market, today))
    for code in dict.fromkeys(s.fund[0] for s in own if s.fund):
        try:
            table[f"fund:{code}"] = in_won(fetch_yahoo_index(code + trade.SUFFIX[market], code), market, today)
        except RuntimeError as late:
            print(f"::warning::{late}")
    return table, held, trades, chosen, states


def across(tables: dict[str, pd.DataFrame], shown: pd.DataFrame, told: dict[str, dict]) -> tuple[dict[str, pd.Series], dict]:
    """The mixes that hold some of both countries, on Seoul's days: New York's close of a day stands beside Seoul's of the same date."""
    first, *others = tables.values()
    every = pd.concat([first, *(own.reindex(own.index.union(first.index)).ffill().reindex(first.index) for own in others)], axis=1)
    lines, chosen = {}, {}
    for s in (s for s in spec.shown() if s.mix and s.doc["universe"] == spec.BOTH and set(s.mix["of"]) <= set(every)):
        lines[s.key], chosen[s.key] = mixed(s, every, pd.DataFrame(columns=s.mix["of"]), pd.Series(dtype=object), last_shown(shown, s, told), None)
    return lines, chosen


def before(kept: dict | None) -> pd.Series:
    """What the months before 2020 brought, in %."""
    own = kept and kept["before"]
    return pd.Series(own["values"], pd.period_range(own["from"], periods=len(own["values"]), freq="M")) if own else pd.Series(dtype=float, index=pd.PeriodIndex([], freq="M"))


def published() -> dict[str, pd.DataFrame]:
    if not lake.GOLD_LINES.exists():
        return {}
    return {market: pd.DataFrame(own["lines"], pd.to_datetime(own["dates"]), dtype=float) for market, own in json.loads(lake.GOLD_LINES.read_text(encoding="utf-8")).items()}


def main() -> int:
    if not members.known():
        print("::warning::no private market data here; the strategies on the board stay as last published")
        return 0
    moment, shown, names = dt.datetime.now(dt.timezone.utc), published(), listed_names()
    told = json.loads(lake.GOLD_BOARD.read_text(encoding="utf-8"))["trades"] if lake.GOLD_BOARD.exists() else {}
    tables, held, trades, mixes, states = {}, {}, {}, {}, {}
    for market in MARKETS:
        table, own, funds, chosen, states[market] = evening(market, moment, shown.get(market, pd.DataFrame()), told)
        if market in shown and shown[market].index[-1] > table.index[-1]:
            raise RuntimeError(f"{market}: the database ends on {table.index[-1]:%Y-%m-%d}, before what is published")
        tables[market], held, trades, mixes = table, held | own, trades | funds, mixes | chosen
        print(f"{market}: {len(own) + len(funds)} strategies and {len(chosen)} mixes to the close of {table.index[-1]:%Y-%m-%d}, {states[market]['now']} since {states[market]['since']}; "
              f"orders after the close of {', '.join(sorted({one['as_of'] for one in funds.values()})) or 'none'}")
    lines, chosen = across(tables, shown.get("KR", pd.DataFrame()), told)
    tables["KR"], mixes = tables["KR"].assign(**lines), mixes | chosen
    asked = {share for own in held.values() for share in (*(h["share"] for h in own["held"]), *own["left"], *own["waiting"])}
    board = {"as_of": {market: f"{table.index[-1]:%Y-%m-%d}" for market, table in tables.items()}, "states": states, "strategies": held, "trades": trades, "mixes": mixes,
             "names": {share: names[share] for share in sorted(asked) if share in names}}
    lines = {market: {"dates": [f"{day:%Y-%m-%d}" for day in table.index], "lines": {key: [round(float(v), 2) for v in table[key]] for key in table}} for market, table in tables.items()}
    for path, payload in ((lake.GOLD_LINES, lines), (lake.GOLD_BOARD, board)):
        replace_atomic(path, lambda fh, payload=payload: json.dump(payload, fh, ensure_ascii=False, separators=(",", ":"), allow_nan=False))
        print(f"  wrote {lake.rel(path)} ({path.stat().st_size // 1024} KB)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
