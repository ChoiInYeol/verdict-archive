"""A strategy as a file. strategies/*.toml say what to buy, when and how much; nothing about them lives in code.

    name = "12개월 모멘텀"
    source = "Jegadeesh & Titman (1993)"
    idea = "지난 1년 많이 오른 종목이 다음 달에도 오른다"
    universe = "KOSPI200"                     # REPORTS, KOSPI200, KOSDAQ150, KR and US (both indexes of a country), POOL (all four and the reports).
                                              # A list of them makes one strategy of each: momentum-kr and momentum-us
    rebalance = "monthly"                     # daily, weekly, monthly, quarterly
    made = "2026-12-23"                       # only for a rule thought of after seeing results: its past is no evidence, only
                                              # the days after this one are
    tried = 1400                              # about how many settings were looked at before it was chosen, all of the same search; its page says so

    [show]                                    # on the board of strategies, on a page of its own, in the API and in the bot; a file without it is only studied
    family = "momentum"                       # one of FAMILIES in verdict/site/catalog.py
    by = "지난 1년 수익률이 높은 순서"             # what the shares are ranked by, for the table of rules on its page
    but = "적자인 회사는 사지 않음"                 # [filters], [market] and [exit] in words, if it has any
    fund = { KR = "275280 KODEX MSCI모멘텀", US = "MTUM" }   # an ETF of the same idea that can be bought instead, by the list: its code and its name

    [follow]                                  # one of those that the evening message and the bot tell every day (factory/followed.py)
    key = "top3"
    place = 1
    against = ["NASDAQ100", "SP500"]
    folder = "top3"

    [params]
    past = 252

    [words]                                   # a word [params] may take, and the formula it stands for
    target = "reached"

    [signal]
    score = "change(delay(close, 21), $past - 21)"   # the highest are bought

    [filters]                                 # every one that is on must hold
    trend = "close > mean(close, 200)"

    [market]                                  # shares only while this holds; the rest of the money is parked
    on = "index > mean(index, 200)"
    check = "rebalance"                       # or daily

    [portfolio]
    hold = 20
    size = 0.05                               # money per share; 1 / hold unless given
    keep = 1.0                                # a held share stays while it ranks within hold x keep; "always": until an exit
    weight = "equal"                          # or a formula: money in proportion to it
    parked = "cash"                           # cash, allweather, four, index
    reweight = true                           # equal parts again at every rebalance; "changes": only when it buys or sells a share

    [exit]                                    # between rebalances; leave out what is not used
    risk = "5 * atr(20) / close"              # 1R: the part of the price that a purchase puts at risk, a formula or a number. 1 unless given:
                                              # then stop and take are parts of the price paid, 0.08 for 8%
    stop = 1.0                                # sold 1R under the price paid
    stop_part = 0.5                           # only this part of it; the rest stays until the ranks or another exit sell it
    take = 4.0                                # sold 4R above the price paid
    take_part = 0.5
    even = true                               # what is left after that is sold once it closes under the price paid
    trail = 5.0                               # ATRs under the highest close since bought
    atr = 42                                  # or the distance as a formula: trail = 0.4 of atr = "max(close, 750)"
    when = "close < mean(close, 50)"
    days = 252
    refill = true                             # an empty place is filled at once
    cooldown = 21

    [search]                                  # what a sweep tries: a parameter, or any entry above by its path
    past = [126, 252]
    "filters.trend" = [true, false]           # on and off
    "market.on" = [false, "index > mean(index, 200)"]

    [limits]
    some = ["rs", "upside"]                   # parameters of a sweep of which at least one is not 0

A strategy that goes in and out of a few funds (factory/trade.py) has this in place of everything from [signal] on, and [show] says in
words when it buys and sells (buy, sell). All of its money is in one of the funds or in none:

    [trade]
    funds = { KR = ["122630 KODEX 레버리지"], US = ["TQQQ", "SOXL"] }   # by the country of `universe`: code and name
    buy = "place < $weak"                     # a test at each close; bought at that close
    sell = "place > $strong"                  # a test at each later close, sold at it; "open": at the next open. "close": `buy` is a test at
                                              # each open, of what is known by then; bought at that open and sold at the close of the same day
    keep = "gap > $gap"                       # with sell = "open": held to the close if this is so at the open, and longer if `buy` is so there
    rank = "-place"                           # of several that may be bought, the one where this is highest
    at = "open"                               # both orders go to the open after the close that decided, instead of to that close; "next close": to
                                              # the close after it
    watch = { US = "QQQ" }                    # a fund whose closes are the field `watched`; [show] may name it as {watch}
    also = { US = ["QQQ", "SMH"] }            # funds on which its page shows the same rule, so that a reader sees whether it is luck

Its fields are those of a day's bar, open high low close, and gap: the open over the close before, less 1; place: where the close lies between
the low, 0, and the high, 1; weekday: 1 is Monday; left: the sessions of the month that are still to come; night: in Korea, what the S&P 500 has
made since the last close. The name of an American fund stands for its closes: SPY > mean(SPY, 200).

One that is always in the fund that the state of the market asks for has a list in place of funds, buy and sell, and one country as its
`universe`. It is read from the top at each close, and the first test that holds is followed; `at` is then "open" or "next close":

    [[trade.hold]]
    when = "SPY < mean(SPY, 200) and rsi(TQQQ, 10) < 31"
    own = "TECL"                              # left out: no fund
    say = "S&P 500이 200일선 아래이고 TQQQ의 10일 RSI가 31 미만"

One that buys and sells a single fund in parts has these in place of buy and sell. At each close they give the orders for the next one:

    parts = 7                                 # equal parts of the money; one at most is bought at a close, where one was free before it
    limit = "close * 1.05"                    # bought if that close is not over this
    take = "0.025"                            # a part is sold at any later close that is at least so much over its price, as it was asked for
    days = "7"                                # when it was bought, and at the close of so many sessions later whatever it is

A strategy of strategies holds other files in equal parts and looks at them anew each month. It has this in place of everything from [params] on:

    [mix]
    of = ["momentum", "value"]                # files of the same lists; whole keys (value-kr) where `universe` is ALL, of both countries
    by = "year"                               # all: every one of them; year: the best of the last twelve months; state: the best of the
    pick = 3                                  # months that began with the market in its present state (factory/mix.py)
"""
from __future__ import annotations

