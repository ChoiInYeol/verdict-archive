"""strategies.json: every strategy on the board with its figures, its rules and what it holds, and how the two markets stand.
strategy-lines.json: the daily line of each beside the indexes and the ETFs that can be bought instead.

Both are made of what verdict/factory/board.py wrote, so a new file in strategies/ comes out here by itself. The shares a strategy buys pay
dividends that nobody has counted, so on the board the index is without them too; an ETF is with what it hands out, whether it is held or traded.
"""
from __future__ import annotations

import numpy as np
import pandas as pd

from verdict.backtest.config import SIM_START
from verdict.factory import mix, spec, trade
from verdict.factory.board import MARKETS, before
from verdict.factory.followed import FOLLOWED
from verdict.site.catalog import BENCHMARKS, COUNTRIES, FAMILIES, MARKET_STATES, ORDERS, POOLS, STRATEGIES, TAXES
from verdict.site.page import num

EARLY = "2023-12-31"  # both followed strategies are told before and after the end of 2023
SPANS = {"m1": 1, "m3": 3, "m6": 6, "y1": 12}  # months back from the last close
RHYTHM = {"weekly": "매주", "monthly": "매월"}
LEAST = 12  # months in a state, to ask whether what was best in the first half of them was so in the second


def measure(line: pd.Series) -> dict:
    """A line in the figures of the table: returns to the last close, by the year and at worst, all in %."""
    last, start = line.index[-1], line.index[0]

    def grown(since: pd.Timestamp, to: pd.Timestamp = last, yearly: bool = False) -> float | None:
        if since < start:
            return None
        begun, ended = line[:since].index[-1], line[:to].index[-1]  # a year is counted from close to close, as on the other pages
        return num(100 * ((line[ended] / line[begun]) ** (365.25 / (ended - begun).days if yearly else 1) - 1), 1)
    years = range(start.year + 1, last.year + 1)
    return {"returns": {**{name: grown(last - pd.DateOffset(months=months)) for name, months in SPANS.items()}, "ytd": grown(pd.Timestamp(last.year - 1, 12, 31))},
            "cagr": grown(start, yearly=True), "early": grown(start, pd.Timestamp(EARLY), yearly=True), "late": grown(pd.Timestamp(EARLY), yearly=True),
            "mdd": num(100 * (line / line.cummax() - 1).min(), 1), "now": num(100 * (line.iloc[-1] / line.max() - 1), 1),
            "years": [grown(pd.Timestamp(year - 1, 12, 31), min(last, pd.Timestamp(year, 12, 31))) for year in years]}


def months_of(line: pd.Series, past: dict | None = None) -> pd.Series:
    """What each month brought, in logs, those before 2020 among them if they are known. The month that is still running is left out."""
    own = mix.monthly(line, before(past))
    return own.iloc[:-1] if line.index[-1] < line.index[-1] + pd.offsets.BMonthEnd(0) else own


def by_state(own: pd.Series, index: pd.Series, state: pd.Series) -> list[dict]:
    """In the months that began with the market in each state: how many there were, what one brought on average, and in how many it was
    more than the index."""
    both = pd.concat([own, index], axis=1, join="inner")
    place = state.reindex(both.index)
    out = []
    for key in MARKET_STATES:
        here = both[place == key]
        mean = [num(100 * np.expm1(value), 1) for value in here.mean()] if len(here) else [None, None]
        out.append({"months": len(here), "mean": mean[0], "index": mean[1], "ahead": int((here.iloc[:, 0] > here.iloc[:, 1]).sum())})
    return out


