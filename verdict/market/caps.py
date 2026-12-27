"""What all shares of a market are worth together, at the end of every month: gold/market/caps.json, in trillions of the market's money.

    KOSPI, KOSDAQ   the sum over every listed share, from the held marcap archive. It ends on 2026-12-11; from there on the sum moves
                    with its index, which leaves out only new listings and new shares.
    SP500           the sum over the members of the index now, moved back and forth with the index. The index is made so that new
                    shares and changed members do not move it, so the past is right to a few percent.

Sums over hundreds of shares only: no share's own value can be read from them.

    uv run python -m verdict.market.caps    # the months of the archive, summed once; now() goes on from the published ones
"""
from __future__ import annotations

import json

import pandas as pd

from verdict import lake
from verdict.files import replace_atomic
from verdict.market import members, naver
from verdict.prices.indices import load_kosdaq, load_kospi, load_sp500

BOARDS = {"KOSPI": ("KOSPI",), "KOSDAQ": ("KOSDAQ", "KOSDAQ GLOBAL")}
INDEX = {"KOSPI": load_kospi, "KOSDAQ": load_kosdaq, "SP500": load_sp500}
SAME = {"GOOG": "GOOGL", "FOX": "FOXA", "NWS": "NWSA"}  # a second class, listed at the value of the whole company
COMPLETE = 0.95  # of the members of the S&P 500


def archive() -> dict[str, dict]:
    """The month ends of marcap, and its last day."""
    import polars as pl
    sums = pl.concat([pl.scan_parquet(path).group_by(pl.col("Date").cast(pl.Date), "Market").agg(pl.col("Marcap").cast(pl.Float64).sum()) for path in sorted(lake.MARCAP_CACHE.glob("marcap-*.parquet"))])
    rows, out = sums.collect().to_pandas(), {}
    for name, boards in BOARDS.items():
        daily = rows[rows["Market"].isin(boards)].groupby("Date")["Marcap"].sum().sort_index() / 1e12
        daily.index = pd.to_datetime(daily.index)
        ends = daily.groupby(daily.index.to_period("M")).tail(1)
        out[name] = {"counted": [f"{ends.index[-1]:%Y-%m-%d}", round(float(ends.iloc[-1]), 2)], "days": [f"{day:%Y-%m-%d}" for day in ends.index], "values": [round(float(v), 2) for v in ends]}
    return out


def carried(level: pd.Series, day: pd.Timestamp, value: float) -> pd.Series:
    """The month ends of an index and its last close, at `value` on `day`."""
    ends = level.groupby(level.index.to_period("M")).tail(1)
    return ends * value / float(level[:day].iloc[-1])


def american() -> tuple[pd.Timestamp, float] | None:
    """What the members of the S&P 500 are worth together, in trillions of dollars, and at which close. None when too few are known."""
    listed = naver.read("SELECT symbol, market_cap, loaded_on FROM us_list_latest").dropna()
    listed["ticker"] = listed["symbol"].map(naver.ticker)
    day = load_sp500()[:naver.scores().loc["US", "date"].max()].index[-1]
    wanted = {share[3:] for share in members.on(day.date())["SP500"]}
    found = listed[listed["ticker"].isin(wanted)].drop_duplicates("ticker")
    if len(found) < COMPLETE * len(wanted):
        return None
    return day, float(found.loc[~found["ticker"].isin(SAME), "market_cap"].sum()) / 1e12


def _told(line: pd.Series, counted: list) -> dict:
    return {"counted": counted, "days": [f"{day:%Y-%m-%d}" for day in line.index], "values": [round(float(v), 2) for v in line]}


def now(published: dict) -> dict:
    """The published months, carried on to the last close of each index. `counted`: the last day that was summed, and its sum."""
    out = {}
    for name in BOARDS:
        base = published["markets"][name]
        day, value = base["counted"]
        months = pd.Series(base["values"], index=pd.to_datetime(base["days"]))
        line = carried(INDEX[name](), pd.Timestamp(day), value)
        line = line[line.index > day]
        out[name] = _told(pd.concat([months[:day][months[:day].index < (line.index[0].replace(day=1) if len(line) else pd.Timestamp.max)], line]), base["counted"])
    if whole := american():
        out["SP500"] = _told(carried(load_sp500(), *whole), [f"{whole[0]:%Y-%m-%d}", round(whole[1], 2)])
    elif "SP500" in published["markets"]:
        out["SP500"] = published["markets"]["SP500"]
    return {"as_of": max(one["days"][-1] for one in out.values()), "markets": out}


def main() -> int:
    payload = now({"markets": archive()})
    replace_atomic(lake.GOLD_MARKET_CAPS, lambda fh: json.dump(payload, fh, separators=(",", ":"), allow_nan=False))
    for name, one in payload["markets"].items():
        print(name, one["days"][0], one["values"][0], "...", one["counted"], one["days"][-1], one["values"][-1], len(one["days"]))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
