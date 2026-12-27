"""Every strategy on the board, carried on each night: a file in strategies/ with a [show] table is all it takes to be one of them.

Until it was put there a strategy has the past that was run once on the PC (factory/past.py). From there on it is followed like the two that
the evening message tells (factory/followed.py): what it chooses at a month's end is written down once, in
data/gold/strategies/decisions/{key}.jsonl, and its line goes on with what those shares did. Both come from the private nightly database,
so this runs where that is loaded (`va market`, every night) and changes nothing elsewhere. The shares, the days and a line of twenty shares
are published; their prices and accounts are not.

    lines.json  for each country its sessions since the evening before 2020 and the daily values, 100 on that evening, in won: of its index,
                without dividends as the shares are, of every strategy, and of the ETFs that can be bought instead, distributions reinvested
    board.json  what each holds, since when, and what its last decision changed; which strategies a mix holds and held; and how each
                market stands now and stood at the start of every month (windows.STATES)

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
from verdict.backtest.config import SIM_START
from verdict.factory import history, live, mix, past, spec, tonight, track, windows
from verdict.factory.expr import Formulas
from verdict.files import append_block, replace_atomic
from verdict.market import accounts, members
from verdict.portfolio.universe import listed_names
from verdict.prices.calendars import month_ended
from verdict.prices.indices import fetch_yahoo_index, load_usdkrw

MARKETS = {"KR": ("KOSPI", ".KS"), "US": ("SP500", "")}  # the index of each, and what Yahoo puts behind the codes of its funds
BEGIN = pd.Timestamp(SIM_START) - pd.Timedelta(days=1)
WAITING = 5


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


def standing(market: str, months: pd.PeriodIndex, close: pd.Series) -> dict:
    """How the market stands now, since when its index has been on this side of its average and how far from it, and how it stood at the start
    of each month."""
    state = windows.standing(close)
    above = state.to_numpy() < 2
    since = state.index[np.flatnonzero(above != above[-1])[-1] + 1]
    return {"index": MARKETS[market][0], "now": windows.STATES[state.iloc[-1]], "since": f"{since:%Y-%m-%d}", "gap": round(100 * (float(close.iloc[-1] / close.iloc[-windows.AVERAGE:].mean()) - 1), 2),
            "months": {"from": f"{months[0]}", "keys": [windows.STATES[k] for k in windows.states(close, months)]}}


def in_won(level: pd.Series, market: str, days: pd.DatetimeIndex) -> pd.Series:
    """100 on the evening before 2020, on these days."""
    def on_days(own: pd.Series) -> pd.Series:
        return own.reindex(own.index.union(days)).ffill()[days]
    worth = on_days(level) * (on_days(load_usdkrw().dropna()) if market == "US" else 1.0)
    return (100 * worth / worth.iloc[0]).round(2)


def evening(market: str, moment: dt.datetime, shown: pd.DataFrame) -> tuple[pd.DataFrame, dict, dict, dict]:
    """The lines of a country, what its strategies and its mixes hold, and how it stands. `shown`: the lines as last published. A strategy
    that has no past yet, and an ETF that has no quotes any more, are left out and hold up no other."""
    own = [s for s in spec.shown() if s.doc["universe"] == market and "follow" not in s.doc]
    if new := {s.key for s in own if not s.mix and past.kept(s) is None}:
        print(f"::warning::{', '.join(sorted(new))} not shown, without a past of the present rule; run on the PC: uv run va factory past {' '.join(sorted(new))}")
    own = [s for s in own if s.key not in new and not (s.mix and new & set(s.mix["of"]))]
    trading, mixes = [Shown(s) for s in own if not s.mix], [s for s in own if s.mix]
    quotes = tonight.quotes(market)
    day = quotes.days[-1].date()
    if market == "US" and any(one.decisions()[-1]["day"] < live.period_ended(one.plan, day).isoformat() for one in trading):
        accounts.refresh([share for share, member in zip(quotes.shares, quotes.member[-1]) if member], pd.Timestamp(day))
        quotes = tonight.quotes(market)
    lines, held = {}, {}
    for one in trading:
        known = decide(one, quotes, moment)
        lines[one.spec.key], held[one.spec.key] = line(one, known, quotes, shown.get(one.spec.key, pd.Series(dtype=float)).dropna()), holding(one, known, quotes)
    index, suffix = MARKETS[market]
    close = tonight.LEVEL[market]()[:quotes.days[-1]]
    today = pd.DatetimeIndex([BEGIN, *close[pd.Timestamp(SIM_START):].index])
    table = pd.DataFrame({key: own.reindex(today).ffill() for key, own in lines.items()})
    months = {key: mix.monthly(table[key], before(one.past)) for key, one in zip(lines, trading)}
    ended = month_ended(today[-1].date(), market=market) == today[-1].date()  # then the next month is already chosen for
    span = pd.period_range(min(own.index[0] for own in months.values()), today[-1].to_period("M") + int(ended), freq="M")
    states = standing(market, span, close)
    state = pd.Series(states["months"]["keys"], span)
    chosen = {}
    for s in mixes:
        brought = pd.DataFrame(months).reindex(columns=s.mix["of"]).reindex(span)
        found, picks = mix.follow(table[s.mix["of"]], brought, state, s.mix["by"], s.mix["pick"])
        if ended:
            picks[f"{span[-1]}"] = mix.choose(brought, state, span[-1], s.mix["by"], s.mix["pick"])
        table[s.key] = history.carried(shown.get(s.key, pd.Series(dtype=float)).dropna(), found.iloc[:1], found)
        chosen[s.key] = {"of": s.mix["of"], "by": s.mix["by"], "months": [{"month": month, "held": keys} for month, keys in list(picks.items())[-12:]]}
    table.insert(0, index, in_won(close, market, today))
    for code, _ in filter(None, (s.fund for s in own)):
        try:
            table[f"fund:{code}"] = in_won(fetch_yahoo_index(code + suffix, code), market, today)
        except RuntimeError as late:
            print(f"::warning::{late}")
    return table, held, chosen, states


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
    tables, held, mixes, states = {}, {}, {}, {}
    for market in MARKETS:
        table, own, chosen, states[market] = evening(market, moment, shown.get(market, pd.DataFrame()))
        if market in shown and shown[market].index[-1] > table.index[-1]:
            raise RuntimeError(f"{market}: the database ends on {table.index[-1]:%Y-%m-%d}, before what is published")
        tables[market], held, mixes = table, held | own, mixes | chosen
        print(f"{market}: {len(own)} strategies and {len(chosen)} mixes to the close of {table.index[-1]:%Y-%m-%d}, {states[market]['now']} since {states[market]['since']}")
    asked = {share for own in held.values() for share in (*(h["share"] for h in own["held"]), *own["left"], *own["waiting"])}
    board = {"as_of": {market: f"{table.index[-1]:%Y-%m-%d}" for market, table in tables.items()}, "states": states, "strategies": held, "mixes": mixes,
             "names": {share: names[share] for share in sorted(asked) if share in names}}
    lines = {market: {"dates": [f"{day:%Y-%m-%d}" for day in table.index], "lines": {key: [round(float(v), 2) for v in table[key]] for key in table}} for market, table in tables.items()}
    for path, payload in ((lake.GOLD_LINES, lines), (lake.GOLD_BOARD, board)):
        replace_atomic(path, lambda fh, payload=payload: json.dump(payload, fh, ensure_ascii=False, separators=(",", ":"), allow_nan=False))
        print(f"  wrote {lake.rel(path)} ({path.stat().st_size // 1024} KB)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
