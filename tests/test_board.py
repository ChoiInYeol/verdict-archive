"""Every strategy on the board: a file is enough, a past is kept once, a decision is written once, and nothing looks ahead."""
import dataclasses
import datetime as dt
import json
import shutil
import urllib.error

import numpy as np
import pandas as pd
import pytest

from verdict import lake
from verdict.backtest import costs
from verdict.factory import board, live, mix, past, spec, tonight, track, trade, windows
from verdict.factory.expr import Formulas
from verdict.market import accounts, members, naver
from verdict.portfolio import universe
from verdict.prices.calendars import month_end, month_ended
from verdict.site import strategies as site
from verdict.site.catalog import FAMILIES

NEW = '''
name = "새 전략"
source = "test"
idea = "test"
universe = ["KR", "US"]

[show]
family = "momentum"
by = "지난달 수익률이 높은 순서"

[signal]
score = "change(close, 21)"

[portfolio]
hold = 5
keep = 2.0
'''
MIXED = '''
name = "섞은 전략"
source = "test"
idea = "test"
universe = ["KR"]
[show]
family = "mix"
by = "test"
[mix]
of = ["newone"]
by = "all"
'''


@pytest.fixture
def files(tmp_path, monkeypatch):
    """The strategies as they are, and one more file."""
    folder = tmp_path / "strategies"
    shutil.copytree(spec.FOLDER, folder)
    (folder / "newone.toml").write_text(NEW, encoding="utf-8")
    monkeypatch.setattr(spec, "FOLDER", folder)
    for name in ("GOLD_PASTS", "GOLD_DECISIONS"):
        monkeypatch.setattr(lake, name, tmp_path / name)
    return folder


def test_a_file_makes_a_strategy_of_each_list_it_names(files):
    keys = [s.key for s in spec.shown()]
    assert {"newone-kr", "newone-us"} <= set(keys) and len(keys) == len(set(keys))
    new = spec.load("newone-kr")
    assert (new.plan().universe, new.plan().hold, new.plan().stays) == ("KR", 5, 10)
    assert ["순위", "지난달 수익률이 높은 순서"] in site.rules(new, {}) and ["매도", "순위가 10위 밖으로 밀리면 리밸런싱일에 매도"] in site.rules(new, {})
    with pytest.raises(spec.SpecError, match="name one of them"):
        spec.load("newone")


def test_what_filters_do_is_said_in_words(files):
    (files / "newone.toml").write_text(NEW + '\n[filters]\nup = "close > mean(close, 50)"\n', encoding="utf-8")
    with pytest.raises(ValueError, match="in words"):
        site.rules(spec.load("newone-kr"), {})


def test_every_strategy_on_the_board_has_a_family_and_the_past_of_its_present_rule():
    for s in spec.shown():
        assert s.show["family"] in FAMILIES, s.key
        if not s.mix and "follow" not in s.doc:
            found = past.kept(s)
            assert found, f"uv run va factory past {s.key}"
            assert found["dates"][0] == f"{board.BEGIN:%Y-%m-%d}" and found["values"][0] == 100 and len(found["dates"]) == len(found["values"])
            assert found["costs"] and (found["also"] or s.trade.hold) if s.trade else set(found["since"]) == set(found["decisions"][-1]["shares"])  # a table of conditions names its funds itself


def test_what_cannot_be_followed_every_night_is_refused(files):
    for text, why in ((NEW.replace("hold = 5", "hold = 3"), "private prices"), ('rebalance = "daily"' + NEW, "between two decisions"),
                      (NEW + 'parked = "index"\n', "between two decisions"), (NEW + 'parked = "allweather"\n', "is cash")):
        (files / "newone.toml").write_text(text, encoding="utf-8")
        with pytest.raises(ValueError, match=why):
            past.run(spec.load("newone-kr"))


