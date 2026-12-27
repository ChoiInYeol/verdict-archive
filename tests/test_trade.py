"""Strategies that go in and out of funds: what a trade makes, what is ordered next, and that no close is known before it comes."""
import json

import numpy as np
import pandas as pd
import pytest

from verdict import lake
from verdict.backtest import costs
from verdict.factory import board, history, past, spec, trade
from verdict.site import strategies as site

DAYS, COST = pd.bdate_range("2019-06-03", "2020-12-30"), 0.001  # a Monday, and a Wednesday
FILE = """
name = "새 매매"
source = "test"
idea = "test"
universe = ["KR"]
[show]
family = "trade"
buy = "test"
sell = "test"
fund = { KR = "A 가" }
[trade]
funds = { KR = ["A 가", "B 나"] }
also = { KR = ["B 나"] }
"""


def quotes(seed: int) -> pd.DataFrame:
    rng = np.random.default_rng(seed)
    close = 100 * np.exp(rng.normal(0, 0.02, len(DAYS)).cumsum())
    opened = np.r_[100.0, close[:-1]] * np.exp(rng.normal(0, 0.01, len(DAYS)))
    high, low = np.maximum(opened, close) * (1 + rng.uniform(0, 0.02, len(DAYS))), np.minimum(opened, close) * (1 - rng.uniform(0, 0.02, len(DAYS)))
    return pd.DataFrame({"open": opened, "high": high, "low": low, "close": close}, DAYS)


@pytest.fixture
def funds(monkeypatch) -> dict[str, pd.DataFrame]:
    own = {"A": quotes(1), "B": quotes(2), "W": quotes(3)}
    monkeypatch.setattr(trade, "fund_bars", lambda ticker, name: own[name])
    return own


def plan(buy: str, sell: str, codes: tuple[str, ...] = ("A",), **own) -> spec.Trade:
    return spec.Trade("KR", codes, buy, sell, **{"keep": None, "rank": None, "watch": None, "late": False, **own})


def done(asked: spec.Trade, cost: float = COST) -> trade.Run:
    return trade.run(asked, trade.bars(asked), cost)


def test_a_night_is_bought_at_the_close_and_sold_at_the_next_open(funds):
    own, found = funds["A"], done(plan("weekday < 5", "open"))
    nights = [t for t in range(len(DAYS) - 1) if DAYS[t].weekday() < 4]
    made = own["open"].to_numpy()[np.add(nights, 1)] / own["close"].to_numpy()[nights] * (1 - COST) ** 2
    assert found.trades["bought"].tolist() == [DAYS[t] for t in nights] and found.trades["sold"].tolist() == [DAYS[t + 1] for t in nights]
    assert (1 + found.trades["made"] / 100).to_numpy() == pytest.approx(made)
    assert found.worth.iloc[-1] == pytest.approx(made.prod() * (1 - COST)) and found.held == ("A", DAYS[-1]) and found.orders == (("sell", "A"),)


def test_one_that_opens_high_is_kept_until_an_open_that_does_not(funds):
    own = funds["A"]
    own["open"] = own["close"].shift().fillna(100.0)
    own.loc["2019-06-11", "open"], own.loc["2019-06-12", "open"] = own.loc["2019-06-10", "close"] * 1.02, own.loc["2019-06-11", "close"] * 1.03
    own.loc["2019-06-14", "open"] = own.loc["2019-06-13", "close"] * 1.05
    found = done(plan("weekday < 5", "open", keep="gap > 0.01")).trades.set_index("bought")["sold"]
    assert found["2019-06-10"] == pd.Timestamp("2019-06-13") and pd.Timestamp("2019-06-11") not in found.index  # kept over two opens
    assert found["2019-06-13"] == pd.Timestamp("2019-06-14") and pd.Timestamp("2019-06-14") not in found.index  # kept through the Friday, sold at its close
    assert done(plan("weekday < 5", "open", keep="gap > 0.01")).trades.set_index("bought").loc["2019-06-13", "made"] == pytest.approx(100 * (own.loc["2019-06-14", "close"] / own.loc["2019-06-13", "close"] * (1 - COST) ** 2 - 1))


