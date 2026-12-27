"""Strategies that go in and out of funds: what a trade makes, that what is ordered the evening before is what is done, and that no price is known
before it comes."""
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
    """Two funds, one to go by, and the S&P 500, on every weekday."""
    own = {"A": quotes(1), "B": quotes(2), "W": quotes(3), "SP": quotes(4)}
    monkeypatch.setattr(trade, "fund_bars", lambda ticker, name: own[name])
    monkeypatch.setattr(trade, "load_sp500", lambda: own["SP"]["close"])
    monkeypatch.setattr(trade, "next_trading_day", lambda day, market: (pd.Timestamp(day) + pd.offsets.BDay()).date())
    monkeypatch.setattr(trade, "previous_trading_day", lambda day, market: (pd.Timestamp(day) - pd.offsets.BDay()).date())
    return own


def plan(buy: str = "", sell: str = "", codes: tuple[str, ...] = ("A",), **own) -> spec.Trade:
    return spec.Trade("KR", codes, buy, sell, **own)


# One of each kind there is.
NIGHTS, KEPT = plan("weekday < 5", "open"), plan("weekday < 5", "open", keep="gap > 0.01")
RANGE = plan("place < 0.2", "place > 0.8", ("A", "B"), rank="-place")
TREND = plan("watched > mean(watched, 20)", "watched < mean(watched, 20)", watch="W", late=True)
OPENS = plan("beyond(gap, night, 60) > 0.5", "close", ("A", "B"), rank="beyond(gap, night, 60)")
LINES = (("W > mean(W, 20) and rsi(W, 5) > 70", ""), ("W > mean(W, 20)", "A"), ("weekly_rsi(W, 5) < 50 and month(W) < 0", "B"))
NEXT_OPEN, NEXT_CLOSE = plan(codes=("A", "B"), hold=LINES, late=True), plan(codes=("A", "B"), hold=LINES, waits=True)
MONTH_END = plan(codes=("A", "B"), hold=(("left > 1 and left < 7 and valuewhen(left > 5, month(A) - month(B)) < 0", "A"), ("left > 1 and left < 7", "B")), waits=True)
PARTS = plan(parts=3, limit="close * where(W > mean(W, 20), 1.02, 1)", take="where(W > mean(W, 20), 0.03, 0.005)", days="where(W > mean(W, 20), 4, 12)")
KINDS = {"nights": NIGHTS, "kept": KEPT, "range": RANGE, "trend": TREND, "opens": OPENS, "next open": NEXT_OPEN, "next close": NEXT_CLOSE, "month end": MONTH_END, "parts": PARTS}


def done(asked: spec.Trade, cost: float = COST) -> trade.Run:
    return trade.run(asked, trade.bars(asked), cost)


def told(asked: spec.Trade, t: int, ahead: bool = False):
    """What an evening knows, or says of the next session besides."""
    own = trade.bars(asked, DAYS[t])
    found = trade.run(asked, own, COST)
    return trade.ahead(asked, own, found) if ahead else found


def test_a_night_is_bought_at_the_close_and_sold_at_the_next_open(funds):
    own, found = funds["A"], done(NIGHTS)
    nights = [t for t in range(len(DAYS) - 1) if DAYS[t].weekday() < 4]
    made = own["open"].to_numpy()[np.add(nights, 1)] / own["close"].to_numpy()[nights] * (1 - COST) ** 2
    assert found.trades["bought"].tolist() == [DAYS[t] for t in nights] and found.trades["sold"].tolist() == [DAYS[t + 1] for t in nights]
    assert (1 + found.trades["made"] / 100).to_numpy() == pytest.approx(made)
    assert found.worth.iloc[-1] == pytest.approx(made.prod() * (1 - COST)) and found.held == (trade.Held("A", DAYS[-1]),) and found.orders == (("sell", "A"),)


def test_one_that_opens_high_is_kept_until_an_open_that_does_not(funds):
    own = funds["A"]
    own["open"] = own["close"].shift().fillna(100.0)
    own.loc["2019-06-11", "open"], own.loc["2019-06-12", "open"] = own.loc["2019-06-10", "close"] * 1.02, own.loc["2019-06-11", "close"] * 1.03
    own.loc["2019-06-14", "open"] = own.loc["2019-06-13", "close"] * 1.05
    trades = done(KEPT).trades.set_index("bought")
    found = trades["sold"]
    assert found["2019-06-10"] == pd.Timestamp("2019-06-13") and pd.Timestamp("2019-06-11") not in found.index  # kept over two opens
    assert found["2019-06-13"] == pd.Timestamp("2019-06-14") and pd.Timestamp("2019-06-14") not in found.index  # kept through the Friday, sold at its close
    assert trades.loc["2019-06-13", "made"] == pytest.approx(100 * (own.loc["2019-06-14", "close"] / own.loc["2019-06-13", "close"] * (1 - COST) ** 2 - 1))


