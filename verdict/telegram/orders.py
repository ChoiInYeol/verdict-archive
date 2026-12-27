"""The evening message: what each followed strategy trades next, with counts for one amount, and what it has made, as a picture with a
short caption, and more pictures for a long list.

Sent once for the newest closes and what was decided on them, when the evening refresh has published. Text replaces a picture
that cannot be drawn.

    uv run va orders --dry-run
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import os
from decimal import ROUND_HALF_UP, Decimal
from pathlib import Path
from zoneinfo import ZoneInfo

from verdict import lake
from verdict.factory.followed import FOLLOWED, Followed
from verdict.prices.calendars import market_close, market_open
from verdict.telegram.delivery import chunk, deliver, pictures, preview

KST = ZoneInfo("Asia/Seoul")
SITE = "https://verdict-archive.vercel.app"
TITLE = "오늘 매매"
EVENING = 16  # from this hour in Seoul the Korean close is in and both opens are ahead
# The words of the bot (apps/web/lib/telegram/words.ts, today.ts): Korean in the picture, and under it the short English of every trading
# screen, for a room of people who share no language.
TAG = {"top3": "TOP 3", "dual": "DUAL"}
NAME = {"top3": "상위 3종목", "dual": "듀얼 모멘텀"}
INDEX = {"KOSPI": "코스피", "SP500": "S&P 500", "NASDAQ100": "나스닥 100"}
PLACE = {"KR": "국내", "US": "미국"}
SIDES = (("sell", "SELL", "매도"), ("less", "TRIM", "비중 축소"), ("buy", "BUY", "매수"), ("more", "ADD", "비중 확대"), ("keep", "HOLD", "유지"))
HEADS = ["", "비중", "매매 후 수량", "금액"]
FUNDS, BACKTEST = "올웨더 ETF", "백테스트"
NO_TRADE, POSTPONED = ("NO TRADE", "매매 없음"), ("POSTPONED, HOLD", "리밸런싱 연기")  # under the picture, and in it
WAITED = "자료를 기다립니다. 그대로 보유하세요."
UNRANKED = "순위 자료를 기다리고 있습니다."
UNIT = 100_000_000  # what the shares are counted for; with a tenth of it up to half of them come to less than one. The bot does any other amount
FEW = 5  # so many shares are named in the caption, and without a trade in the picture
ROWS, MOST = 8, 26  # shares with their counts in the first picture, and in one that has nothing else: Telegram shrinks a high one until it is hard to read

Deals = list[tuple[str, str, dict]]  # when, under the picture and in it, and the trade


def day_text(day: str | dt.date) -> str:
    """12.28(월)"""
    day = dt.date.fromisoformat(day) if isinstance(day, str) else day
    return f"{day:%m.%d}({'월화수목금토일'[day.weekday()]})"


def _day_name(day: dt.date) -> str:
    """12.28 MON"""
    return f"{day:%m.%d} {('MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN')[day.weekday()]}"


def seen(value: float, step: str = "0.1") -> Decimal:
    """Rounded as the site does: half away from zero."""
    return Decimal(value).quantize(Decimal(step), ROUND_HALF_UP)


def pct_text(value: float | Decimal | None) -> str:
    """+68.7%, -7.6%, and 0.0% for what rounds to nothing."""
    return "–" if value is None else f"{seen(value):+,}%" if seen(value) else "0.0%"


def _weight(value: float) -> str:
    return f"{value:.0f}%" if float(value).is_integer() else f"{seen(value)}%"


def _name(share: dict) -> str:
    """An American share goes by its ticker, a Korean one by its name."""
    return share["ticker"] if share["market"] == "US" else share["name"]


def _deals(plan: dict, now: dt.datetime) -> Deals:
    """What there is to trade, market by market: 12.28 MON 23:30 KST, and 12.28(월) 23:30 매매. Once the market is open it says until when, and once the session
    is over that it was meant for, nothing."""
    out = []
    for trade in plan["trades"]:
        market, day = trade["market"], dt.date.fromisoformat(trade["day"])
        opens, closes = (at(day, market).astimezone(KST) for at in (market_open, market_close))
        if now < closes:
            when, seen = (f"{_day_name(opens.date())} {opens:%H:%M}", f"{day_text(opens.date())} {opens:%H:%M}") if now < opens else (f"UNTIL {closes:%H:%M}", f"{closes:%H:%M}까지")
            out.append((f"{f'{market} ' if plan['trend'] else ''}{when} KST", f"{f'{PLACE[market]} ' if plan['trend'] else ''}{seen} 매매", trade))
    return out


def _lacks(plan: dict) -> bool:
    """The day to decide has been, and data for it had not come in."""
    return plan["next"] <= plan["as_of"]


def _state(plan: dict) -> tuple[str, str]:
    return POSTPONED if _lacks(plan) else NO_TRADE


def _warnings(plan: dict) -> list[str]:
    return [*([f"{day_text(plan['next'])} {WAITED}"] if _lacks(plan) else []), *([] if plan["waiting"] else [UNRANKED])]


def _sides(plan: dict, trade: dict) -> list[tuple[str, str, list[str], list[str]]]:
    """SELL and 매도, BUY and 매수 and so on: the tickers and what they are called. Those that stay as they are matter only to a strategy that makes all of
    them equal again."""
    names = {i["ticker"]: _name(i) for i in [*plan["leaving"], *plan["waiting"], *plan["items"]]}
    return [(side, seen, trade[key], [names.get(ticker, ticker) for ticker in trade[key]]) for key, side, seen in SIDES if trade[key] and not (key == "keep" and plan["trend"])]


def _funds(trade: dict) -> str:
    was, will = trade["funds"]
    return f"{_weight(was)} → {_weight(will)}"


def _count(item: dict, usdkrw: float) -> list[str]:
    """Weight, whole shares and their cost with fees, as the bot counts them (apps/web/lib/sizing.ts)."""
    one = item["price"] * (usdkrw if item["market"] == "US" else 1) * 1.003
    shares = int(UNIT * item["weight_pct"] / 100 / one)
    return [_weight(item["weight_pct"]), f"{shares:,}", f"₩{seen(shares * one, '1'):,}"]


def _rows(plan: dict, trade: dict, usdkrw: float) -> list[list[str]]:
    """What a trade leads to, share by share; a row of one cell is the head of a group."""
    items, out = {i["ticker"]: i for i in plan["items"]}, []
    for _, seen_as, tickers, names in _sides(plan, trade):
        out += [[seen_as], *([name, *(_count(items[ticker], usdkrw) if ticker in items else ["0%", "0", "–"])] for ticker, name in zip(tickers, names, strict=True))]
    if trade["funds"]:
        out += [[f"{FUNDS} {_funds(trade)}"], *([_name(i), *_count(i, usdkrw)] for i in plan["items"] if i["rs"] is None)]
    return out


def _held(plan: dict) -> list[list[str]]:
    """The shares held on an evening without a trade, where they are few."""
    return [[_name(i), _weight(i["weight_pct"]), "–" if not i["signal"] else pct_text(i["signal"]["return_pct"]) if i["signal"]["entry_date"] else "편입 예정"] for i in plan["items"]] if len(plan["items"]) <= FEW and all(i["rs"] is not None for i in plan["items"]) else []


def _facts(followed: Followed, plan: dict) -> list[tuple[str, str, str, str]]:
    """What it has made since the first of what it holds now came in, beside its index, and when it decides next: a close of New York is
    known here on a later weekday. Label, figure, note, and whether it is only compared with."""
    out, signal = [], plan["signal"]
    if signal:
        index = signal["indexes"][0]
        out += [("누적 수익률", pct_text(signal["return_pct"]), f"{signal['entry_date'][2:].replace('-', '.')} 이후{f', {BACKTEST}' if signal['day'] < plan['record']['since'] else ''}", ""),
                (INDEX[index["key"]], pct_text(index["return_pct"]), "", "quiet")]
    if _lacks(plan):
        return out
    evening = dt.date.fromisoformat(plan["next"]) + dt.timedelta(days=followed.markets[0] == "US")
    while evening.weekday() > 4:
        evening += dt.timedelta(days=1)
    return [*out, ("다음 알림", day_text(evening), "", "")]


def _stand(followed: Followed, plan: dict) -> list[tuple[str, str]]:
    """What the next decision hangs on: each country's index beside its average, or the held shares that have slipped."""
    if plan["trend"]:
        return [(f"{INDEX[m['index']]} {plan['trend']['average']}일선 대비", pct_text(m["gap"])) for m in plan["trend"]["markets"]]
    stays = followed.plan.stays
    out = [f"{_name(i)} {f'{i["rank"]}위' if i['rank'] else '–'}" for i in plan["items"] if not i["rank"] or i["rank"] > stays] if plan["waiting"] else []
    return [(f"{stays}위 밖", ", ".join(out))] if out else []