import hashlib
import itertools
import re
import tomllib
from dataclasses import dataclass, fields, is_dataclass
from pathlib import Path

from verdict import lake
from verdict.factory.engine import Exits

FOLDER = lake.ROOT / "strategies"
SHARES = {"rebalance", "after", "words", "signal", "filters", "market", "portfolio", "exit", "search", "limits"}  # what only a file that ranks shares has
KNOWN = {"": {"name", "source", "idea", "note", "made", "tried", "universe", "show", "follow", "params", "mix", "trade"} | SHARES,
         "show": {"family", "by", "but", "fund", "buy", "sell"}, "follow": {"key", "place", "against", "folder"}, "mix": {"of", "by", "pick"}, "trade": {"funds", "buy", "sell", "keep", "rank", "at", "watch", "also", "hold", "parts", "limit", "take", "days"},
         "signal": {"score"}, "market": {"on", "check"}, "portfolio": {"hold", "size", "keep", "weight", "parked", "reweight"},
         "exit": {"risk", "stop", "stop_part", "take", "take_part", "even", "trail", "atr", "when", "days", "refill", "cooldown"}, "limits": {"some"}}
ALWAYS = 1e6  # times `hold`: more places than any list has, so that even a share without a rank stays
REBALANCE = ("daily", "weekly", "monthly", "quarterly")
MIXED = ("all", "year", "state")
BOTH = "ALL"  # the `universe` of a strategy of strategies that holds some of both countries
PARKED = ("cash", "allweather", "four", "index")
REWEIGHT = {False: 0, True: 1, "changes": 2}  # as factory/engine.py counts them


class SpecError(ValueError):
    pass


@dataclass(frozen=True)
class Plan:
    """One setting, every choice made."""
    universe: str
    score: str
    filters: tuple[str, ...]
    rebalance: str
    market: str | None
    check: str
    hold: int
    size: float
    keep: float
    weight: str | None
    parked: str
    reweight: int
    exits: Exits
    risk: float | str  # what the exits count in: a part of the price, or the formula for it
    atr: int | str
    when: str | None
    refill: bool
    after: tuple[int, ...] = (0,)  # equal parts of the money, each decided this many sessions after the period's end

    @property
    def stays(self) -> int:
        """A held share stays while its place is within this one."""
        return max(self.hold, round(self.hold * self.keep))

    @property
    def distance(self) -> str:
        """The formula `trail` is counted in."""
        return self.atr if isinstance(self.atr, str) else f"atr({self.atr})"