def test_the_weaker_of_two_low_closes_is_bought_and_held_to_a_high_one(funds):
    found, place = done(RANGE), pd.DataFrame({code: (own["close"] - own["low"]) / (own["high"] - own["low"]) for code, own in funds.items()})[["A", "B"]]
    assert len(found.trades) > 20 and set(found.trades["fund"]) == {"A", "B"}
    for one in found.trades.itertuples():
        assert place.loc[one.bought].idxmin() == one.fund and place.loc[one.bought, one.fund] < 0.2 < 0.8 < place.loc[one.sold, one.fund]
        assert (place.loc[one.bought:one.sold, one.fund].iloc[1:-1] <= 0.8).all()
        assert one.made == pytest.approx(100 * (funds[one.fund].loc[one.sold, "close"] / funds[one.fund].loc[one.bought, "close"] * (1 - COST) ** 2 - 1))
    assert (found.trades["bought"].iloc[1:].to_numpy() >= found.trades["sold"].iloc[:-1].to_numpy()).all()  # one at a time
    left = [funds[own.fund]["close"].iloc[-1] / funds[own.fund].loc[own.since, "close"] * (1 - COST) for own in found.held]
    assert found.worth.iloc[-1] == pytest.approx(np.prod([*(1 + found.trades["made"] / 100), *left]))


def test_an_order_for_the_next_open_waits_for_it(funds):
    found, own, level = done(TREND), funds["A"], funds["W"]["close"]
    over = (level > level.rolling(20).mean())[19:]
    first = over.index[over.to_numpy()][0]
    assert found.trades["bought"].iloc[0] == DAYS[DAYS.get_loc(first) + 1]
    for one in found.trades.itertuples():
        assert over[DAYS[DAYS.get_loc(one.bought) - 1]] and not over[DAYS[DAYS.get_loc(one.sold) - 1]]
        assert one.made == pytest.approx(100 * (own.loc[one.sold, "open"] / own.loc[one.bought, "open"] * (1 - COST) ** 2 - 1))
    seen = set()
    for t in range(len(DAYS) - 60, len(DAYS)):
        now = told(TREND, t)
        seen.add(now.orders)
        assert now.orders == ((("sell", "A"),) if now.held and not over.iloc[t - 19] else (("buy", "A"),) if not now.held and over.iloc[t - 19] else ())
    assert len(seen) == 3


def test_an_open_over_what_new_york_explains_is_bought_and_sold_at_that_close(funds):
    level, wanted = funds["SP"]["close"], []
    night = (level.shift(1) / level.shift(2) - 1).to_numpy()  # New York closes after Seoul: its close of the day before is the last one known at an open
    gaps = {code: (funds[code]["open"] / funds[code]["close"].shift() - 1).to_numpy() for code in "AB"}

    def over(code: str, t: int) -> float:
        """By how many standard deviations it opened over the line through the 60 sessions before, fitted anew."""
        x, y = night[t - 60:t], gaps[code][t - 60:t]
        slope, start = np.polyfit(x, y, 1)
        return (gaps[code][t] - start - slope * night[t]) / (y - start - slope * x).std(ddof=1)
    for t in range(62, len(DAYS)):
        by, code = max((over(code, t), code) for code in "AB")
        if by > 0.5:
            wanted.append((code, DAYS[t], DAYS[t], 100 * (funds[code]["close"].iloc[t] / funds[code]["open"].iloc[t] * (1 - COST) ** 2 - 1)))
    found = done(OPENS)
    assert len(wanted) > 100 and {code for code, *_ in wanted} == {"A", "B"} and found.held == found.orders == ()
    assert [tuple(row) for row in found.trades.iloc[:, :3].to_numpy()] == [row[:3] for row in wanted] and found.trades["made"].to_numpy() == pytest.approx([row[3] for row in wanted])
    assert found.worth.iloc[-1] == pytest.approx((1 + found.trades["made"] / 100).prod())


