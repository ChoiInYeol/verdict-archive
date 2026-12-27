"""Which shares made a strategy's account grow or shrink within a year: gold/strategy/trades.json.

factory/engine.py says what the account is worth each day, not by whose doing. The same account is kept here share by share, with the
same fills and costs, so that the days of all shares and of the money outside them add up to the engine's own line (tests/test_ledger.py).
"""
from __future__ import annotations

import numpy as np
import pandas as pd

from verdict.backtest import costs
from verdict.factory import track
from verdict.factory.followed import Followed
from verdict.factory.live import Quotes
from verdict.factory.spec import Plan

WAIT = 5  # factory/engine.py


def _part(plan: Plan, quotes: Quotes, asked: dict[int, list[int]], idle_return: np.ndarray, first: int) -> tuple[np.ndarray, np.ndarray]:
    """One part of the money: what 1 is worth each day from `first` on, and what every share has added that day; the last column is the
    money outside shares. `asked`: the shares wanted from the close of a day on."""
    days, count = quotes.won.shape
    buy, sell, park = costs.BASE.buy, costs.BASE.sell, 0.0 if plan.parked == "cash" else costs.BASE.park
    held, goal, waited = np.zeros(count), np.full(count, np.nan), np.zeros(count, int)
    idle, last, values, made = 1.0, quotes.won[max(first - 1, 0)].copy(), np.zeros(days - first), np.zeros((days - first, count + 1))
    for t in range(first - 1, days):
        if t >= first:
            own, opened = made[t - first], quotes.opened[t]
            trades = opened > 0
            own[-1] = idle * idle_return[t]
            idle += own[-1]
            price = np.where(trades, opened, last)
            own[:-1] += np.where(held > 0, held * (price - last), 0.0)
            worth = idle + np.where(held > 0, held * price, 0.0).sum()
            wanted = np.isfinite(goal)
            waited[wanted & ~trades & (held == 0)] += 1
            goal[wanted & ~trades & (held == 0) & (waited >= WAIT)] = np.nan
            change = np.where(wanted & trades, goal * worth - held * price, 0.0)
            less, more = np.maximum(-change, 0.0), np.maximum(change, 0.0)
            idle += less.sum() * (1 - sell - park)
            need = more.sum() * (1 + buy + park)
            more *= min(1.0, max(idle, 0.0) / need) if need > 0 else 0.0
            idle -= more.sum() * (1 + buy + park)
            own[:-1] -= less * (sell + park) + more * (buy + park)
            moved = (less > 0) | (more > 0)
            held[moved] += ((more - less) / price)[moved]
            held[wanted & trades & (goal == 0)] = 0.0
            goal[wanted & trades] = np.nan
            closed = np.where(quotes.won[t] > 0, quotes.won[t], last)
            own[:-1] += np.where(held > 0, held * (closed - price), 0.0)
            last = closed
            values[t - first] = idle + np.where(held > 0, held * last, 0.0).sum()
        goal[(held > 0) & quotes.dead[t]] = 0.0
        goal[(held == 0) & quotes.dead[t]] = np.nan
        if t in asked:
            goal[held == 0] = np.nan
            chosen = np.zeros(count, bool)
            chosen[asked[t]] = True
            chosen &= ~quotes.dead[t]
            gone, new = (held > 0) & ~chosen, (held == 0) & chosen
            goal[gone], goal[new], waited[new] = 0.0, plan.size, 0
            if plan.reweight == 1 or (plan.reweight == 2 and (gone.any() or new.any())):
                goal[chosen] = plan.size
    return values, made


def account(one: Followed, records: list[dict], quotes: Quotes) -> tuple[pd.Series, pd.DataFrame]:
    """The account of track.follow(one, records, quotes), and what each share ("" for the money outside) has added to it on each day."""
    plan, days, at = one.plan, quotes.days, {share: j for j, share in enumerate(quotes.shares)}
    evening = [track._evening(record, days, one.markets) for record in records]
    first, idle, parts = evening[0] + 1, track.outside(plan, days), []
    for after in plan.after:
        asked, stands = {}, None
        for t, record in zip(evening, records):
            part = record["parts"].get(after)
            new = part and (sorted(part["shares"]) if plan.reweight == 2 else (part["day"], part["shares"]))
            if part and new != stands:
                stands, asked[t] = new, [at[share] for share in part["shares"] if share in at]
        parts.append(_part(plan, quotes, asked, idle, first))
    # The parts run side by side and are made equal again each new year (study.combined).
    own, total, made = np.full(len(parts), 1 / len(parts)), [], []
    for t, day in enumerate(days[first:]):
        if t and day.year != days[first + t - 1].year:
            own[:] = own.sum() / len(own)
        before = own / [values[t - 1] if t else 1.0 for values, _ in parts]
        made.append(sum(share * by_share[t] for share, (_, by_share) in zip(before, parts)))
        own = before * [values[t] for values, _ in parts]
        total.append(own.sum())
    return pd.Series(total, index=days[first:]), pd.DataFrame(np.array(made).reshape(len(made), len(at) + 1), index=days[first:], columns=[*quotes.shares, ""])


def year(one: Followed, records: list[dict], quotes: Quotes, picks: list[dict]) -> dict:
    """`picks`, the purchases that were held within the last year, each with `made_pct`: what it has added to the account since the first
    day of that year, in % of what the account was worth then. What they do not explain of the year is the money outside shares."""
    told = ("market", "ticker", "name", "entry_date", "price", "exit_date", "last", "return_pct")
    total, made = account(one, records, quotes)
    if total.empty:  # no session has followed its first evening yet
        return {"since": f"{quotes.days[-1]:%Y-%m-%d}", "picks": [{**{k: pick[k] for k in told}, "made_pct": None} for pick in picks]}
    ago = total.index[total.index <= quotes.days[-1] - pd.DateOffset(years=1)]  # as the pages count a year (apps/web/lib/ranges.ts)
    start = ago[-1] if len(ago) else total.index[0]
    share = made[made.index > start] / total[start] * 100
    rows, left = [], {name: share[name].copy() for name in share.columns if share[name].any()}
    for pick in sorted(picks, key=lambda p: p["entry_date"] or "9999", reverse=True):  # a share bought twice: each day belongs to the later purchase that had begun
        days, own = left.get(f"{pick['market']}_{pick['ticker']}"), None
        if days is not None and pick["entry_date"]:
            mine = days.index >= pd.Timestamp(pick["entry_date"])
            own = round(float(days[mine].sum()), 3)
            days[mine] = 0.0
        rows.append({**{k: pick[k] for k in told}, "made_pct": own})
    return {"since": f"{start:%Y-%m-%d}", "picks": sorted(rows, key=lambda r: (r["exit_date"] or "9999", r["entry_date"] or "9999"), reverse=True)}
