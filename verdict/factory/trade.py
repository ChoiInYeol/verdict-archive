"""Strategies that go in and out of a few funds: the [trade] table of a file (spec.py).

factory/engine.py decides on a close and buys shares at the next open. Here the night, the hours of a day, or the days between two closes are the
trade itself. The close that decides is therefore the price it is filled at, as it is for a limit order in the closing auction, unless the file
asks for the next open or the next close. All of the money is in one fund or in none, or in equal parts of one that are bought and sold on
their own, and what waits earns nothing. The prices are Yahoo's: nothing here needs the private database.

    bars(plan, until)       the days of its funds, and the first one on which all of them are listed
    run(plan, bars, cost)   what 1 was worth each day after costs, every trade, and what is held and ordered after the last close
    limits(plan)            what a reader can prepare the next orders by before any price is known
    ahead(plan, bars, run)  and what the prices up to the last close say of them besides
"""
from __future__ import annotations

import ast
import re
from dataclasses import dataclass

import numpy as np
import pandas as pd

from verdict.factory.expr import Formulas, fitted
from verdict.factory.spec import Trade
from verdict.prices.calendars import next_trading_day, previous_trading_day
from verdict.prices.indices import fund_bars, load_sp500

SUFFIX = {"KR": ".KS", "US": ""}  # what Yahoo puts behind the code of a fund
PRICES = ("open", "high", "low", "close")


@dataclass(frozen=True)
class Bars:
    days: pd.DatetimeIndex
    fields: dict[str, np.ndarray]  # days by funds, and days by 1 for what is the same for all of them
    begin: int                     # the first day on which it trades: all of its funds are listed
    after: pd.Timestamp            # the session after the last one


@dataclass(frozen=True)
class Held:
    fund: str
    since: pd.Timestamp                # the day it was bought
    take: float | None = None          # of one part of several: at how many % over its price it is sold,
    until: pd.Timestamp | None = None  # and the day at whose close it is sold whatever that is


@dataclass(frozen=True)
class Run:
    worth: pd.Series
    trades: pd.DataFrame                    # fund, bought and sold: the days, made: %, both orders paid
    held: tuple[Held, ...]                  # the first bought first
    orders: tuple[tuple[str, str], ...]     # for the next open, or the next close if `waits`: "sell" or "buy", and the fund
    line: int | None = None                 # which test of plan.hold the last close passed first


def names(plan: Trade) -> set[str]:
    """Every field that its tests name: SPY, the closes of that fund, in `SPY > mean(SPY, 200)`."""
    texts = (plan.buy, plan.sell, plan.keep, plan.rank, plan.limit, plan.take, plan.days, *(test for test, _ in plan.hold))
    return {node.id for text in filter(None, texts) for node in ast.walk(ast.parse(text, mode="eval")) if isinstance(node, ast.Name)}


def bars(plan: Trade, until: pd.Timestamp | None = None) -> Bars:
    """`until`: the session that is told, of which every fund has to have a price: without it one that was sold that day would be shown as held."""
    asked = names(plan)
    beside = {**({"watched": plan.watch} if plan.watch else {}), **{name: name for name in sorted(asked) if name.isupper()}}
    own = {code: fund_bars(code + SUFFIX[plan.market], code)[:until] for code in dict.fromkeys((*plan.funds, *beside.values()))}
    if until is not None and (late := [code for code, one in own.items() if one.index[-1] < until]):
        raise RuntimeError(f"no prices of {', '.join(late)} on {until:%Y-%m-%d}")
    days = pd.DatetimeIndex(sorted(set().union(*(one.index for one in own.values()))))
    price = {name: pd.DataFrame({code: own[code][name].reindex(days) for code in plan.funds}).to_numpy(np.float64) for name in PRICES}
    before, height = pd.DataFrame(price["close"]).ffill().shift().to_numpy(), price["high"] - price["low"]
    with np.errstate(all="ignore"):
        place = np.where(height == 0, 0.5, (price["close"] - price["low"]) / height)
    left, after = _left(days, plan.market)
    fields = {**price, "gap": price["open"] / before - 1, "place": place, "weekday": days.weekday.to_numpy()[:, None] + 1.0, "left": left,
              **{name: own[code]["close"].reindex(days).ffill().to_numpy(np.float64)[:, None] for name, code in beside.items()}}
    if "night" in asked:
        fields["night"] = _night(days, until)
    return Bars(days, fields, int(days.searchsorted(max(one.index[0] for one in own.values()))), after)


def _left(days: pd.DatetimeIndex, market: str) -> tuple[np.ndarray, pd.Timestamp]:
    """How many sessions of its month come after each one, which the exchange says long before, and the session after the last one."""
    ahead = [next_trading_day(days[-1].date(), market)]
    while ahead[-1].month == days[-1].month:
        ahead.append(next_trading_day(ahead[-1], market))
    month, place = np.asarray(days.to_period("M")), np.arange(len(days))
    left = pd.Series(place).groupby(month).transform("last").to_numpy() - place + (len(ahead) - 1) * (month == month[-1])
    return left[:, None].astype(np.float64), pd.Timestamp(ahead[0])