@dataclass(frozen=True)
class Trade:
    """What a strategy that goes in and out of funds does (factory/trade.py), every choice made."""
    market: str
    funds: tuple[str, ...]
    buy: str = ""
    sell: str = ""
    keep: str | None = None
    rank: str | None = None
    watch: str | None = None
    late: bool = False  # traded at the open after the close that decided
    waits: bool = False  # or at the close after it
    hold: tuple[tuple[str, str], ...] = ()  # tests from the top, and the fund that each asks for: "" for none
    parts: int = 0
    limit: str | None = None
    take: str | None = None
    days: str | None = None


def named(text: str) -> tuple[str, str]:
    """A fund as a file has it, "069500 KODEX 200": its code and its name, which for an American one is the code."""
    code, _, name = text.partition(" ")
    return code, name or code


@dataclass(frozen=True)
class Spec:
    key: str
    doc: dict

    @property
    def axes(self) -> dict[str, list]:
        return self.doc.get("search", {})

    @property
    def show(self) -> dict | None:
        return self.doc.get("show")

    @property
    def fund(self) -> tuple[str, str] | None:
        """The code and the name of the ETF that can be bought instead."""
        own = (self.show or {}).get("fund", {}).get(self.doc["universe"])
        return named(own) if own else None

    @property
    def mix(self) -> dict | None:
        """What a strategy of strategies holds, `of` by their keys on the same list."""
        own, where = self.doc.get("mix"), self.doc["universe"]
        return own and {"pick": len(own["of"]), **own, "of": [name if where == BOTH else f"{name}-{where.lower()}" for name in own["of"]]}

    @property
    def trade(self) -> Trade | None:
        own, where, params = self.doc.get("trade"), self.doc["universe"], self.doc.get("params", {})
        if own is None:
            return None
        tests = {name: _fill(own[name], params) for name in ("buy", "sell", "keep", "rank", "limit", "take", "days") if name in own}
        return Trade(where, tuple(code for code, _ in self.funds()), **tests, watch=self.watch and self.watch[0], late=own.get("at") == "open", waits=own.get("at") == "next close",
                     hold=tuple((_fill(line["when"], params), named(line.get("own", ""))[0]) for line in own.get("hold", [])), parts=own.get("parts", 0))

    @property
    def watch(self) -> tuple[str, str] | None:
        """Code and name of the fund that one that trades funds goes by."""
        own = self.doc["trade"].get("watch", {}).get(self.doc["universe"])
        return named(own) if own else None

    def funds(self, which: str = "funds") -> list[tuple[str, str]]:
        """Code and name of those it trades, or of those it is shown on as well (also)."""
        own = self.doc["trade"]
        listed = [line["own"] for line in own["hold"] if "own" in line] if which == "funds" and "hold" in own else own.get(which, {}).get(self.doc["universe"], [])
        return [named(text) for text in dict.fromkeys(listed)]

    @property
    def rule(self) -> str:
        """Another one when the file asks for other trades, and the same one when a plan learns to do something this file does not ask for."""
        def said(own) -> dict:
            return {f.name: said(value) if is_dataclass(value) else value for f in fields(own) if (value := getattr(own, f.name)) != f.default}
        return hashlib.sha256(repr(self.mix or said(self.trade or self.plan())).encode()).hexdigest()[:12]

    def grid(self) -> list[tuple[int, ...]]:
        """Every setting but those with all of [limits] some at 0."""
        some = self.doc.get("limits", {}).get("some", [])
        if unknown := set(some) - set(self.axes):
            raise SpecError(f"{self.key}: [limits] some names {', '.join(sorted(unknown))}, which [search] does not list")
        allowed = [k for k, path in enumerate(self.axes) if path in some]
        zero = [values.index(0) for path, values in self.axes.items() if path in some]
        return [at for at in itertools.product(*(range(len(v)) for v in self.axes.values())) if not some or [at[k] for k in allowed] != zero]

    def base(self) -> tuple[int, ...]:
        """Where the file itself stands on each axis; a value it does not search is an error in the file."""
        at = []
        for path, values in self.axes.items():
            now = get(self.doc, path)
            # In Python 1 == True, so a number and a switch are told apart by type as well.
            places = {(isinstance(v, bool), v): i for i, v in enumerate(values)}
            here = (False, now) if now is not None and not isinstance(now, bool) else (True, bool(now))
            if here not in places and now is not None:
                here = (True, True)
            if here not in places:
                raise SpecError(f"{self.key}: [search] {path} does not list the value in use, {now!r}")
            at.append(places[here])
        return tuple(at)

    def plan(self, at: tuple[int, ...] | None = None) -> Plan:
        if self.mix or self.trade:
            raise SpecError(f"{self.key} {'holds other strategies' if self.mix else 'trades funds'} and has no plan for shares")
        doc = {k: dict(v) if isinstance(v, dict) else v for k, v in self.doc.items() if k != "search"}
        for (path, values), i in zip(self.axes.items(), at if at is not None else self.base(), strict=True):
            put(doc, path, values[i])
        return _plan(self.key, doc)