def test_another_rule_has_another_mark(files, monkeypatch):
    before = {s.key: s.rule for s in spec.shown()}
    monkeypatch.setattr(spec, "Plan", dataclasses.make_dataclass("Plan", [("borrowed", float, 0.0)], bases=(spec.Plan,), frozen=True))
    assert {s.key: s.rule for s in spec.shown()} == before  # what the engine learns to do later changes no rule that does not ask for it
    (files / "newone.toml").write_text(NEW.replace("hold = 5", "hold = 6"), encoding="utf-8")
    after = {s.key: s.rule for s in spec.shown()}
    assert {key for key in before if before[key] != after[key]} == {"newone-kr", "newone-us"}


# ── a month's decision ───────────────────────────────────────────────────────

DAYS = pd.bdate_range("2025-09-01", "2026-12-30")


def evening(seed: int = 3) -> live.Quotes:
    """Forty shares that wander, all of them members."""
    close = 100 * np.exp(np.random.default_rng(seed).normal(0.0005, 0.02, (len(DAYS), 40)).cumsum(axis=0))
    whole = np.ones(close.shape, bool)
    return live.Quotes(DAYS, [f"KR_{i:03}" for i in range(40)], {"close": close, "home": np.tile(close.mean(axis=1)[:, None], (1, 40))}, whole, close, close, ~whole, [(np.arange(len(DAYS)), np.arange(40))])


@pytest.fixture
def one(files):
    """The new strategy, put on the board in the middle of November 2026: its past is what the same choice would have brought."""
    shown, quotes, known = board.Shown(spec.load("newone-kr")), evening(), []
    for day in ("2026-08-31", "2026-09-30", "2026-10-30"):
        known.append({"day": day, "shares": list(live.decide(shown.plan, quotes.until(dt.date.fromisoformat(day)), set(known[-1]["shares"]) if known else set()).shares)})
    grown = track.follow(shown, [{"as_of": own["day"], "parts": {0: {"after": 0, **own}}} for own in known], quotes.until(dt.date(2026, 11, 13)))
    values = (100 * grown / grown.iloc[0]).round(2)
    kept = {"rule": shown.spec.rule, "panel": "test", "before": None, "dates": [f"{day:%Y-%m-%d}" for day in values.index], "values": values.tolist(), "turnover": 1, "sold": {},
            "decisions": known, "since": {share: next(own["day"] for own in known if share in own["shares"]) for share in known[-1]["shares"]}}
    lake.GOLD_PASTS.mkdir(parents=True)
    (lake.GOLD_PASTS / "newone-kr.json").write_text(json.dumps(kept), encoding="utf-8")
    return shown


NIGHT = dt.datetime(2026, 11, 30, 12, tzinfo=dt.timezone.utc)


def test_a_month_is_decided_once_and_never_again(one):
    quotes = evening()
    assert board.decide(one, quotes.until(dt.date(2026, 11, 27)), NIGHT) == one.past["decisions"] and not one.log.exists()  # not due yet
    known = board.decide(one, quotes.until(dt.date(2026, 11, 30)), NIGHT)
    assert known[-1]["day"] == "2026-11-30" and len(known[-1]["shares"]) == 5 and len(one.log.read_text(encoding="utf-8").splitlines()) == 1
    assert board.decide(one, evening(seed=8), NIGHT)[-2]["day"] == "2026-11-30"  # other prices, a month later: what was written stands
    assert [json.loads(line)["day"] for line in one.log.read_text(encoding="utf-8").splitlines()] == ["2026-11-30", "2026-12-30"]
    assert board.decide(one, evening(seed=9), NIGHT)[:4] == known


def test_what_another_rule_chose_is_not_its_own(one):
    one.log.parent.mkdir(parents=True)
    one.log.write_text(json.dumps({"day": "2026-11-30", "recorded_at": NIGHT.isoformat(), "rule": "another", "shares": ["KR_001"]}) + "\n", encoding="utf-8")
    known = board.decide(one, evening().until(dt.date(2026, 11, 30)), NIGHT)
    assert len(known[-1]["shares"]) == 5 and len(one.log.read_text(encoding="utf-8").splitlines()) == 2