def test_what_is_told_of_an_open_the_evening_before_buys_what_the_rule_buys(funds):
    """As the page and the bot do it: it opens `usual` % + `per` x the S&P 500 as a rule, and is bought when it opens more than `edge` over that."""
    level, trades, bought = funds["SP"]["close"], done(OPENS).trades.set_index("bought")["fund"], 0
    for t in range(200, 260):
        night, by = 100 * (level.iloc[t] / level.iloc[t - 1] - 1), {}
        for one in told(OPENS, t, ahead=True)["opens"]:
            own = funds[one["fund"]]
            by[one["fund"]] = (100 * (own["open"].iloc[t + 1] / own["close"].iloc[t] - 1) - one["usual"] - one["per"] * night) / one["edge"]
        best = max(by, key=by.get)
        assert trades.get(DAYS[t + 1]) == (best if by[best] > 1 else None)
        bought += by[best] > 1
    assert 10 < bought < 50


@pytest.mark.parametrize("asked", [NEXT_OPEN, NEXT_CLOSE])
def test_the_first_test_that_holds_says_what_is_held_from_the_next_open_or_close(funds, asked):
    level, ends = funds["W"]["close"], pd.Series(DAYS, DAYS).dt.isocalendar()
    move = level.diff()
    strength = 100 - 100 / (1 + move.clip(lower=0).ewm(alpha=1 / 5, adjust=False).mean() / (-move.clip(upper=0)).ewm(alpha=1 / 5, adjust=False).mean())
    week = level.groupby([ends["year"], ends["week"]]).transform("last").where(DAYS.weekday == 4).dropna()  # Friday's, but for the week that is still running
    turn = week.diff()
    weekly = (100 - 100 / (1 + turn.clip(lower=0).ewm(alpha=1 / 5, adjust=False).mean() / (-turn.clip(upper=0)).ewm(alpha=1 / 5, adjust=False).mean())).reindex(DAYS).ffill()
    month = level / level.groupby(DAYS.to_period("M")).last().shift().reindex(DAYS.to_period("M")).to_numpy() - 1
    over = level > level.rolling(20).mean()
    wanted = np.select([over & (strength > 70), over, (weekly < 50) & (month < 0)], ["", "A", "B"], "")
    value, had, line = 1.0, "", []
    for t in range(len(DAYS)):
        now = wanted[t - 1] if t else ""
        price = lambda code, when, day: funds[code][when].iloc[day]  # noqa: E731
        if asked.late:
            value *= (price(had, "open", t) / price(had, "close", t - 1) if had else 1) * (1 - COST) ** ((now != had) * (bool(now) + bool(had))) * (price(now, "close", t) / price(now, "open", t) if now else 1)
        else:
            value *= (price(had, "close", t) / price(had, "close", t - 1) if had else 1) * (1 - COST) ** ((now != had) * (bool(now) + bool(had)))
        had = now
        line.append(value)
    found = done(asked)
    assert len(found.trades) > 30 and set(found.trades["fund"]) == {"A", "B"}
    assert found.worth.to_numpy()[60:] / found.worth.iloc[59] == pytest.approx(np.array(line)[60:] / line[59])  # until there are five weeks to go by, nothing is known of the last test


@pytest.mark.parametrize("asked", [NEXT_OPEN, NEXT_CLOSE, MONTH_END, TREND])
def test_what_is_ordered_on_an_evening_is_done_on_the_next_session(funds, asked):
    seen = set()
    for t in range(150, 260):
        now, after = told(asked, t), told(asked, t + 1)
        seen.add(tuple(side for side, _ in now.orders))
        holds = next((fund for side, fund in now.orders if side == "buy"), None) if now.orders else now.held[0].fund if now.held else None
        assert [own.fund for own in after.held] == ([holds] if holds else []), DAYS[t]
        assert not now.orders or not after.held or after.held[0].since == DAYS[t + 1]
    assert seen >= {(), ("buy",), ("sell",)} and (asked in (TREND, MONTH_END) or ("sell", "buy") in seen)