def _each(ideas: dict, now: dt.datetime) -> list[tuple[Followed, dict, Deals]]:
    return [(f, plan := ideas["strategies"][f.key], _deals(plan, now)) for f in FOLLOWED]


def _seen(each: list[tuple[Followed, dict, Deals]]) -> str:
    """12.24 종가, or 국내 12.28, 미국 12.24 종가: the newest close of each market."""
    last: dict[str, str] = {}
    for f, plan, _ in each:
        for market, day in [(m["market"], m["as_of"]) for m in plan["trend"]["markets"]] if plan["trend"] else [(f.markets[0], plan["as_of"])]:
            last[market] = max(day, last.get(market, day))
    days = {market: last[market].replace("-", ".")[5:] for market in ("KR", "US")}
    return f"{days['KR'] if len(set(days.values())) == 1 else ', '.join(f'{PLACE[market]} {day}' for market, day in days.items())} 종가"


def _caption(each: list[tuple[Followed, dict, Deals]]) -> str:
    """The same in a few lines, which a chat list and a notification show. A long side is only counted: all of it stands in the pictures."""
    out = []
    for f, plan, deals in each:
        out += [] if deals else [f"{TAG[f.key]}: {_state(plan)[0]}"]
        for when, _, trade in deals:
            out += [f"{TAG[f.key]}: {when}", *(f"{side} {', '.join(names) if len(names) <= FEW else len(names)}" for side, _, _, names in _sides(plan, trade)), *([f"ETF MIX {_funds(trade)}"] if trade["funds"] else [])]
    return "\n".join([*out, *(["/buy 3000만"] if any(deals for _, _, deals in each) else []), SITE])