def test_nothing_is_decided_while_the_day_is_not_there(one, capsys):
    quotes = evening().until(dt.date(2026, 11, 30))
    lacking = live.replace(quotes, member=np.vstack([quotes.member[:-1], np.arange(40) < 0]))
    assert board.decide(one, lacking, NIGHT) == one.past["decisions"] and "too few members" in capsys.readouterr().out and not one.log.exists()


def test_what_it_holds_is_told_with_the_day_it_came(one):
    quotes = evening().until(dt.date(2026, 12, 15))
    known = board.decide(one, quotes, NIGHT)
    own, before = board.holding(one, known, quotes), one.past["since"]
    assert [h["share"] for h in own["held"]] == known[-1]["shares"] and own["next"] == "2026-12-30"
    assert all(h["since"] == before.get(h["share"], "2026-11-30") for h in own["held"])
    assert set(own["came"]) == set(known[-1]["shares"]) - set(known[-2]["shares"]) and set(own["left"]) == set(known[-2]["shares"]) - set(known[-1]["shares"])
    assert own["came"] and len(own["waiting"]) == board.WAITING and not set(own["waiting"]) & set(known[-1]["shares"])


def test_its_line_goes_on_from_the_past_and_what_was_shown_stays(one):
    quotes = evening()
    until = lambda day: quotes.until(dt.date.fromisoformat(day))  # noqa: E731
    known = board.decide(one, until("2026-12-15"), NIGHT)
    first = board.line(one, known, until("2026-12-15"), pd.Series(dtype=float))
    kept = pd.Series(one.past["values"], pd.to_datetime(one.past["dates"]))
    assert first[: kept.index[-1]].equals(kept) and first.index[-1] == pd.Timestamp("2026-12-15")
    whole = track.follow(one, [{"as_of": own["day"], "parts": {0: {"after": 0, **own}}} for own in known], quotes)
    later = board.line(one, known, until("2026-12-24"), first)
    assert later[:"2026-12-14"].equals(first[:"2026-12-14"])
    assert (later / whole[later.index]).dropna().to_numpy() == pytest.approx(100 / whole.iloc[0], rel=5e-4)


def test_a_past_that_is_told_is_not_run_again(one, monkeypatch):
    again = {**one.past, "values": [value + 1 for value in one.past["values"]]}
    monkeypatch.setattr(past, "run", lambda _: again)
    past.keep(one.spec)  # nothing goes on from it yet
    board.decide(board.Shown(one.spec), evening().until(dt.date(2026, 11, 30)), NIGHT)
    monkeypatch.setattr(past, "run", lambda _: one.past)
    with pytest.raises(ValueError, match="would change what has been shown"):
        past.keep(one.spec)


def test_one_without_a_past_or_a_fund_without_quotes_holds_up_no_other(one, files, monkeypatch, capsys):
    (files / "newone.toml").write_text(NEW.replace('[show]', '[show]\nfund = { KR = "111111 ETF" }'), encoding="utf-8")  # what is shown beside it is no part of its rule
    close = pd.Series(2500 * np.exp(np.random.default_rng(1).normal(0, 0.01, 2100).cumsum()), pd.bdate_range(end="2026-12-24", periods=2100))
    monkeypatch.setattr(tonight, "quotes", lambda market: evening().until(dt.date(2026, 12, 24)))
    monkeypatch.setattr(tonight, "LEVEL", {"KR": lambda: close})
    monkeypatch.setattr(board, "fetch_yahoo_index", lambda ticker, name: (_ for _ in ()).throw(RuntimeError(f"benchmark {name} is stale")))
    table, held, trades, mixes, states = board.evening("KR", NIGHT, pd.DataFrame(), {})
    assert list(table) == ["KOSPI", "newone-kr"] and list(held) == ["newone-kr"] and trades == mixes == {} and states["now"] in windows.STATES
    said = capsys.readouterr().out
    assert "va factory past high-52w-kr" in said and "benchmark 111111 is stale" in said