def test_the_weaker_of_two_low_closes_is_bought_and_held_to_a_high_one(funds):
    asked = plan("place < 0.2", "place > 0.8", ("A", "B"), rank="-place")
    found, place = done(asked), pd.DataFrame({code: (own["close"] - own["low"]) / (own["high"] - own["low"]) for code, own in funds.items()})[["A", "B"]]
    assert len(found.trades) > 20 and set(found.trades["fund"]) == {"A", "B"}
    for one in found.trades.itertuples():
        assert place.loc[one.bought].idxmin() == one.fund and place.loc[one.bought, one.fund] < 0.2 < 0.8 < place.loc[one.sold, one.fund]
        assert (place.loc[one.bought:one.sold, one.fund].iloc[1:-1] <= 0.8).all()
        assert one.made == pytest.approx(100 * (funds[one.fund].loc[one.sold, "close"] / funds[one.fund].loc[one.bought, "close"] * (1 - COST) ** 2 - 1))
    assert (found.trades["bought"].iloc[1:].to_numpy() >= found.trades["sold"].iloc[:-1].to_numpy()).all()  # one at a time
    assert found.worth.iloc[-1] == pytest.approx((1 + found.trades["made"] / 100).prod() * (funds[found.held[0]]["close"].iloc[-1] / funds[found.held[0]].loc[found.held[1], "close"] * (1 - COST) if found.held else 1))


def test_an_order_for_the_next_open_waits_for_it(funds):
    asked = plan("watched > mean(watched, 20)", "watched < mean(watched, 20)", watch="W", late=True)
    found, own, level = done(asked), funds["A"], funds["W"]["close"]
    over = (level > level.rolling(20).mean())[19:]
    first = over.index[over.to_numpy()][0]
    assert found.trades["bought"].iloc[0] == DAYS[DAYS.get_loc(first) + 1]
    for one in found.trades.itertuples():
        assert over[DAYS[DAYS.get_loc(one.bought) - 1]] and not over[DAYS[DAYS.get_loc(one.sold) - 1]]
        assert one.made == pytest.approx(100 * (own.loc[one.sold, "open"] / own.loc[one.bought, "open"] * (1 - COST) ** 2 - 1))
    seen = set()
    for t in range(len(DAYS) - 60, len(DAYS)):
        now = trade.run(asked, trade.bars(asked, DAYS[t]), COST)
        seen.add(now.orders)
        assert now.orders == ((("sell", "A"),) if now.held and not over.iloc[t - 19] else (("buy", "A"),) if not now.held and over.iloc[t - 19] else ())
    assert len(seen) == 3


@pytest.mark.parametrize("asked", [plan("weekday < 5", "open"), plan("weekday < 5", "open", keep="gap > 0.01"), plan("place < 0.2", "place > 0.8", ("A", "B"), rank="-place"),
                                   plan("watched > mean(watched, 20)", "watched < mean(watched, 20)", watch="W", late=True)])
def test_nothing_that_comes_later_changes_what_was(funds, asked):
    whole = done(asked)
    for t in (30, 111, 222):
        early = trade.run(asked, trade.bars(asked, DAYS[t]), COST)
        assert early.worth.to_numpy() == pytest.approx(whole.worth.iloc[: t + 1].to_numpy(), rel=1e-12)
        assert early.trades.to_dict("records") == whole.trades.iloc[: len(early.trades)].to_dict("records")


def test_a_fund_without_a_price_is_neither_bought_nor_sold(funds):
    funds["A"].loc["2019-06-12"] = np.nan
    found = done(plan("weekday < 5", "open")).trades.set_index("bought")["sold"]
    assert found["2019-06-11"] == pd.Timestamp("2019-06-13") and pd.Timestamp("2019-06-12") not in found.index and np.isfinite(done(plan("weekday < 5", "open")).worth).all()