def test_a_part_is_bought_and_sold_on_the_terms_of_the_day_before(funds):
    funds["A"] = pd.DataFrame({name: [100.0, 100, 102, 103, 120, 121, 119, 118] for name in ("open", "high", "low", "close")}, DAYS[:8])
    found = done(plan(parts=2, limit="close * 1.05", take="0.03", days="2"), cost=0.0)
    # Half of the money at 100 and the other half at 102. The first is sold at 103, 3% over its price; at 120 the second, and nothing is bought 16% higher.
    # Then half at 121 and the other half at 119: how much is ordered goes by the worth of the evening before.
    bank = 0.515 + 0.5 * 120 / 102
    assert found.worth.tolist() == pytest.approx([1, 1, 0.5 + 0.5 * 1.02, 0.515 + 0.5 * 103 / 102, bank, bank, bank / 2 * (1 + 119 / 121), bank / 2 * (118 / 121 + 118 / 119)])
    assert [tuple(row) for row in found.trades[["bought", "sold"]].to_numpy()] == [(DAYS[1], DAYS[3]), (DAYS[2], DAYS[4]), (DAYS[5], DAYS[7])]  # the third after two sessions, at a loss
    assert found.trades["made"].to_numpy() == pytest.approx([3, 100 * (120 / 102 - 1), 100 * (118 / 121 - 1)])
    assert found.held == (trade.Held("A", DAYS[6], 3.0, DAYS[8]),)


def test_the_orders_for_parts_are_known_before_the_session(funds):
    """As the page and the bot do it: a part that is free is bought up to a price, each other one sold from a price on or on its day."""
    close, sold, bought = funds["A"]["close"], done(PARTS).trades, 0
    for t in range(150, 260):
        now, after, price = told(PARTS, t), told(PARTS, t + 1), close.iloc[t + 1]
        known = told(PARTS, t, ahead=True)["parts"]
        stays = [own for own in now.held if price < close[own.since] * (1 + own.take / 100) and own.until > DAYS[t + 1]]
        new = [DAYS[t + 1]] if len(now.held) < PARTS.parts and price <= close.iloc[t] * (1 + known["limit"] / 100) else []
        assert [own.since for own in after.held] == [*(own.since for own in stays), *new], DAYS[t]
        assert not new or (after.held[-1].take, after.held[-1].until) == (known["take"], DAYS[t + 1] + known["days"] * pd.offsets.BDay())
        bought += len(new)
    assert bought > 30 and len(sold) > 100 and max(((sold["bought"] <= day) & (sold["sold"] > day)).sum() for day in DAYS) == PARTS.parts


def test_nothing_is_traded_before_all_of_its_funds_are_listed(funds):
    funds["B"] = funds["B"].iloc[100:]
    for asked in (RANGE, OPENS, NEXT_OPEN, MONTH_END):
        found = done(asked)
        assert found.worth.index[0] == DAYS[100] and found.trades["bought"].min() >= DAYS[100] and found.worth.iloc[0] <= 1


def test_the_sessions_left_in_a_month_are_those_of_the_calendar(funds):
    left = trade.bars(NIGHTS).fields["left"][:, 0]
    assert left[DAYS.get_loc("2020-11-30")] == 0 and left[DAYS.get_loc("2020-11-23")] == 5 and left[-1] == 1  # the 31st is still to come
    for t in range(300, 330):
        assert trade.bars(NIGHTS, DAYS[t]).fields["left"][:, 0].tolist() == left[: t + 1].tolist()


@pytest.mark.parametrize("asked", KINDS.values(), ids=KINDS)
def test_nothing_that_comes_later_changes_what_was(funds, asked):
    whole = done(asked)
    for t in (30, 111, 222):
        early = told(asked, t)
        assert early.worth.to_numpy() == pytest.approx(whole.worth.iloc[: t + 1].to_numpy(), rel=1e-12)
        assert early.trades.to_dict("records") == whole.trades.iloc[: len(early.trades)].to_dict("records")


def test_a_fund_without_a_price_is_neither_bought_nor_sold(funds):
    funds["A"].loc["2019-06-12"] = np.nan
    found = done(NIGHTS)
    sold = found.trades.set_index("bought")["sold"]
    assert sold["2019-06-11"] == pd.Timestamp("2019-06-13") and pd.Timestamp("2019-06-12") not in sold.index and np.isfinite(found.worth).all()