@pytest.fixture
def nights(one, files, monkeypatch):
    """Evenings with one that trades a fund and a mix that holds it: `on(day)` with the private database up to `day` and, unless that was later, the last finished close."""
    for path in files.glob("*.toml"):
        if path.stem not in ("newone", "us-top3", "dual-momentum", "overnight"):
            path.unlink()
    (files / "mixed.toml").write_text(MIXED.replace('["newone"]', '["newone", "overnight"]'), encoding="utf-8")
    days = pd.bdate_range("2019-06-03", "2026-12-24")
    level = pd.Series(2500 * np.exp(np.random.default_rng(1).normal(0, 0.01, len(days)).cumsum()), days)
    whole = pd.DataFrame({name: level for name in ("open", "high", "low", "close")})
    monkeypatch.setattr(board, "fetch_yahoo_index", lambda ticker, name: level)
    monkeypatch.setattr(trade, "fund_bars", lambda ticker, name: whole)
    past.keep(spec.load("overnight-kr"))

    def on(day: str, shown=pd.DataFrame(), told={}, closed: str | None = None, prices: str | None = None):  # noqa: B006
        monkeypatch.setattr(trade, "fund_bars", lambda ticker, name: whole[:prices])
        monkeypatch.setattr(tonight, "quotes", lambda market: evening().until(dt.date.fromisoformat(day)))
        monkeypatch.setattr(tonight, "LEVEL", {"KR": lambda: level[:closed or day]})
        table, _, trades, *_ = board.evening("KR", NIGHT, shown, told)
        return table, trades
    return on


def test_the_orders_of_one_that_trades_funds_do_not_wait_for_the_private_database(nights):
    before, _ = nights("2026-12-21")
    table, trades = nights("2026-12-21", closed="2026-12-22")  # the evening's update: the database will have this close in the night
    assert trades["overnight-kr"]["as_of"] == trades["overnight-kr"]["held"][0]["since"] == "2026-12-22"
    pd.testing.assert_frame_equal(table, before)  # the lines end on one day, so that they can be compared
    (ahead, _), (there, _) = nights("2026-12-23", table, trades), nights("2026-12-23", before, nights("2026-12-21")[1])
    pd.testing.assert_frame_equal(ahead, there)


def test_one_that_trades_funds_without_a_price_stays_as_it_was_and_holds_up_no_other(nights, capsys):
    before, told = nights("2026-12-21")
    assert told["overnight-kr"]["as_of"] == "2026-12-21"
    table, trades = before, told
    for day in ("2026-12-22", "2026-12-23"):  # no prices of these two
        table, trades = nights(day, table, trades, prices="2026-12-21")
        assert trades == told and table["overnight-kr"].iloc[-1] == before["overnight-kr"].iloc[-1] and table["newone-kr"].index[-1] == pd.Timestamp(day)
        assert f"overnight-kr stays as it was on 2026-12-21: no prices of 122630 on {day}" in capsys.readouterr().out
    with pytest.raises(RuntimeError, match="no prices of 122630"):
        nights("2026-12-23", prices="2026-12-21")  # nothing that could be shown in its place
    # Everything is there again, and the days it missed count, also in what holds it.
    (late, trades), (there, _) = nights("2026-12-24", table, trades), nights("2026-12-24", before, told)
    assert trades["overnight-kr"]["as_of"] == "2026-12-24" and late.iloc[-5:].to_numpy() == pytest.approx(there.iloc[-5:].to_numpy(), abs=0.02)


def test_whether_the_leaders_of_a_market_stay_in_front_is_told_beside_chance():
    months, rng = pd.period_range("2010-01", periods=96, freq="M"), np.random.default_rng(2)
    state = pd.Series(np.resize([key for key in windows.STATES for _ in range(3)], 96), months)
    own = {f"s{i}": pd.Series(i / 100 + rng.normal(0, 1e-4, 96), months) for i in range(9)}
    assert site.lasting({"KR": own}, {"KR": state}) == {"of": 12, "kept": 12, "chance": 5}  # four of nine are above the middle one
    turned = {key: values * np.where(np.arange(96) < 48, 1, -1) for key, values in own.items()}
    assert site.lasting({"KR": turned}, {"KR": state})["kept"] == 0


