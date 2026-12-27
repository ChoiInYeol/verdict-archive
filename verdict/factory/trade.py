"""Strategies that go in and out of a few funds: the [trade] table of a file (spec.py).

factory/engine.py decides on a close and buys shares at the next open. Here the night, or the days between two closes, are the trade itself. The
close that decides is therefore the price it is filled at, as it is for a limit order in the closing auction, unless the file asks for the next open.
All of the money is in one fund or in none, and what waits earns nothing. The prices are Yahoo's: nothing here needs the private database.

    bars(plan, until)      the days of its funds, from the one on which the last of them was listed
    run(plan, bars, cost)  what 1 was worth each day after costs, every trade, and what is held and ordered after the last close
    limits(plan)           what a reader can prepare the next orders by before the price is known
"""
from __future__ import annotations

import re
from dataclasses import dataclass

import numpy as np
import pandas as pd

from verdict.factory.expr import Formulas
from verdict.factory.spec import Trade
from verdict.prices.indices import fund_bars

SUFFIX = {"KR": ".KS", "US": ""}  # what Yahoo puts behind the code of a fund
PRICES = ("open", "high", "low", "close")


@dataclass(frozen=True)
class Bars:
    days: pd.DatetimeIndex
    fields: dict[str, np.ndarray]  # days by funds, and days by 1 for `weekday` and `watched`


@dataclass(frozen=True)
class Run:
    worth: pd.Series
    trades: pd.DataFrame                    # fund, bought and sold: the days, made: %, both orders paid
    held: tuple[str, pd.Timestamp] | None   # the fund, and the day it was bought
    orders: tuple[tuple[str, str], ...]     # for the next open: "sell" or "buy", and the fund


def bars(plan: Trade, until: pd.Timestamp | None = None) -> Bars:
    """`until`: the session that is told, of which every fund has to have a price: without it one that was sold that day would be shown as held."""
    own = {code: fund_bars(code + SUFFIX[plan.market], code)[:until] for code in dict.fromkeys((*plan.funds, *filter(None, [plan.watch])))}
    if until is not None and (late := [code for code, one in own.items() if one.index[-1] < until]):
        raise RuntimeError(f"no prices of {', '.join(late)} on {until:%Y-%m-%d}")
    days = pd.DatetimeIndex(sorted(set().union(*(one.index for one in own.values()))))
    days = days[days >= max(one.index[0] for one in own.values())]
    price = {name: pd.DataFrame({code: own[code][name].reindex(days) for code in plan.funds}).to_numpy(np.float64) for name in PRICES}
    before, height = pd.DataFrame(price["close"]).ffill().shift().to_numpy(), price["high"] - price["low"]
    with np.errstate(all="ignore"):
        place = np.where(height == 0, 0.5, (price["close"] - price["low"]) / height)
    fields = {**price, "gap": price["open"] / before - 1, "place": place, "weekday": days.weekday.to_numpy()[:, None] + 1.0}
    if plan.watch:
        fields["watched"] = own[plan.watch]["close"].reindex(days).ffill().to_numpy(np.float64)[:, None]
    return Bars(days, fields)


def run(plan: Trade, own: Bars, cost: float) -> Run:
    opened, close = own.fields["open"], own.fields["close"]
    shape, there = close.shape, np.isfinite(opened) & np.isfinite(close)
    read = Formulas(own.fields, np.ones(shape, bool))

    def on(test: str | None) -> np.ndarray:
        return np.broadcast_to(read.test(test), shape) & there if test else np.zeros(shape, bool)
    nightly = plan.sell == "open"
    buy, stay = on(plan.buy), on(plan.keep)
    leave = there & ~buy if nightly else on(plan.sell)
    rank = np.where(buy, np.broadcast_to(read(plan.rank), shape) if plan.rank else 0.0, -np.inf)
    value, worth, trades = 1.0, np.empty(shape[0]), []
    held, leaving, wanted = None, False, None  # held: the fund, the day, the price paid and the last one

    def sold(day: int, price: float) -> None:
        nonlocal held, value
        fund, since, paid, last = held
        value *= price / last * (1 - cost)
        trades.append((plan.funds[fund], own.days[since], own.days[day], 100 * (price / paid * (1 - cost) ** 2 - 1)))
        held = None

    def bought(day: int, fund: int, price: float) -> None:
        nonlocal held, value
        value *= 1 - cost
        held = (fund, day, price, price)
    for t in range(shape[0]):
        # The open: the sale of a night, or what the close before it ordered
        if held and there[t, held[0]] and (leaving or nightly and not stay[t, held[0]]):
            sold(t, opened[t, held[0]])
            leaving = False
        if wanted is not None and held is None and there[t, wanted]:
            bought(t, wanted, opened[t, wanted])
            wanted = None
        # The close
        if held and there[t, held[0]]:
            value *= close[t, held[0]] / held[3]
            held = (*held[:3], close[t, held[0]])
        best, out = int(rank[t].argmax()) if buy[t].any() else None, held is not None and leave[t, held[0]]
        if plan.late:
            leaving |= out
            wanted = best if held is None or leaving else None
        else:
            if out:
                sold(t, close[t, held[0]])
            if held is None and best is not None:
                bought(t, best, close[t, best])
        worth[t] = value
    orders = (*([("sell", held[0])] if held and (leaving or nightly) else []), *([("buy", wanted)] if wanted is not None else []))
    return Run(pd.Series(worth, own.days), pd.DataFrame(trades, columns=["fund", "bought", "sold", "made"]),
               (plan.funds[held[0]], own.days[held[1]]) if held else None, tuple((side, plan.funds[fund]) for side, fund in orders))


def limits(plan: Trade) -> dict:
    """As far as its tests are of the plain forms below; what is of another is not told.

        weekdays   those at whose close it buys whatever the prices are: 1 is Monday
        range      the parts of a day's range under which a close is bought and over which it is sold: place < 0.2, place > 0.8
        keep       how far an open has to be over the last close for the fund to be held on: gap > 0.01
        average    the days of the average that `watch` has to be over: watched > mean(watched, 200)
    """
    def number(test: str | None, form: str) -> float | None:
        return float(found[1]) if (found := re.fullmatch(form, test or "")) else None
    unknown, days = np.full((5, 1), np.nan), np.arange(1.0, 6.0)[:, None]
    sure = Formulas({**dict.fromkeys((*PRICES, "gap", "place", "watched"), unknown), "weekday": days}, np.ones((5, 1), bool)).test(plan.buy)
    weak, strong, average = number(plan.buy, r"place < ([\d.]+)"), number(plan.sell, r"place > ([\d.]+)"), number(plan.buy, r"watched > mean\(watched, (\d+)\)")
    return {"weekdays": [int(day) + 1 for day in np.flatnonzero(sure)], "range": None if weak is None or strong is None else [weak, strong],
            "keep": number(plan.keep, r"gap > ([\d.]+)"), "average": average and int(average)}