def text(ideas: dict, now: dt.datetime) -> list[str]:
    """The message without a picture."""
    each = _each(ideas, now)
    lines = [f"{TITLE}, {_seen(each)}"]
    for f, plan, deals in each:
        lines += ["", f"[{NAME[f.key]}]", *([] if deals else [_state(plan)[1]]), *_warnings(plan)]
        for _, when, trade in deals:
            lines += [when, f"₩{UNIT:,}", *(" ".join(row[:3]) for row in _rows(plan, trade, ideas["usdkrw"]))]
        lines += [*([] if deals else [" ".join(row) for row in _held(plan)]), *(f"{label} {figure}{f' ({note})' if note else ''}" for label, figure, note, _ in _facts(f, plan)), *(f"{label} {figure}" for label, figure in ([] if deals else _stand(f, plan)))]
    return chunk([*lines, "", SITE], f"{TITLE}\n")


def card(ideas: dict, now: dt.datetime) -> list:
    from verdict.telegram.card import Photo, e, facts, lead, names, pairs, render, said, sheet, title, way
    each, lists = _each(ideas, now), []
    body = f"<header><span>{TITLE}</span><span>{e(_seen(each))}{f', ₩{UNIT:,}' if any(deals for _, _, deals in each) else ''}</span></header>"
    for f, plan, deals in each:
        body += f"<section>{title(NAME[f.key], f.key)}{'' if deals else lead(_state(plan)[1], False)}{said(_warnings(plan))}"
        room = ROWS
        for told, when, trade in deals:
            rows = _rows(plan, trade, ideas["usdkrw"])
            body += lead(when, True)
            if len(rows) <= room:
                body, room = body + sheet(HEADS, rows), room - len(rows)
                continue
            # A long list is named here, and stands with its counts in pictures of its own.
            body += names([*((side, ", ".join(called)) for _, side, _, called in _sides(plan, trade)), *([(FUNDS, _funds(trade))] if trade["funds"] else [])])
            group, part = [], []
            for row in rows:
                if len(row) == 1:
                    group = row
                    continue
                if len(part) >= MOST:
                    lists.append((f, told, when, part))
                    part = []
                part += [*([group] if group not in part else []), row]
            lists.append((f, told, when, part))
        held = [] if deals else _held(plan)
        body += (sheet(["", "비중", "수익률"], held) if held else "") + facts([(label, figure, note, look or way(figure)) for label, figure, note, look in _facts(f, plan)]) + pairs([] if deals else _stand(f, plan)) + "</section>"
    pages = [title(NAME[f.key], f.key, f"{when}, ₩{UNIT:,}") + sheet(HEADS, part) for f, _, when, part in lists]
    first, *others = render([body, *pages])
    return [Photo(first, _caption(each)), *(Photo(png, f"{TAG[f.key]}: {told}") for png, (f, told, _, _) in zip(others, lists, strict=True))]