def test_a_mix_tells_on_the_last_evening_of_a_month_what_it_holds_in_the_next(one, files, monkeypatch):
    for path in files.glob("*.toml"):
        if path.stem not in ("newone", "us-top3", "dual-momentum"):
            path.unlink()
    (files / "mixed.toml").write_text(MIXED, encoding="utf-8")
    close = pd.Series(2500 * np.exp(np.random.default_rng(1).normal(0, 0.01, 2200).cumsum()), pd.bdate_range(end="2026-12-30", periods=2200))
    monkeypatch.setattr(tonight, "LEVEL", {"KR": lambda: close})
    for day, last in (("2026-12-29", "2026-12"), ("2026-12-30", "2027-01")):
        monkeypatch.setattr(tonight, "quotes", lambda market, day=day: evening().until(dt.date.fromisoformat(day)))
        table, _, _, mixes, states = board.evening("KR", NIGHT, pd.DataFrame(), {})
        assert mixes["mixed-kr"]["months"][-1]["month"] == last and pd.Period(states["months"]["from"]) + len(states["months"]["keys"]) - 1 == pd.Period(last)
        assert table["mixed-kr"].index[-1] == pd.Timestamp(day)


def test_a_new_file_waits_for_its_first_night(files):
    kept = {name: json.loads(path.read_text(encoding="utf-8")) for name, path in (("board", lake.GOLD_BOARD), ("lines", lake.GOLD_LINES), ("nav", lake.GOLD_NAV))}
    fund = next(s.fund[0] for s in spec.shown() if s.fund and s.doc["universe"] == "US")
    del kept["lines"]["US"]["lines"][f"fund:{fund}"]
    page, lines = site.build_strategies(kept["board"], kept["lines"], {}, kept["nav"], {})
    told = {s["key"]: s for s in page["strategies"]}
    trades = {s.key for s in spec.shown() if s.trade}  # they have no past here either, and what is made of them none
    assert "newone-kr" not in told and "value-kr" in told and len(told) == len([s for s in spec.shown() if not s.trade and not (s.mix and trades & set(s.mix["of"]))]) - 2
    assert f"fund:{fund}" not in {line["key"] for line in lines["lines"]} and all(not s["fund"] or s["fund"]["code"] != fund for s in told.values())


# ── strategies of strategies ─────────────────────────────────────────────────

def test_a_mix_knows_only_the_months_before():
    span, rng = pd.period_range("2018-01", "2026-12", freq="M"), np.random.default_rng(1)
    months = pd.DataFrame(rng.normal(0.01, 0.05, (len(span), 5)), span, list("abcde"))
    state = pd.Series(rng.choice(windows.STATES, len(span)), span)
    for month in span[24::7]:
        other = months.copy()
        other.loc[month:] = rng.normal(0, 0.3, other.loc[month:].shape)
        for by in spec.MIXED:
            now = mix.choose(months, state, month, by, 3)
            assert now == mix.choose(other, state, month, by, 3) and len(now) == (5 if by == "all" else 3)
    year = months[:"2023-05"].iloc[-12:].sum()
    assert mix.choose(months, state, pd.Period("2023-06"), "year", 1) == [year.idxmax()]
    alike = months[:"2023-05"][(state[:"2023-05"] == state["2023-06"]).to_numpy()]
    assert mix.choose(months, state, pd.Period("2023-06"), "state", 1) == [alike.mean().idxmax()]