def test_an_evening_without_a_price_it_needs_is_not_told(funds):
    funds["B"].drop(DAYS[-1], inplace=True)
    assert trade.bars(RANGE, DAYS[-2]).days[-1] == DAYS[-2] and trade.bars(RANGE).days[-1] == DAYS[-1]
    with pytest.raises(RuntimeError, match="no prices of B on 2020-12-30"):
        trade.bars(RANGE, DAYS[-1])
    funds["SP"].drop(DAYS[-3:], inplace=True)  # an evening in Seoul goes by New York's close of the day before
    with pytest.raises(RuntimeError, match="no S&P 500 of 2020-12-28"):
        trade.bars(OPENS, DAYS[-2])
    assert trade.bars(OPENS, DAYS[-3]).days[-1] == DAYS[-3]


def test_the_page_knows_the_next_orders_from_the_tests_themselves():
    traded = {s.key: s.trade for s in spec.shown() if s.trade}
    assert traded and all(own.hold or own.parts or any(trade.limits(own)[name] for name in ("weekdays", "range", "average", "surprise")) for own in traded.values()), "say it on the page in another way: apps/web/lib/trade.ts"
    nothing = {"weekdays": [], "range": None, "keep": None, "average": None, "surprise": None}
    for asked, known in ((plan("weekday < 5", "open", keep="gap > 0.015"), {"weekdays": [1, 2, 3, 4], "keep": 0.015}), (plan("place < 0.1", "place > 0.9"), {"range": [0.1, 0.9]}),
                         (plan("(weekday > 2) & (gap > 0)", "open"), {}), (TREND, {"average": 20}), (OPENS, {"surprise": (60, 0.5)}), (NEXT_CLOSE, {}), (PARTS, {})):
        assert trade.limits(asked) == {**nothing, **known}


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
    assert len(state["trades"]) == board.TRADES and state["trades"][0]["sold"] >= state["trades"][-1]["sold"] and set(state) == {"as_of", "held", "orders", "trades"} and state["as_of"] == f"{DAYS[-20]:%Y-%m-%d}"
    lake.GOLD_LINES.write_text(json.dumps({"KR": {"dates": [], "lines": {"newtrade-kr": []}}}), encoding="utf-8")
    past.keep(one)  # the same again changes nothing
    monkeypatch.setitem(funds, "A", quotes(9))
    with pytest.raises(ValueError, match="would change what has been shown"):
        past.keep(one)


def test_what_a_file_cannot_ask_for_is_refused(one, tmp_path):
    both, day = 'buy = "place < 0.2"\nsell = "place > 0.8"\n', 'buy = "gap > 0"\nsell = "close"\n'
    parts, line = 'parts = 7\nlimit = "close"\ntake = "0.1"\ndays = "5"\n', '[[trade.hold]]\nwhen = "A > B"\nown = "A 가"\nsay = "test"\n'
    bare = FILE.replace('funds = { KR = ["A 가", "B 나"] }\nalso = { KR = ["B 나"] }\n', "")
    for text, why in ((FILE + both + "stop = 0.1\n", "stop"), (FILE + both + 'at = "noon"\n', "at"), (FILE.replace("[trade]", '[signal]\nscore = "close"\n[trade]') + both, "trade"),
                      (FILE + 'buy = "gap > 0"\n', "needs sell"), (FILE + day + 'at = "open"\n', "has no `at`"), (FILE + day + 'keep = "gap > 0.1"\n', "only a night has `keep`"),
                      (FILE + parts, "one fund"), (FILE.replace(', "B 나"] }\nalso', '] }\nalso') + parts.replace("7", "1"), "over 1"), (FILE + parts.replace('days = "5"\n', ""), "needs days"),
                      (bare + line, "`at` is open or next close"), (FILE + 'at = "open"\n' + line, "does not go with `hold`"), (bare + 'at = "open"\n' + line.replace('say = "test"\n', ""), "`when` and `say`")):
        (tmp_path / "newtrade.toml").write_text(text, encoding="utf-8")
        with pytest.raises(spec.SpecError, match=why):
            spec.load("newtrade-kr").trade
    with pytest.raises(spec.SpecError, match="no plan for shares"):
        one.plan()


