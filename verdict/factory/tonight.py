"""The members of a country's indexes tonight, with every field a strategy on the board asks for: the panel KR or US (factory/panel.py) from
the private nightly database, 300 sessions long. It decides and values what the PC's panel can only tell of the past.

Two things are known differently here. The earnings and the net worth of Korean companies are taken from Naver's EPS and PBR, which it works
out from the same reports. A company of which the SEC states no number of shares, or that has split them since its last filing, is worth
what Naver says of its listed class.
"""
from __future__ import annotations

import numpy as np
import pandas as pd

from verdict import lake
from verdict.factory import live, panel
from verdict.market import accounts, members, naver
from verdict.market.shares import STALE
from verdict.prices.indices import load_kospi, load_sp500
from verdict.prices.store import PRICE_COLUMNS, read_price_csv

LEVEL = {"KR": load_kospi, "US": load_sp500}
WHOLE = 0.95  # of the members must have a bar of the last session: a copy taken while the day is being loaded has a part of it


def quotes(market: str) -> live.Quotes:
    level, bars = LEVEL[market](), naver.recent_daily(market)
    days = level.index[level.index.isin(bars.index.levels[0])]
    lists = [members.lists(index) for index, home in members.INDEXES.items() if home == market]
    now = set().union(*(own[max(own)] for own in lists))
    while len(there := now & {f"{market}_{ticker}" for ticker in bars.loc[days[-1]].index}) < WHOLE * len(now):
        print(f"{market}: {len(there)} of {len(now)} index members have a bar of {days[-1]:%Y-%m-%d}; it is not complete yet")
        days = days[:-1]
    names = sorted(set().union(*(shares for own in lists for day, shares in own.items() if day >= days[0] or day == max((d for d in own if d <= days[0]), default=None))))
    raw = {f: bars[f].unstack("ticker").reindex(columns=[share[3:] for share in names]).set_axis(names, axis=1) for f in PRICE_COLUMNS}
    for share in raw["close"].columns[raw["close"].isna().all()]:  # the database has lost it; what is still held, the evening's batch goes on fetching (portfolio/universe.py)
        if (path := lake.SILVER_PRICES / f"{share}.csv").exists():
            own = read_price_csv(path)
            for f in PRICE_COLUMNS:
                raw[f][share] = own[f].reindex(raw[f].index)
    fields, close, rate, since = panel.laid_out(raw, days)
    fields |= {"home": np.tile(level[days].to_numpy(np.float64)[:, None], (1, len(names))), "index": level[days].to_numpy(np.float64)[:, None], "in_index": members.inside(days, names)}
    fields |= _korean(names, fields["close"]) if market == "KR" else _american(days, names, fields["close"])
    return live.Quotes(days, names, fields, fields["in_index"] & np.isfinite(fields["close"]), *panel.fills(fields, close, rate, since), panel.sessions(days, names))


def _korean(names: list[str], close: np.ndarray) -> dict[str, np.ndarray]:
    listed = naver.read("SELECT code, price, listed_shares, eps, pbr FROM market_ranking_latest WHERE exchange = 'KRX'").drop_duplicates("code").set_index("code")
    listed = listed.apply(pd.to_numeric, errors="coerce")
    whole = listed["listed_shares"].groupby(listed.index.str[:5]).sum()  # all classes of a company have the same first five digits
    own = listed.reindex([share[3:] for share in names])
    count = whole.reindex([share[3:8] for share in names]).to_numpy(np.float64)
    known = {"earnings": own["eps"].to_numpy() * count, "equity": own["price"].to_numpy() * count / own["pbr"].where(own["pbr"] > 0).to_numpy()}
    return {"cap": close * count, **{name: np.tile(figures, (len(close), 1)) for name, figures in known.items()}}


def _american(days: pd.DatetimeIndex, names: list[str], close: np.ndarray) -> dict[str, np.ndarray]:
    listed = naver.read("SELECT symbol, market_cap FROM us_list_latest")
    listed = listed.assign(ticker=listed["symbol"].map(naver.ticker)).drop_duplicates("ticker").set_index("ticker")["market_cap"]
    known = accounts.on(accounts.america(), days, names, (*accounts.FIELDS, "count"))
    last = pd.DataFrame(close).ffill(limit=STALE).iloc[-1].to_numpy()
    of_class = pd.to_numeric(listed, errors="coerce").reindex([share[3:] for share in names]).to_numpy(np.float64) / last
    return {"cap": close * np.fmax(known.pop("count"), of_class), **known}