def test_a_mix_is_worth_its_parts_less_the_change():
    days = pd.DatetimeIndex([pd.Timestamp("2019-12-31"), *pd.bdate_range("2020-01-01", "2020-03-31")])
    lines = pd.DataFrame({"a": np.linspace(100, 130, len(days)), "b": np.linspace(100, 90, len(days))}, days)
    span = pd.period_range("2018-01", "2020-03", freq="M")
    months = pd.DataFrame({"a": 0.0, "b": 0.0}, span)
    months.loc["2019-06", "b"], months.loc["2020-01", "a"] = 0.01, 0.05
    line, held = mix.follow(lines, months, pd.Series("up", span), "year", 1)
    assert held == {"2020-01": ["b"], "2020-02": ["a"], "2020-03": ["a"]}
    january, end = lines[:"2020-01-31"].iloc[-1], lines.iloc[-1]
    assert line.iloc[-1] == pytest.approx(january["b"] * (1 - costs.BASE.sell - costs.BASE.buy) * end["a"] / january["a"])
    both, _ = mix.follow(lines, months, pd.Series("up", span), "all", 2)
    assert both["2020-01-31"] == pytest.approx(january.mean())


def test_a_state_of_the_market_is_the_same_by_day_and_by_month():
    days = pd.bdate_range("2019-01-01", "2024-12-31")
    close = pd.Series(100 * np.exp(np.random.default_rng(2).normal(0.0003, 0.011, len(days)).cumsum()), days)
    months = pd.period_range("2020-01", "2024-12", freq="M")
    daily = windows.standing(close)
    assert [daily[:month.start_time - pd.Timedelta(days=1)].iloc[-1] for month in months] == windows.states(close, months).tolist() and daily.nunique() == 4


def test_new_york_ends_its_months_by_itself():
    assert (month_end(dt.date(2026, 12, 1)), month_end(dt.date(2026, 12, 1), market="US")) == (dt.date(2026, 12, 30), dt.date(2026, 12, 31))
    assert (month_ended(dt.date(2026, 12, 30)), month_ended(dt.date(2026, 12, 30), market="US")) == (dt.date(2026, 12, 30), dt.date(2026, 11, 30))


# ── what companies earned and own ────────────────────────────────────────────

def told(tag: str, *rows, unit: str = "USD", family: str = "us-gaap") -> dict:
    facts = [{"accn": f"{filed}{i}", "end": end, "val": value, "filed": filed, "form": form, **({"start": start} if start else {})} for i, (start, end, value, filed, form) in enumerate(rows)]
    return {family: {tag: {"units": {unit: facts}}}}


def test_a_figure_counts_as_it_was_first_filed():
    whole = {"us-gaap": {**told("NetIncomeLoss", ("2022-01-01", "2022-03-31", 11, "2025-04-30", "10-Q"))["us-gaap"],
                         **told("NetIncomeLossAvailableToCommonStockholdersBasic", ("2022-01-01", "2022-03-31", 13, "2022-05-20", "DEF 14A"))["us-gaap"],
                         **told("ProfitLoss", ("2022-01-01", "2022-03-31", 10, "2022-04-28", "10-Q"), ("2022-01-01", "2022-03-31", 12, "2023-04-28", "10-Q"))["us-gaap"]}}
    first = accounts._first([whole], [("us-gaap", tag) for tag in accounts.PROFIT], flow=True)
    assert first[["val", "filed"]].values.tolist() == [[10, pd.Timestamp("2022-04-28")]]  # not the tag it was given three years later, nor the proxy statement's


def test_a_number_of_shares_that_was_typed_wrongly_gives_way():
    front = [(None, f"2022-0{m}-20", value, f"2022-0{m}-28", "10-Q") for m, value in ((1, 200e6), (4, 201e3), (7, 202e9), (9, 260e6))]
    average = [(f"2022-0{m}-01", f"2022-0{m}-19", 199e6, f"2022-0{m}-28", "10-Q") for m in (1, 4, 7)]
    foreign = [(None, "2022-08-20", 800e6, "2022-08-28", "20-F")]
    facts = {"dei": told("EntityCommonStockSharesOutstanding", *front, *foreign, unit="shares", family="dei")["dei"], **told("WeightedAverageNumberOfDilutedSharesOutstanding", *average, unit="shares")}
    found = accounts.counted([facts])
    assert found["count"].tolist() == [200e6, 199e6, 199e6, 260e6]  # in thousands, a thousand times too many, and a real rise