def _night(days: pd.DatetimeIndex, until: pd.Timestamp | None) -> np.ndarray:
    """What the S&P 500 has made between Seoul's last close and its open of each day. New York's session of a date ends in Seoul's next morning."""
    level = load_sp500().dropna()
    if until is not None and level.index[-1].date() < (due := previous_trading_day(until.date(), "US")):
        raise RuntimeError(f"no S&P 500 of {due}")
    place = level.index.searchsorted(days) - 1
    known = np.where(place >= 0, level.to_numpy()[np.maximum(place, 0)], np.nan)
    return (known / np.r_[np.nan, known[:-1]] - 1)[:, None]


def _reading(own: Bars) -> Formulas:
    return Formulas(own.fields, np.ones(own.fields["close"].shape, bool), days=own.days.append(pd.DatetimeIndex([own.after])))


def run(plan: Trade, own: Bars, cost: float) -> Run:
    return (_in_parts if plan.parts else _whole)(plan, own, _reading(own), cost)


def _whole(plan: Trade, own: Bars, read: Formulas, cost: float) -> Run:
    opened, close = own.fields["open"], own.fields["close"]
    shape, there = close.shape, np.isfinite(opened) & np.isfinite(close)
    there[:own.begin] = False

    def on(test: str | None) -> np.ndarray:
        return np.broadcast_to(read.test(test), shape) & there if test else np.zeros(shape, bool)
    nightly, daily, line = plan.sell == "open", plan.sell == "close", None
    if plan.hold:
        passed = np.column_stack([*(read.test(test)[:, 0] for test, _ in plan.hold), np.ones(shape[0], bool)]).argmax(axis=1)
        asked = np.array([*(plan.funds.index(fund) if fund else -1 for _, fund in plan.hold), -1])[passed]
        buy, line = there & (asked[:, None] == np.arange(shape[1])), int(passed[-1]) if passed[-1] < len(plan.hold) else None
        leave = there & ~buy
    else:
        buy = on(plan.buy)
        leave = there & ~buy if nightly else on(None if daily else plan.sell)
    stay, rank = on(plan.keep), np.where(buy, np.broadcast_to(read(plan.rank), shape) if plan.rank else 0.0, -np.inf)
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

    def ordered(day: int, prices: np.ndarray) -> None:
        """What the close before it asked for."""
        nonlocal leaving, wanted
        if held and leaving and there[day, held[0]]:
            sold(day, prices[held[0]])
            leaving = False
        if wanted is not None and held is None and there[day, wanted]:
            bought(day, wanted, prices[wanted])
            wanted = None
    for t in range(shape[0]):
        best = int(rank[t].argmax()) if buy[t].any() else None
        # The open: the sale of a night, what the close before it ordered, or the purchase for the day
        if nightly and held and there[t, held[0]] and not stay[t, held[0]]:
            sold(t, opened[t, held[0]])
        if plan.late:
            ordered(t, opened[t])
        if daily and best is not None:
            bought(t, best, opened[t, best])
        # The close
        if held and there[t, held[0]]:
            value *= close[t, held[0]] / held[3]
            held = (*held[:3], close[t, held[0]])
        if plan.waits:
            ordered(t, close[t])
        out = held is not None and (daily or leave[t, held[0]])
        if plan.late or plan.waits:
            leaving |= out
            wanted = best if held is None or leaving else None
        else:
            if out:
                sold(t, close[t, held[0]])
            if held is None and best is not None and not daily:
                bought(t, best, close[t, best])
        worth[t] = value
    orders = (*([("sell", held[0])] if held and (leaving or nightly) else []), *([("buy", wanted)] if wanted is not None else []))
    return Run(pd.Series(worth, own.days)[own.begin:], _table(trades), (Held(plan.funds[held[0]], own.days[held[1]]),) if held else (),
               tuple((side, plan.funds[fund]) for side, fund in orders), line)


def _terms(plan: Trade, own: Bars, read: Formulas) -> list[np.ndarray]:
    """Each day's limit, take and days: a formula, or the same number on all of them."""
    def by_day(text: str) -> np.ndarray:
        try:
            return np.full(len(own.days), float(text))
        except ValueError:
            return np.broadcast_to(read(text), own.fields["close"].shape)[:, 0]
    return [by_day(text) for text in (plan.limit, plan.take, plan.days)]


