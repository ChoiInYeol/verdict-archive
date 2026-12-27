"""The followed strategies with other ways of selling: a stop, a trailing stop, a profit taken whole or in part.

    uv run va factory exits    # prints every way below, and writes those of SHOWN to data/gold/strategy/exits.json

Each way trades the same shares on the same days at the same costs as the rule that is followed, which sells only what falls out of the
ranks. A weekly rule is run once for each day of the week it could decide on, and the five are averaged: one weekday may be lucky. The
numbers are those investors use, not the best of a table; all that was tried is in docs/ALPHA-FACTORY.md. What is written are means of
several runs and of dozens of purchases, from which no private price can be told.
"""
from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, replace

import numpy as np
import pandas as pd

from verdict.backtest.config import SIM_START
from verdict.factory import panel, study
from verdict.factory.engine import Exits
from verdict.factory.followed import FOLLOWED, Followed

BEGIN, MIDDLE = pd.Timestamp(SIM_START) - pd.Timedelta(days=1), pd.Timestamp("2023-12-31")
WEEKDAYS = 5


@dataclass(frozen=True)
class Way:
    exits: Exits
    risk: float | str = 1.0  # 1R
    money: float = 1.0       # the part of it that is invested; the rest is cash


def below_high(part: float) -> Exits:
    """Sold once a close is this far below the highest since the purchase: the engine counts the distance in closes, not in highest closes."""
    return Exits(trail=part / (1 - part))


ATR = "{} * atr(20) / close"
WAYS = {
    "rule": Way(Exits()),
    "stop_8": Way(Exits(stop=0.08)), "stop_15": Way(Exits(stop=0.15)), "stop_25": Way(Exits(stop=0.25)),
    "half_stop_8": Way(Exits(stop=0.08, stop_part=0.5)), "half_stop_15": Way(Exits(stop=0.15, stop_part=0.5)),
    "trail_20": Way(below_high(0.2)), "trail_25": Way(below_high(0.25)), "trail_30": Way(below_high(0.3)),
    "half_20": Way(Exits(take=0.2, take_part=0.5)), "half_30": Way(Exits(take=0.3, take_part=0.5)), "half_50": Way(Exits(take=0.5, take_part=0.5)),
    "half_100": Way(Exits(take=1.0, take_part=0.5)), "half_200": Way(Exits(take=2.0, take_part=0.5)), "all_100": Way(Exits(take=1.0)),
    "r3_8": Way(Exits(stop=1.0, take=3.0), 0.08), "r3_half_8": Way(Exits(stop=1.0, take=3.0, take_part=0.5, even=True), 0.08),
    **{f"r3_half_{n}atr": Way(Exits(stop=1.0, take=3.0, take_part=0.5, even=True), ATR.format(n)) for n in (2, 3, 5)},
    "money_80": Way(Exits(), money=0.8),
}
SHOWN = ("rule", "stop_8", "half_stop_15", "trail_25", "r3_8", "half_30", "half_100")


def _growth(lines: np.ndarray, days: pd.DatetimeIndex, start: pd.Timestamp, end: pd.Timestamp) -> float:
    """% a year between the last closes up to two days; the geometric mean of the runs."""
    a, b = (int(days.searchsorted(day, side="right")) - 1 for day in (start, end))
    return 100 * float(np.expm1(np.log(lines[:, b] / lines[:, a]).mean() * 365.25 / (min(end, days[-1]) - start).days))


def compare(one: Followed, keys: tuple[str, ...] = tuple(WAYS)) -> dict[str, dict]:
    """For each way: growth a year in both stretches and the deepest fall in between, in %, and what the purchases since BEGIN came to."""
    p, plan = panel.load(one.plan.universe), replace(one.plan, atr="close")
    days, rounds = p.days[p.first:], [(n,) for n in range(WEEKDAYS)] if plan.rebalance == "weekly" else [plan.after]
    study.scored(plan)  # the formulas are worked out once, before the threads ask for them

    def told(way: Way) -> dict:
        own = replace(plan, exits=way.exits, risk=way.risk, size=way.money * plan.size)
        runs = [study.run(replace(own, after=after)) for after in rounds]
        lines, trades = np.array([run["values"] for run in runs]), pd.concat([run["trades"] for run in runs])
        since = lines[:, int(days.searchsorted(BEGIN, side="right")) - 1:]
        bought = trades["made"][np.asarray(p.days[trades["bought"].astype(int)] > BEGIN)]
        return {"early": _growth(lines, days, BEGIN, MIDDLE), "late": _growth(lines, days, MIDDLE, days[-1]),
                "mdd": 100 * float((since / np.maximum.accumulate(since, axis=1) - 1).min(axis=1).mean()), **study.outcome(bought.tolist())}
    with ThreadPoolExecutor(8) as pool:
        return dict(zip(keys, pool.map(told, (WAYS[key] for key in keys))))


def judge() -> tuple[dict, dict[str, dict[str, dict]]]:
    """What the page shows, and all ways of each strategy."""
    found = {one.key: compare(one) for one in FOLLOWED}
    page = {"as_of": f"{min(panel.load(one.plan.universe).days[-1] for one in FOLLOWED):%Y-%m-%d}", "since": f"{SIM_START}",
            "strategies": {key: [{"key": way, **own[way]} for way in SHOWN] for key, own in found.items()}}
    return page, found