def test_a_foreign_company_has_accounts_but_no_number_of_shares():
    year = [(f"{y}-01-01", f"{y}-12-31", y, f"{y + 1}-03-20", "20-F") for y in (2020, 2021)]
    facts = {"us-gaap": {**told("NetIncomeLoss", *year)["us-gaap"], **told("StockholdersEquity", *((None, *own[1:]) for own in year))["us-gaap"]}}
    known = accounts.quarters([facts])
    assert known[["earnings", "equity"]].values.tolist() == [[2020, 2020], [2021, 2021]] and known["count"].isna().all()


def test_a_company_that_does_not_answer_stops_no_other(capsys):
    body = json.dumps({"facts": {"us-gaap": {**told("NetIncomeLoss", ("2025-01-01", "2025-12-31", 5, "2026-02-20", "10-K"))["us-gaap"], **told("StockholdersEquity", (None, "2025-12-31", 9, "2026-02-20", "10-K"))["us-gaap"]}}}).encode()
    asked = []

    def ask(cik: int) -> bytes | None:
        asked.append(cik)
        if cik == 2:
            raise OSError("no answer")
        if cik == 4:
            raise urllib.error.HTTPError("", 403, "forbidden", None, None)
        return body if cik != 3 else None
    known = accounts._filed({f"US_{n}": [n] for n in (1, 2, 3, 5)}, ask)
    assert known["share"].tolist() == ["US_1", "US_5"] and "1 of 4 American companies gave no answer" in capsys.readouterr().out
    asked.clear()
    accounts._filed({f"US_{n}": [4] for n in range(50)}, ask)
    assert len(asked) <= 3  # once it says no, it is left alone
    asked.clear()
    accounts._filed({f"US_{n}": [2] for n in range(50)}, ask)
    assert len(asked) <= accounts.QUIET + 1  # and nobody waits for one that is not there
    asked.clear()
    accounts._filed({f"US_{n}": [n % 2 + 1] for n in range(50)}, ask)
    assert len(asked) == 50  # but one here and there stops nothing


def test_what_is_filed_on_a_day_is_known_from_the_next_one():
    days = pd.bdate_range("2026-01-05", periods=6)
    table = pd.DataFrame({"share": "US_A", "end": pd.to_datetime(["2025-09-30", "2025-12-31"]), "filed": [days[0], days[3]], "earnings": [1.0, 2.0], "equity": [5.0, 6.0]})
    known = accounts.on(table, days, ["US_A", "US_B"])
    assert np.nan_to_num(known["earnings"][:, 0]).tolist() == [0, 1, 1, 1, 2, 2] and np.isnan(known["equity"][:, 1]).all()


# ── the page model ───────────────────────────────────────────────────────────

def test_a_line_in_the_figures_of_the_table():
    days = pd.DatetimeIndex([pd.Timestamp("2019-12-31"), *pd.bdate_range("2020-01-01", "2026-12-24")])
    line = pd.Series(100 * 1.1 ** ((days - days[0]).days / 365.25), days)
    line[pd.Timestamp("2022-06-01")] *= 0.7
    own = site.measure(line)
    assert (own["cagr"], own["early"], own["late"], own["now"]) == (10.0, 10.0, 10.0, 0.0) and own["mdd"] == pytest.approx(-30, abs=0.1)
    assert len(own["years"]) == 7 and own["years"][0] == 10.0 and own["returns"]["y1"] == pytest.approx(10, abs=0.1) and own["returns"]["ytd"] == own["years"][-1]