def _in_parts(plan: Trade, own: Bars, read: Formulas, cost: float) -> Run:
    """Equal parts of the money in one fund. The orders of a session go by the closes before it, so that all of them can be sent before it begins."""
    close, (limit, take, days) = own.fields["close"][:, 0], _terms(plan, own, read)
    value, cash, worth, trades, held = 1.0, 1.0, np.empty(len(close)), [], []  # held: the day, the price paid, the pieces, and the terms it was bought on
    for t in range(len(close)):
        if np.isfinite(close[t]):
            free, part = len(held) < plan.parts, min(value / plan.parts, cash)
            for one in [one for one in held if close[t] >= one[1] * (1 + one[3]) or t - one[0] >= one[4]]:
                held.remove(one)
                cash += one[2] * close[t] * (1 - cost)
                trades.append((plan.funds[0], own.days[one[0]], own.days[t], 100 * (close[t] / one[1] * (1 - cost) ** 2 - 1)))
            if t > own.begin and free and close[t] <= limit[t - 1]:
                held.append((t, close[t], part * (1 - cost) / close[t], take[t - 1], days[t - 1]))
                cash -= part
            value = cash + sum(one[2] for one in held) * close[t]
        worth[t] = value

    def session(ahead: int) -> pd.Timestamp:
        day = own.after
        for _ in range(ahead - 1):
            day = pd.Timestamp(next_trading_day(day.date(), plan.market))
        return day
    left = tuple(Held(plan.funds[0], own.days[since], round(100 * float(up), 2), session(since + int(longest) - (len(close) - 1))) for since, _, _, up, longest in held)
    return Run(pd.Series(worth, own.days)[own.begin:], _table(trades), left, ())


def _table(trades: list[tuple]) -> pd.DataFrame:
    return pd.DataFrame(trades, columns=["fund", "bought", "sold", "made"])


def limits(plan: Trade) -> dict:
    """As far as its tests are of the plain forms below; what is of another is not told.

        weekdays   those at whose close it buys whatever the prices are: 1 is Monday
        range      the parts of a day's range under which a close is bought and over which it is sold: place < 0.2, place > 0.8
        keep       how far an open has to be over the last close for the fund to be held on: gap > 0.01
        average    the days of the average that `watch` has to be over: watched > mean(watched, 200)
        surprise   the sessions and the number of beyond(gap, night, 250) > 0.5, by which a fund is bought at an open
    """
    def number(test: str | None, form: str) -> float | None:
        return float(found[1]) if (found := re.fullmatch(form, test or "")) else None
    weak, strong, average = number(plan.buy, r"place < ([\d.]+)"), number(plan.sell, r"place > ([\d.]+)"), number(plan.buy, r"watched > mean\(watched, (\d+)\)")
    sure, surprise = np.zeros((5, 1), bool), re.fullmatch(r"beyond\(gap, night, (\d+)\) > ([\d.]+)", plan.buy)
    if plan.buy and plan.sell != "close":
        unknown = np.full((5, 1), np.nan)
        sure = Formulas({**dict.fromkeys(names(plan) | {*PRICES}, unknown), "weekday": np.arange(1.0, 6.0)[:, None]}, np.ones((5, 1), bool)).test(plan.buy)
    return {"weekdays": [int(day) + 1 for day in np.flatnonzero(sure)], "range": None if weak is None or strong is None else [weak, strong],
            "keep": number(plan.keep, r"gap > ([\d.]+)"), "average": average and int(average), "surprise": surprise and (int(surprise[1]), float(surprise[2]))}


def ahead(plan: Trade, own: Bars, found: Run) -> dict:
    """What the next orders go by, in %, as far as it follows from the prices up to the last close.

        gap     how far `watch` is from its average
        line    which test of [[trade.hold]] the last close passed first
        opens   for each fund how it opens as a rule, `usual` + `per` x what the S&P 500 has made since the last close, and how far over that it has
                to open to be bought: `edge`
        parts   how far over the last close the next one may be for a part to be bought, and the terms on which that part would be sold
    """
    known, out = limits(plan), {}
    if span := known["average"]:
        close = own.fields["watched"][:, 0]
        out["gap"] = round(100 * float(close[-1] / close[-span:].mean() - 1), 2)
    if plan.hold:
        out["line"] = found.line
    if known["surprise"]:
        span, edge = known["surprise"]
        usual, per, rest = (line[-1] for line in fitted(own.fields["gap"], own.fields["night"], span))
        out["opens"] = [{"fund": fund, "usual": round(100 * float(usual[i]), 3), "per": round(float(per[i]), 3), "edge": round(100 * edge * float(rest[i]), 3)} for i, fund in enumerate(plan.funds)]
    if plan.parts:
        limit, take, days = (float(own[-1]) for own in _terms(plan, own, _reading(own)))
        out["parts"] = {"limit": round(100 * (limit / float(own.fields["close"][-1, 0]) - 1), 2), "take": round(100 * take, 2), "days": int(days)}
    return out