def _where(path: str) -> tuple[str, str]:
    """The table an entry is in, "" for the file itself, and its name there."""
    if "." in path:
        table, name = path.split(".", 1)
        return table, name
    return "" if path == "rebalance" else "params", path


def get(doc: dict, path: str):
    table, name = _where(path)
    return (doc.get(table, {}) if table else doc).get(name)


def put(doc: dict, path: str, value) -> None:
    """False takes the entry away, true leaves it as written, anything else replaces it."""
    table, name = _where(path)
    here = doc.setdefault(table, {}) if table else doc
    if value is False and name != "refill" and name != "reweight":
        here.pop(name, None)
    elif value is not True or name in ("refill", "reweight"):
        here[name] = value


def _fill(text: str, params: dict) -> str:
    def put(found: re.Match) -> str:
        if found[1] not in params:
            raise SpecError(f"${found[1]} is not in [params]")
        return str(params[found[1]])
    text = re.sub(r"\$([a-z_][a-z0-9_]*)", put, text)
    # "$past - 21" becomes a plain number, so that it can be a window.
    return re.sub(r"(?<![\w.)\]])(\d+) ([-+]) (\d+)(?![\w.(])", lambda m: str(int(m[1]) + int(m[3]) * (1 if m[2] == "+" else -1)), text)


def _plan(key: str, doc: dict) -> Plan:
    values, signal, market, book, leave = (doc.get(t, {}) for t in ("params", "signal", "market", "portfolio", "exit"))
    params = {k: doc.get("words", {}).get(v, v) if isinstance(v, str) else v for k, v in values.items()}
    for table, names in KNOWN.items():
        extra = set(doc if table == "" else doc.get(table, {})) - names
        if extra:
            raise SpecError(f"{key}: unknown entry {', '.join(sorted(extra))} in {f'[{table}]' if table else 'the file'}")
    if "score" not in signal:
        raise SpecError(f"{key}: [signal] needs a score")
    rebalance, parked = doc.get("rebalance", "monthly"), book.get("parked", "cash")
    if rebalance not in REBALANCE or parked not in PARKED:
        raise SpecError(f"{key}: rebalance is one of {REBALANCE} and parked one of {PARKED}")
    after = tuple(doc.get("after", [0]))
    if list(after) != sorted({n for n in after if isinstance(n, int) and 0 <= n < 21}) or (after != (0,) and rebalance not in ("monthly", "quarterly")):
        raise SpecError(f"{key}: after lists different sessions from 0 to 20, first to last, for a monthly or quarterly rule")
    weight = book.get("weight", "equal")
    slow = rebalance in ("monthly", "quarterly", "weekly")
    if (again := book.get("reweight", slow)) not in REWEIGHT:
        raise SpecError(f"{key}: reweight is true, false or \"changes\"")
    exits = Exits(**{name: float(leave.get(name, usual)) for name, usual in Exits()._asdict().items() if name in ("stop", "stop_part", "take", "take_part", "trail")},
                  even=bool(leave.get("even")), longest=int(leave.get("days", 0)), cooldown=int(leave.get("cooldown", 0)))
    if not (0 < exits.stop_part <= 1 and 0 < exits.take_part <= 1) or exits.even and not (exits.take and exits.take_part < 1):
        raise SpecError(f"{key}: stop_part and take_part are above 0 and up to 1, and even needs a take that leaves a part")
    return Plan(
        universe=doc["universe"], score=_fill(signal["score"], params),
        filters=tuple(_fill(text, params) for text in doc.get("filters", {}).values()), rebalance=rebalance,
        market=_fill(market["on"], params) if market.get("on") else None, check=market.get("check", "rebalance"),
        hold=int(book.get("hold", 20)), size=float(book.get("size", 1 / int(book.get("hold", 20)))), keep=ALWAYS if book.get("keep") == "always" else float(book.get("keep", 1.0)), weight=None if weight == "equal" else _fill(weight, params), parked=parked,
        reweight=REWEIGHT[again], exits=exits, risk=_fill(leave["risk"], params) if isinstance(leave.get("risk"), str) else float(leave.get("risk", 1)),
        atr=_fill(leave["atr"], params) if isinstance(leave.get("atr"), str) else int(leave.get("atr", 42)),
        when=_fill(leave["when"], params) if leave.get("when") else None, refill=bool(leave.get("refill", rebalance == "daily")), after=after)