def tonight(now: dt.datetime) -> dict | None:
    """Both strategies on the evening of a new Korean close, or of a decision told today, for Seoul may be closed when New York is not.
    What one of them has to trade goes out until the session is over that it is meant for: the evening's run can fail."""
    ideas = json.loads(lake.GOLD_IDEAS.read_text(encoding="utf-8"))
    each, here = _each(ideas, now), now.astimezone(KST)
    if any(deals for _, _, deals in each):
        return ideas
    return ideas if here.hour >= EVENING and here.date().isoformat() in {ideas["as_of"], *(plan["told"] for _, plan, _ in each)} else None


def main(argv=None) -> int:
    p = argparse.ArgumentParser(prog="va orders", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--dry-run", action="store_true")
    p.add_argument("--force", action="store_true", help="send again even if this was delivered")
    p.add_argument("--now", help="ISO time, of Seoul unless it names a zone; dry-run only")
    p.add_argument("--receipt", type=Path, default=lake.ROOT / "artifacts" / "telegram" / "orders.json")
    args = p.parse_args(argv)
    if args.now and not args.dry_run:
        p.error("--now is only allowed with --dry-run")
    now = dt.datetime.fromisoformat(args.now) if args.now else dt.datetime.now(KST)
    now = now if now.tzinfo else now.replace(tzinfo=KST)
    ideas = tonight(now)
    if not ideas:
        print("nothing new this evening; nothing to send")
        return 0
    if args.dry_run:
        preview(pictures(lambda: card(ideas, now), lambda: text(ideas, now)))
        return 0
    if not (os.environ.get("TELEGRAM_BOT_TOKEN", "").strip() and os.environ.get("TELEGRAM_CHAT_ID", "").strip()):
        print("::warning::TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID not set: nothing sent")
        return 0
    scope = [f"ideas:{f.key}:{plan['as_of']}:{plan['next']}" for f, plan, _ in _each(ideas, now)]  # `next` moves on when a later run of the same evening decides
    return deliver(pictures(lambda: card(ideas, now), lambda: text(ideas, now)), scope=scope, receipt=args.receipt, force=args.force)


if __name__ == "__main__":
    raise SystemExit(main())