def test_an_evening_without_a_price_of_every_fund_is_not_told(funds):
    asked = plan("place < 0.2", "place > 0.8", ("A", "B"), rank="-place")
    funds["B"].drop(DAYS[-1], inplace=True)
    assert trade.bars(asked, DAYS[-2]).days[-1] == DAYS[-2] and trade.bars(asked).days[-1] == DAYS[-1]
    with pytest.raises(RuntimeError, match="no prices of B on 2020-12-30"):
        trade.bars(asked, DAYS[-1])


def test_the_page_knows_the_next_orders_from_the_tests_themselves():
    known = {s.key: trade.limits(s.trade) for s in spec.shown() if s.trade}
    assert known and all(own["weekdays"] or own["range"] or own["average"] for own in known.values()), "say it on the page in another way: apps/web/lib/trade.ts"
    assert trade.limits(plan("weekday < 5", "open", keep="gap > 0.015")) == {"weekdays": [1, 2, 3, 4], "range": None, "keep": 0.015, "average": None}
    assert trade.limits(plan("place < 0.1", "place > 0.9")) == {"weekdays": [], "range": [0.1, 0.9], "keep": None, "average": None}
    assert trade.limits(plan("(weekday > 2) & (gap > 0)", "open")) == {"weekdays": [], "range": None, "keep": None, "average": None}


@pytest.fixture
def one(funds, tmp_path, monkeypatch) -> spec.Spec:
    """A file that trades the made-up funds, and its past."""
    monkeypatch.setattr(spec, "FOLDER", tmp_path)
    for name in ("GOLD_PASTS", "GOLD_DECISIONS"):
        monkeypatch.setattr(lake, name, tmp_path / name)
    for name in ("GOLD_LINES", "GOLD_BOARD"):
        monkeypatch.setattr(lake, name, tmp_path / f"{name}.json")
    (tmp_path / "newtrade.toml").write_text(FILE + 'buy = "place < 0.2"\nsell = "place > 0.8"\nrank = "-place"\n', encoding="utf-8")
    return spec.load("newtrade-kr")


def test_its_past_says_what_dearer_orders_and_other_funds_would_have_made(one, funds):
    kept = past.keep(one)
    assert past.kept(one) == json.loads(json.dumps(kept)) and kept["dates"][0] == "2019-12-31" and kept["values"][0] == 100 and kept["dates"][-1] == "2020-12-30"
    rates, made = zip(*kept["costs"])
    assert rates == tuple(100 * rate for rate in costs.FUND["KR"]) and list(made) == sorted(made, reverse=True)
    years = 365.25 / (DAYS[-1] - pd.Timestamp("2019-12-31")).days
    held = funds["B"]["close"].iloc[-1] / funds["B"].loc["2019-12-31", "close"]
    [other] = kept["also"]
    assert (other["name"], other["held_cagr"]) == ("나", pytest.approx(100 * (held ** years - 1), abs=0.06))
    assert kept["values"][-1] == pytest.approx(100 * (1 + made[0] / 100) ** (1 / years), rel=1e-3) and kept["turnover"] == round(100 * kept["sold"]["scored"] * years)


def test_its_line_goes_on_from_the_past_and_what_was_shown_stays(one, funds, monkeypatch):
    frozen = past.keep(one)
    first, state = board.traded(one, DAYS[-20], pd.Series(dtype=float))  # the database of this evening ends before the past does
    known = pd.Series(frozen["values"], pd.to_datetime(frozen["dates"]))
    assert first.equals(known) and state["trades"][0]["sold"] <= f"{DAYS[-20]:%Y-%m-%d}"
    assert len(state["trades"]) == board.TRADES and state["trades"][0]["sold"] >= state["trades"][-1]["sold"] and set(state) == {"held", "orders", "trades"}
    lake.GOLD_LINES.write_text(json.dumps({"KR": {"dates": [], "lines": {"newtrade-kr": []}}}), encoding="utf-8")
    past.keep(one)  # the same again changes nothing
    monkeypatch.setitem(funds, "A", quotes(9))
    with pytest.raises(ValueError, match="would change what has been shown"):
        past.keep(one)


