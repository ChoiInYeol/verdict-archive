"""A strategy of strategies: equal parts of the money in some of those on the board, looked at anew each month (the [mix] table of a file).

    all    every one of them: what the others have to beat
    year   the best of the last twelve months
    state  those that did best on average in the months that began with the market in the state it is in now (windows.STATES)

It knows at a month's end what the months before it brought, and nothing else. What it changes from one strategy to another is sold and bought.
"""
from __future__ import annotations

import numpy as np
import pandas as pd

from verdict.backtest import costs

YEAR, ALIKE = 12, 6  # months: of the past year, and that a strategy must have been through a state before it is judged by it


def monthly(line: pd.Series, before: pd.Series) -> pd.Series:
    """The log return of every whole month: those `before` the line, in %, and those of the line itself."""
    ends = np.log(line).groupby(line.index.to_period("M")).last().diff().iloc[1:]
    return pd.concat([np.log1p(before / 100), ends])


def choose(months: pd.DataFrame, state: pd.Series, month: pd.Period, by: str, pick: int) -> list[str]:
    """What to hold in `month`, by the months before it."""
    known = months[:month - 1]
    if by == "all":
        return list(months.columns)
    if by == "year":
        score = known.iloc[-YEAR:].sum(min_count=YEAR)
    else:
        alike = known[(state.reindex(known.index) == state[month]).to_numpy()]
        score = alike.mean().where(alike.count() >= ALIKE, known.mean())
    return list(score.dropna().sort_values(ascending=False, kind="stable").index[:pick])


def follow(lines: pd.DataFrame, months: pd.DataFrame, state: pd.Series, by: str, pick: int) -> tuple[pd.Series, dict[str, list[str]]]:
    """What 100 has been worth each day since the evening before 2020, and what was held in each month."""
    days, worth, held, chosen = lines.index[1:], [100.0], [], {}
    for month in days.to_period("M").unique():
        now = choose(months, state, month, by, pick)
        paid = (costs.BASE.sell + costs.BASE.buy) * len(set(now) - set(held)) / len(now) if held else 0.0
        during = days[days.to_period("M") == month]
        parts = lines.loc[during, now] / lines.loc[lines.index[lines.index < during[0]][-1], now]
        worth += (worth[-1] * (1 - paid) * parts.mean(axis=1)).tolist()
        held = chosen[f"{month}"] = now
    return pd.Series(worth, lines.index), chosen