def lasting(months: dict[str, dict[str, pd.Series]], states: dict[str, pd.Series]) -> dict:
    """Of the three strategies that did best in a state of a market in the first half of its months: how many were in the better half of
    all strategies in the second, and how many of them would be by chance?"""
    of, kept, chance = 0, 0, 0.0
    for market, own in months.items():
        table = pd.DataFrame(own)
        for key in MARKET_STATES:
            here = table[(states[market].reindex(table.index) == key).to_numpy()].dropna(thresh=len(own) // 2)
            half = len(here) // 2
            if len(here) < LEAST:
                continue
            best, later = here.iloc[:half].mean().nlargest(3).index, here.iloc[half:].mean()
            better = later > later.median()
            of, kept, chance = of + len(best), kept + int(better[best].sum()), chance + len(best) * better.sum() / later.notna().sum()
    return {"of": of, "kept": kept, "chance": round(chance)}


def rules(s: spec.Spec, names: dict[str, str], past: dict | None = None) -> list[list[str]]:
    show, where = s.show, s.doc["universe"]
    if s.trade:
        (rate, best), (dear, less), *dearer = past["costs"]
        at = {"open", "close"} if s.trade.sell in ("open", "close") else {"open"} if s.trade.late else {"close"}
        at |= {"if open"} if s.trade.sell == "close" or s.trade.keep else set()  # the open itself says whether it trades there
        return [["매매 대상", ", ".join(name for _, name in s.funds())], *([what, show[of].format(watch=s.watch and s.watch[1])] for what, of in (("매수", "buy"), ("매도", "sell"))),
                ["비용", f"주문할 때마다 수수료 {rate:g}%를 뺐습니다. 수수료가 {dear:g}%면 {SIM_START.year}년부터의 연평균 수익률이 {best:.1f}%에서 {less:.1f}%로" + "".join(f", {own:g}%면 {cagr:.1f}%로" for own, cagr in dearer) + " 낮아집니다."],
                ["주문", " ".join(text for when, text in ORDERS[where].items() if when in at)],
                ["세금", TAXES[where]]]
    if s.mix:
        return [["투자 대상", ", ".join(names[key] for key in s.mix["of"])], ["선택 기준", show["by"]], ["비중", f"{s.mix['pick']}개 전략에 같은 금액씩"],
                ["리밸런싱", "매월 첫 거래일에 같은 금액으로 다시 맞춤" if s.mix["by"] == "all" else "매월 마지막 거래일까지의 성적으로 다음 달에 보유할 전략을 다시 선택"]]
    plan = s.plan()
    if (plan.filters or plan.market or plan.when or any((plan.exits.stop, plan.exits.take, plan.exits.trail, plan.exits.longest))) and "but" not in show:
        raise ValueError(f"{s.key}: [show] but has to say in words what its filters, its market rule and its exits do")
    return [["매수 후보", f"그날의 {POOLS[where]}"], ["순위", show["by"]], *([["조건", show["but"]]] if "but" in show else []),
            ["보유", f"{plan.hold}종목을 같은 금액씩"], ["리밸런싱", f"{RHYTHM[plan.rebalance]} 마지막 거래일 종가로 순위를 매기고 다음 거래일 시가에 매매"],
            ["매도", f"순위가 {plan.stays}위 밖으로 밀리면 리밸런싱일에 매도"]]


def kind_of(s: spec.Spec, followed: object = None) -> str:
    return "followed" if followed else "mix" if s.mix else "trade" if s.trade else "factor"


def sold(own: dict) -> dict | None:
    """What was sold since 2020 as traders count it."""
    if not own["won"] or own["won"] == own["scored"]:
        return None
    rate, payoff = own["won"] / own["scored"], own["avg_gain_pct"] / -own["avg_loss_pct"]
    return {"trades": own["scored"], "win_pct": round(100 * rate), "payoff": num(payoff, 2), "tpi": num(rate * (1 + payoff), 2)}


def traded(s: spec.Spec, past: dict, now: dict) -> dict:
    """What a reader needs to do as one that trades funds does: which funds, when it buys and sells or at what price, and what it holds, orders
    and did last; and what the same rule made on other funds. A fund goes by its code."""
    plan, known = s.trade, trade.limits(s.trade)
    return {"funds": [{"market": plan.market, "ticker": code, "name": name} for code, name in s.funds()], "sells": "open" if plan.sell == "open" else "close", "late": "open" if plan.late else "close" if plan.waits else None,
            "weekdays": known["weekdays"], "range": known["range"], "keep": known["keep"] and num(100 * known["keep"], 2), "average": known["average"] and {"name": s.watch[1], "days": known["average"], "gap": num(now["gap"], 1)},
            "opens": now.get("opens"), "parts": now.get("parts") and {"of": plan.parts, **now["parts"]},
            "lines": [{"say": line["say"], "fund": fund or None, "now": i == now["line"]} for i, (line, (_, fund)) in enumerate(zip(s.doc["trade"]["hold"], plan.hold))] if plan.hold else None,
            **{name: now[name] for name in ("as_of", "held", "orders", "trades")}, "also": [{name: own[name] for name in ("name", "cagr", "mdd", "held_cagr", "held_mdd")} for own in past["also"]], "until": past["dates"][-1]}


def build_strategies(board: dict, lines: dict, pasts: dict[str, dict], nav: dict, names: dict[tuple[str, str], str]) -> tuple[dict, dict]:
    table = {market: pd.DataFrame(own["lines"], pd.to_datetime(own["dates"]), dtype=float) for market, own in lines.items()}
    days = pd.DatetimeIndex(sorted(set().union(*(own.index for own in table.values()))))
    told = pd.DataFrame({**nav["strategies"], **nav["benchmarks"]}, pd.to_datetime(nav["dates"]), dtype=float)
    told = told.reindex(told.index.union(days)).ffill().bfill().loc[days]  # its first evening is a day later than the board's
    told = 100 * told / told.iloc[0]
    index = {market: months_of(own[MARKETS[market]]) for market, own in table.items()}
    states = {market: pd.Series(own["months"]["keys"], pd.period_range(own["months"]["from"], periods=len(own["months"]["keys"]), freq="M")) for market, own in board["states"].items()}

    def share(code: str) -> dict:
        market, ticker = code.split("_", 1)
        return {"market": market, "ticker": ticker, "name": names.get((market, ticker)) or board["names"].get(code) or ticker}
    def home_of(s: spec.Spec) -> str:
        """The country whose lines, state and index it stands among: Korea where it holds some of both."""
        return next(iter(MARKETS)) if s.doc["universe"] == spec.BOTH else s.doc["universe"]
    def beside_of(s: spec.Spec) -> str | None:
        """The line of the ETF that can be bought instead, if there is one."""
        return line if s.fund and (line := f"fund:{s.fund[0]}") in table[s.doc["universe"]] else None
    out, months, titles = [], {market: {} for market in table}, {}
    followed = {one.file: one for one in FOLLOWED}
    for s in spec.shown():
        titles[s.key] = STRATEGIES[followed[s.key].key] if s.key in followed else " ".join(filter(None, (COUNTRIES.get(s.doc["universe"]), s.doc["name"])))
    there = {s.key for s in spec.shown() if s.key in followed or s.key in table[home_of(s)] and (not s.trade or s.key in pasts)}  # a new one comes with the next night
    shown = sorted((s for s in spec.shown() if s.key in there and (not s.mix or there.issuperset(s.mix["of"]))), key=lambda s: ("follow" not in s.doc, list(FAMILIES).index(s.show["family"])))
    for s in shown:
        one, market = followed.get(s.key), s.doc["universe"]
        beside = one.markets[0] if one else home_of(s)
        line = told[one.key] if one else table[beside][s.key]
        past, held, parts = pasts.get(s.key), board["strategies"].get(s.key), board["mixes"].get(s.key)
        if past and "made" not in s.doc:  # a rule made after a look at these months was in front in them by choice
            months[market][s.key] = months_of(line, past)
        fund = {"code": s.fund[0], "name": s.fund[1], **measure(table[market][instead])} if (instead := beside_of(s)) else None
        out.append({
            "key": one.key if one else s.key, "name": titles[s.key] if one else s.doc["name"], "title": titles[s.key], "kind": kind_of(s, one),
            "market": "ALL" if market == spec.BOTH or one and len(one.markets) > 1 else beside, "beside": beside, "family": s.show["family"], "idea": s.doc["idea"], "source": s.doc["source"], "made": s.doc.get("made"), "tried": s.doc.get("tried"),
            **measure(line), "states": by_state(months_of(line), index[beside], states[beside]), "fund": fund,
            "rules": None if one else rules(s, titles, past), "turnover": past and past["turnover"], "sold": past and sold(past["sold"]),
            "holding": held and {"decided": held["decided"], "next": held["next"], "held": [{**share(own["share"]), "since": own["since"]} for own in held["held"]],
                                 **{name: [share(code) for code in held[name]] for name in ("came", "left", "waiting")}},
            "mix": parts, "trade": traded(s, past, board["trades"][s.key]) if s.trade else None,
        })
    markets = []
    for market, own in board["states"].items():
        name = MARKETS[market]
        markets.append({"key": market, "name": COUNTRIES[market], "as_of": board["as_of"][market], "index": {"key": name, "name": BENCHMARKS[name], **measure(table[market][name])},
                        "state": own["now"], "since": own["since"], "gap": own["gap"], "months": [int((states[market].reindex(index[market].index) == key).sum()) for key in MARKET_STATES]})
    page = {"as_of": max(board["as_of"].values()), "since": f"{days[0]:%Y-%m-%d}", "years": list(range(days[0].year + 1, days[-1].year + 1)), "markets": markets,
            "states": [{"key": key, "name": name, "note": note} for key, (name, note) in MARKET_STATES.items()],
            "families": [{"key": key, "name": name, "note": note} for key, (name, note) in FAMILIES.items() if any(s["family"] == key for s in out)],
            "lasting": lasting(months, states), "strategies": out}
    drawn = [*({"key": one.key, "name": STRATEGIES[one.key], "kind": "followed", "values": told[one.key]} for one in FOLLOWED),
             *({"key": s.key, "name": titles[s.key], "kind": kind_of(s), "values": table[home_of(s)][s.key]} for s in shown if s.key not in followed),
             *({"key": key, "name": BENCHMARKS[key], "kind": "index", "values": told[key]} for key in nav["benchmarks"]),
             *({"key": f"{MARKETS[market]}:price", "name": f"{BENCHMARKS[MARKETS[market]]} (배당 제외)", "kind": "index", "values": own[MARKETS[market]]} for market, own in table.items()),
             *{instead: {"key": instead, "name": s.fund[1], "kind": "fund", "values": table[s.doc["universe"]][instead]} for s in shown if (instead := beside_of(s))}.values()]
    return page, {"as_of": page["as_of"], "dates": [f"{day:%Y-%m-%d}" for day in days],
                  "lines": [{**line, "values": [num(v) for v in line["values"].reindex(days).ffill()]} for line in drawn]}
