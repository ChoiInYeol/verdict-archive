"""What a strategy on the board did until it was put there: run once on every share that could be bought at the time, and kept.

That takes the private prices of this PC, and running it again would change what has been shown. So data/gold/strategies/past/{key}.json is
written once for a rule, with the rule's own mark; a file whose rule was changed needs a new one, and its line then begins anew.
factory/board.py goes on from it every night.

    rule, panel  the mark of the rule and of the data it ran on
    before       what each month brought in % before 2020, from the first whole month on: to compare it in the same state of the market
    dates        the sessions since the evening before 2020, on which `values` is 100. In won, costs paid, without the dividends of the shares
    turnover     % of the money that is bought and sold in a year, since 2020
    sold         what the shares sold since 2020 have made (study.outcome)
    decisions    the lists of the last thirteen months
    since        the close that first asked for each share that is held now

One that trades funds (factory/trade.py) has in place of the last two:

    also         the same rule on other funds since 2020, beside holding each of them: yearly return and deepest fall, in %
    costs        the yearly return at each of costs.FUND, in % of an order

    uv run va factory past [KEY ...]     # those without one, or those named; a line that is already told goes on only from the one it has
"""
from __future__ import annotations

import json
from dataclasses import replace
from types import SimpleNamespace

import numpy as np
import pandas as pd

from verdict import lake
from verdict.backtest import costs
from verdict.backtest.config import SIM_START
from verdict.factory import history, live, panel, study, trade
from verdict.factory.spec import Spec
from verdict.files import replace_atomic
from verdict.market.shares import FEWEST

READY = 0.8  # of the members must have a score before a list made of them counts: accounts are there from 2016 on


def run(spec: Spec) -> dict:
    if spec.trade:
        return _of_funds(spec)
    plan, start = spec.plan(), pd.Timestamp(SIM_START)
    live.refuse(plan)
    if plan.hold < FEWEST:
        raise ValueError(f"{spec.key}: the line of fewer than {FEWEST} shares would tell their private prices")
    if plan.after != (0,) or plan.parked != "cash" or plan.universe not in panel.FROM:
        raise ValueError(f"{spec.key}: on the board all of the money is decided on at once, what is not in shares is cash, and the list is {' or '.join(panel.FROM)}")
    p, found, days = panel.load(plan.universe), study.run(plan), panel.load(plan.universe).days
    values, choices = pd.Series(found["values"], days[p.first:]), history.choices(SimpleNamespace(plan=plan))
    score = np.broadcast_to(study.formulas(plan.universe)(plan.score), p.member.shape)
    first = next(day for record in choices if ready(score[t := days.get_loc(day := pd.Timestamp(record["as_of"]))], np.asarray(p.member[t])))
    level = np.log(values).groupby(values.index.to_period("M")).last()
    level = pd.Series(np.diff(level, prepend=0.0), level.index)
    before = 100 * np.expm1(level[(level.index > first.to_period("M")) & (level.index < start.to_period("M"))])
    own, trades = 100 * values[start:] / values[:start - pd.Timedelta(days=1)].iloc[-1], found["trades"]
    since = days.get_loc(own.index[0])
    held = {p.shares[share]: f"{max(days[bought - 1], first):%Y-%m-%d}" for share, bought in trades.loc[trades["sold"] < 0, ["share", "bought"]].astype(int).itertuples(index=False)}
    turned, last = trades.loc[trades["sold"] >= since, "made"], choices[-1]
    return {"rule": spec.rule, "panel": p.id,
            "before": {"from": f"{before.index[0]}", "values": [round(float(v), 2) for v in before]} if len(before) else None,
            "dates": [f"{start - pd.Timedelta(days=1):%Y-%m-%d}", *(f"{day:%Y-%m-%d}" for day in own.index)], "values": [100.0, *(round(float(v), 2) for v in own)],
            "turnover": round(100 * len(turned) * plan.size / ((days[-1] - own.index[0]).days / 365.25)), "sold": study.outcome(turned.tolist()),
            "decisions": [{"day": r["as_of"], "shares": r["parts"][0]["shares"]} for r in choices if r["as_of"] >= f"{days[-1] - history.TOLD:%Y-%m-%d}"],
            "since": {share: held.get(share, last["as_of"]) for share in last["parts"][0]["shares"]}}  # one that is not traded for a while is in no list and still held