def test_a_state_is_told_by_whole_months_beside_the_index():
    span = pd.period_range("2020-01", "2020-06", freq="M")
    own, index = pd.Series(np.log1p([0.1, 0.1, -0.1, 0.0, 0.2, 0.2]), span), pd.Series(np.log1p([0.0, 0.2, 0.0, 0.0, 0.1, 0.1]), span)
    up, down = pd.Series(["up", "up", "down", "down", "up", "turned_up"], span), 0
    told = dict(zip(site.MARKET_STATES, site.by_state(own, index, up)))
    assert told["up"] == {"months": 3, "mean": round(100 * ((1.1 * 1.1 * 1.2) ** (1 / 3) - 1), 1), "index": round(100 * ((1.2 * 1.1) ** (1 / 3) - 1), 1), "ahead": 2}
    assert told["down"]["ahead"] == down and told["turned_down"] == {"months": 0, "mean": None, "index": None, "ahead": 0}
    line = pd.Series([100.0, 110.0, 121.0, 130.0], pd.to_datetime(["2019-12-31", "2020-01-31", "2020-02-28", "2020-03-10"]))
    assert site.months_of(line).index.tolist() == [pd.Period("2020-01"), pd.Period("2020-02")]  # March is still running


def test_a_held_share_that_the_database_has_lost_keeps_its_prices(tmp_path, monkeypatch):
    days, listed = pd.bdate_range("2026-10-01", "2026-12-24"), ["000001", "000002"]
    bars = pd.concat({ticker: pd.DataFrame({"open": 10.0, "high": 10.0, "low": 10.0, "close": 10.0, "volume": 5.0}, days) for ticker in listed}, names=["ticker", "date"]).swaplevel().sort_index()
    left = {days[0]: {"KR_000001", "KR_000002", "KR_000003", "KR_000004"}, days[-9]: {"KR_000001", "KR_000002"}}
    monkeypatch.setattr(naver, "recent_daily", lambda market: bars)
    monkeypatch.setattr(members, "known", lambda: True)
    monkeypatch.setattr(members, "lists", lambda index: left)
    monkeypatch.setattr(tonight, "LEVEL", {"KR": lambda: pd.Series(3000.0, days)})
    monkeypatch.setattr(tonight, "_korean", lambda names, close: {})
    monkeypatch.setattr("verdict.prices.indices.load_usdkrw", lambda: pd.Series(1400.0, days))
    monkeypatch.setattr(lake, "GOLD_BOARD", tmp_path / "board.json")
    monkeypatch.setattr(lake, "SILVER_PRICES", tmp_path)
    assert universe.dropped() == set()
    lake.GOLD_BOARD.write_text(json.dumps({"strategies": {"small-kr": {"held": [{"share": "KR_000001"}, {"share": "KR_000003"}]}}}), encoding="utf-8")
    assert universe.dropped() == {("KR", "000003")}  # what the evening's batch fetches as well
    pd.DataFrame({"open": 20.0, "high": 22.0, "low": 19.0, "close": np.arange(20.0, 20.0 + len(days)), "volume": 7.0}, days).rename_axis("date").to_csv(tmp_path / "KR_000003.csv")
    quotes = tonight.quotes("KR")
    assert quotes.won[:, quotes.shares.index("KR_000003")].tolist() == np.arange(20.0, 20.0 + len(days)).tolist()
    assert np.isnan(quotes.won[:, quotes.shares.index("KR_000004")]).all() and not quotes.member[-1, quotes.shares.index("KR_000003")]


def test_the_formulas_of_the_files_run_on_the_nightly_fields():
    quotes = evening()
    fields = quotes.fields | {name: np.tile(np.arange(1.0, 41.0), (len(DAYS), 1)) for name in ("high", "low", "open", "volume", "value", "cap", "earnings", "equity", "index", "in_index")}
    for s in spec.shown():
        if not s.mix and not s.trade and "follow" not in s.doc:
            score = Formulas(fields, quotes.member, sessions=quotes.sessions)(s.plan().score)
            assert np.isfinite(np.broadcast_to(score, quotes.member.shape)[-1]).all(), s.key