def test_every_kind_of_file_becomes_the_plan_it_describes(one, tmp_path):
    bare = FILE.replace('funds = { KR = ["A 가", "B 나"] }\nalso = { KR = ["B 나"] }\n', "")
    for text, wanted in ((bare + 'at = "next close"\n[[trade.hold]]\nwhen = "A > B"\nown = "A 가"\nsay = "test"\n[[trade.hold]]\nwhen = "A < B"\nsay = "test"\n', plan(hold=(("A > B", "A"), ("A < B", "")), waits=True)),
                         (FILE.replace(', "B 나"] }\nalso', '] }\nalso') + 'parts = 7\nlimit = "close * 1.05"\ntake = "0.1"\ndays = "5"\n', plan(parts=7, limit="close * 1.05", take="0.1", days="5")),
                         (FILE + 'buy = "gap > 0"\nsell = "close"\n', plan("gap > 0", "close", ("A", "B")))):
        (tmp_path / "newtrade.toml").write_text(text, encoding="utf-8")
        assert spec.load("newtrade-kr").trade == wanted


def test_the_rules_of_its_page_are_filled_from_the_file(one, tmp_path):
    (tmp_path / "newtrade.toml").write_text(FILE.replace('buy = "test"', 'buy = "{watch} 200일선 위"') + 'buy = "watched > mean(watched, 200)"\nsell = "watched < mean(watched, 200)"\nwatch = { KR = "W 지수" }\nat = "open"\n', encoding="utf-8")
    told = dict(site.rules(spec.load("newtrade-kr"), {}, {"costs": [[0.015, 41.3], [0.05, 27.2], [0.1, -9.3]]}))
    assert told["매매 대상"] == "가, 나" and told["매수"] == "지수 200일선 위"
    assert told["비용"] == "주문할 때마다 수수료 0.015%를 뺐습니다. 수수료가 0.05%면 2020년부터의 연평균 수익률이 41.3%에서 27.2%로, 0.1%면 -9.3%로 낮아집니다."
    assert "시가" in told["주문"] and "종가" not in told["주문"] and "예상 체결가" not in told["주문"]
    (tmp_path / "newtrade.toml").write_text(FILE + 'buy = "gap > 0"\nsell = "close"\n', encoding="utf-8")
    assert all(word in dict(site.rules(spec.load("newtrade-kr"), {}, {"costs": [[0.015, 41.3], [0.05, 27.2]]}))["주문"] for word in ("시가", "예상 체결가", "종가"))


def test_a_mix_over_both_countries_stands_on_the_days_of_seoul(tmp_path, monkeypatch):
    monkeypatch.setattr(spec, "FOLDER", tmp_path)
    for name, universe in (("one", ["KR"]), ("two", ["US"])):
        (tmp_path / f"{name}.toml").write_text(FILE.replace('universe = ["KR"]', f"universe = {json.dumps(universe)}").replace("KR = ", f"{universe[0]} = ") + 'buy = "place < 0.2"\nsell = "place > 0.8"\n', encoding="utf-8")
    (tmp_path / "both.toml").write_text('name = "섞은 매매"\nsource = "test"\nidea = "test"\nuniverse = "ALL"\n[show]\nfamily = "mix"\nby = "test"\n[mix]\nof = ["one-kr", "two-us"]\nby = "all"\n', encoding="utf-8")
    seoul, york = pd.DatetimeIndex(["2019-12-31", "2020-01-02", "2020-01-03", "2020-01-06"]), pd.DatetimeIndex(["2019-12-31", "2020-01-02", "2020-01-06"])
    tables = {"KR": pd.DataFrame({"one-kr": [100.0, 110, 110, 121]}, seoul), "US": pd.DataFrame({"two-us": [100.0, 100, 90]}, york)}
    lines, chosen = board.across(tables, pd.DataFrame(), {})
    assert lines["both"].tolist() == [100, 105, 105, 105.5] and lines["both"].index.equals(seoul)  # no session in New York on the third: its last value stands
    assert chosen["both"]["months"] == [{"month": "2020-01", "held": ["one-kr", "two-us"]}]
    del tables["US"]["two-us"]
    assert board.across(tables, pd.DataFrame(), {}) == ({}, {})  # without one of them it is not shown


def test_figures_in_won_follow_the_dollar(monkeypatch):
    days = pd.DatetimeIndex(["2019-12-30", "2020-01-02", "2020-01-03"])
    monkeypatch.setattr(history, "load_usdkrw", lambda: pd.Series([1000.0, 1100.0, 1100.0], days))
    level, on = pd.Series([1.0, 1.0, 2.0], days), pd.DatetimeIndex(["2019-12-31", "2020-01-02", "2020-01-03"])
    assert history.in_won(level, "US", on).tolist() == [100, 110, 220] and history.in_won(level, "KR", on).tolist() == [100, 100, 200]