def _of_funds(spec: Spec) -> dict:
    plan, rates, start = spec.trade, costs.FUND[spec.trade.market], pd.Timestamp(SIM_START)
    eve = start - pd.Timedelta(days=1)

    def since(level: pd.Series) -> pd.Series:
        """In won, 100 on the evening before 2020."""
        return history.in_won(level, plan.market, pd.DatetimeIndex([eve, *level[start:].index]))

    def told(level: pd.Series) -> list[float]:
        line = since(level)
        return [round(100 * float((line.iloc[-1] / 100) ** (365.25 / (line.index[-1] - eve).days) - 1), 1), round(100 * float((line / line.cummax() - 1).min()), 1)]
    own = trade.bars(plan)
    found = trade.run(plan, own, rates[0])
    line, level = since(found.worth), np.log(history.in_won(found.worth, plan.market, found.worth.index))
    before = 100 * np.expm1(level.groupby(level.index.to_period("M")).last().diff().iloc[1:][:start.to_period("M") - 1])
    turned, also = found.trades.loc[found.trades["sold"] >= start, "made"], []
    for code, name in spec.funds("also"):
        alone = replace(plan, funds=(code,))
        bars = trade.bars(alone)
        cagr, mdd = told(trade.run(alone, bars, rates[0]).worth)
        held, fall = told(pd.Series(bars.fields["close"][:, 0], bars.days).ffill())
        also.append({"code": code, "name": name, "cagr": cagr, "mdd": mdd, "held_cagr": held, "held_mdd": fall})
    return {"rule": spec.rule, "panel": f"yahoo to {own.days[-1]:%Y-%m-%d}", "before": {"from": f"{before.index[0]}", "values": [round(float(v), 2) for v in before]},
            "dates": [f"{day:%Y-%m-%d}" for day in line.index], "values": line.tolist(),
            "turnover": round(100 * len(turned) / max(plan.parts, 1) / ((line.index[-1] - eve).days / 365.25)), "sold": study.outcome(turned.tolist()),
            "also": also, "costs": [[100 * rate, told(trade.run(plan, own, rate).worth)[0]] for rate in rates]}


def ready(score: np.ndarray, member: np.ndarray) -> bool:
    """Whether enough of a day's members have a score, whatever else is asked of them."""
    return bool(member.any() and np.isfinite(score[member]).mean() >= READY)


def kept(spec: Spec) -> dict | None:
    """The one of this very rule."""
    path = lake.GOLD_PASTS / f"{spec.key}.json"
    found = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
    return found if found.get("rule") == spec.rule else None


def _shown(spec: Spec) -> bool:
    """Whether its line has gone on from its past: with a decision of its own, or for one that trades funds on the board that is published."""
    if spec.trade:
        return lake.GOLD_LINES.exists() and spec.key in json.loads(lake.GOLD_LINES.read_text(encoding="utf-8")).get(spec.trade.market, {}).get("lines", {})
    return (lake.GOLD_DECISIONS / f"{spec.key}.jsonl").exists()


def keep(spec: Spec) -> dict:
    found = run(spec)
    if _shown(spec) and (told := kept(spec)) and any(found[name] != told[name] for name in ("dates", "values")):
        raise ValueError(f"{spec.key}: the line that is published goes on from the past that is kept; this one would change what has been shown")
    replace_atomic(lake.GOLD_PASTS / f"{spec.key}.json", lambda fh: json.dump(found, fh, ensure_ascii=False, separators=(",", ":"), allow_nan=False))
    return found