def _checked(spec: Spec) -> Spec:
    kind = next((name for name in ("mix", "trade") if name in spec.doc), None)
    if not kind:
        spec.plan()
        return spec
    if extra := set(spec.doc) - KNOWN[""] | set(spec.doc[kind]) - KNOWN[kind] | set(spec.doc.get("show", {})) - KNOWN["show"] | set(spec.doc) & (SHARES | ({"params", "trade"} if kind == "mix" else set())):
        raise SpecError(f"{spec.key}: {', '.join(sorted(extra))} has no place in a strategy with a [{kind}] table")
    if kind == "mix":
        if spec.mix.get("by") not in MIXED or not 0 < spec.mix["pick"] <= len(spec.mix["of"]):
            raise SpecError(f"{spec.key}: [mix] by is one of {MIXED}, and pick no more than there are in `of`")
        if spec.doc["universe"] == BOTH and spec.mix["by"] != "all":
            raise SpecError(f"{spec.key}: one that holds some of both countries holds all of them; their markets have no state in common")
    else:
        _check_trade(spec, spec.doc["trade"])
    return spec


def _check_trade(spec: Spec, own: dict) -> None:
    """That the file asks for one of the kinds of trading there are, and for all that this one needs."""
    kind, needs = next(((name, needs) for name, needs in (("hold", {"hold"}), ("parts", {"funds", "parts", "limit", "take", "days"})) if name in own), ("", {"funds", "buy", "sell"}))
    if lacking := needs - set(own) or not spec.funds() and {"funds"}:
        raise SpecError(f"{spec.key}: [trade] needs {', '.join(sorted(lacking))}")
    if extra := set(own) - needs - ({"at"} if kind == "hold" else {"also", "watch"} if kind else {"keep", "rank", "at", "watch", "also"}):
        raise SpecError(f"{spec.key}: {', '.join(sorted(extra))} does not go with `{kind or 'buy'}` in [trade]")
    if own.get("at", "close") not in (("open", "next close") if kind == "hold" else ("close", "open", "next close")):
        raise SpecError(f"{spec.key}: `at` is open or next close" + ("" if kind == "hold" else ", or close, which it is unless given"))
    if kind == "hold" and any({"when", "say"} - set(line) or set(line) - {"when", "own", "say"} for line in own["hold"]):
        raise SpecError(f"{spec.key}: a line of [[trade.hold]] has `when` and `say`, and `own` unless it asks for no fund")
    if kind == "parts" and not (isinstance(own["parts"], int) and own["parts"] > 1 and len(spec.funds()) == 1):
        raise SpecError(f"{spec.key}: parts is a whole number over 1, of the money in one fund")
    if spec.trade.sell in ("open", "close") and "at" in own or spec.trade.keep and spec.trade.sell != "open":
        raise SpecError(f"{spec.key}: what is held for a night or a day has no `at`, and only a night has `keep`")


def read(path: Path) -> list[Spec]:
    """The strategies of a file: one, or one for each list it names."""
    try:
        doc = tomllib.loads(path.read_text(encoding="utf-8"))
    except tomllib.TOMLDecodeError as problem:
        raise SpecError(f"{path.name}: {problem}") from None
    for need in ("name", "source", "universe", *(["signal"] if not {"mix", "trade"} & set(doc) else [])):
        if need not in doc:
            raise SpecError(f"{path.name}: {need} is missing")
    lists = doc["universe"]
    return [_checked(Spec(path.stem, doc))] if isinstance(lists, str) else [_checked(Spec(f"{path.stem}-{name.lower()}", {**doc, "universe": name})) for name in lists]


def load(key: str) -> Spec:
    """By its key, or by the path of a file that makes one strategy."""
    if key.endswith(".toml"):
        return read(Path(key))[0]
    path = FOLDER / f"{key}.toml"
    for spec in read(path if path.exists() else FOLDER / f"{key.rpartition('-')[0]}.toml"):
        if spec.key == key:
            return spec
    raise SpecError(f"{path.name} makes one strategy of each list; name one of them")


def _all() -> list[Spec]:
    return [spec for path in sorted(FOLDER.glob("*.toml")) for spec in read(path)]


def every() -> list[Spec]:
    """Those that trade shares by a plan of their own."""
    return [spec for spec in _all() if not spec.mix and not spec.trade]


def shown() -> list[Spec]:
    """Those on the board, those that trade funds and strategies of strategies among them."""
    return [spec for spec in _all() if spec.show]