def test_what_a_file_cannot_ask_for_is_refused(one, tmp_path):
    for text, why in ((FILE + 'buy = "place < 0.2"\nsell = "place > 0.8"\nstop = 0.1\n', "stop"), (FILE + 'buy = "place < 0.2"\nsell = "place > 0.8"\nat = "noon"\n', "at"),
                      (FILE.replace("[trade]", '[signal]\nscore = "close"\n[trade]') + 'buy = "place < 0.2"\nsell = "place > 0.8"\n', "trade")):
        (tmp_path / "newtrade.toml").write_text(text, encoding="utf-8")
        with pytest.raises(spec.SpecError, match=why):
            spec.load("newtrade-kr").trade
    with pytest.raises(spec.SpecError, match="no plan for shares"):
        one.plan()


def test_the_rules_of_its_page_are_filled_from_the_file(one, tmp_path):
    (tmp_path / "newtrade.toml").write_text(FILE.replace('buy = "test"', 'buy = "{watch} 200일선 위"') + 'buy = "watched > mean(watched, 200)"\nsell = "watched < mean(watched, 200)"\nwatch = { KR = "W 지수" }\nat = "open"\n', encoding="utf-8")
    told = dict(site.rules(spec.load("newtrade-kr"), {}, {"costs": [[0.015, 41.3], [0.05, 27.2], [0.1, -9.3]]}))
    assert told["매매 대상"] == "가, 나" and told["매수"] == "지수 200일선 위"
    assert told["비용"] == "주문할 때마다 수수료 0.015%를 뺐습니다. 수수료가 0.05%면 2020년부터의 연평균 수익률이 41.3%에서 27.2%로, 0.1%면 -9.3%로 낮아집니다."
    assert "시가" in told["주문"] and "종가" not in told["주문"]


def test_a_mix_over_both_countries_stands_on_the_days_of_seoul(tmp_path, monkeypatch):
    monkeypatch.setattr(spec, "FOLDER", tmp_path)
    for name, universe in (("one", ["KR"]), ("two", ["US"])):
        (tmp_path / f"{name}.toml").write_text(FILE.replace('universe = ["KR"]', f"universe = {json.dumps(universe)}").replace("KR = ", f"{universe[0]} = ") + 'buy = "place < 0.2"\nsell = "place > 0.8"\n', encoding="utf-8")
    (tmp_path / "both.toml").write_text('name = "섞은 매매"\nsource = "test"\nidea = "test"\nuniverse = "ALL"\n[show]\nfamily = "mix"\nby = "test"\n[mix]\nof = ["one-kr", "two-us"]\nby = "all"\n', encoding="utf-8")
    seoul, york = pd.DatetimeIndex(["2019-12-31", "2020-01-02", "2020-01-03", "2020-01-06"]), pd.DatetimeIndex(["2019-12-31", "2020-01-02", "2020-01-06"])
    tables = {"KR": pd.DataFrame({"one-kr": [100.0, 110, 110, 121]}, seoul), "US": pd.DataFrame({"two-us": [100.0, 100, 90]}, york)}
    lines, chosen = board.across(tables, pd.DataFrame())
    assert lines["both"].tolist() == [100, 105, 105, 105.5] and lines["both"].index.equals(seoul)  # no session in New York on the third: its last value stands
    assert chosen["both"]["months"] == [{"month": "2020-01", "held": ["one-kr", "two-us"]}]
    del tables["US"]["two-us"]
    assert board.across(tables, pd.DataFrame()) == ({}, {})  # without one of them it is not shown


def test_figures_in_won_follow_the_dollar(monkeypatch):
    days = pd.DatetimeIndex(["2019-12-30", "2020-01-02", "2020-01-03"])
    monkeypatch.setattr(history, "load_usdkrw", lambda: pd.Series([1000.0, 1100.0, 1100.0], days))
    level, on = pd.Series([1.0, 1.0, 2.0], days), pd.DatetimeIndex(["2019-12-31", "2020-01-02", "2020-01-03"])
    assert history.in_won(level, "US", on).tolist() == [100, 110, 220] and history.in_won(level, "KR", on).tolist() == [100, 100, 200]
