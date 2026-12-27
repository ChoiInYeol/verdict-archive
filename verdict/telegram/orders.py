"""The evening message: what each followed strategy trades next, what it holds and what that has made, as a picture with a short
caption, and more pictures for a long list.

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
from verdict.site.catalog import STRATEGIES
from verdict.telegram.delivery import chunk, deliver, pictures, preview

KST = ZoneInfo("Asia/Seoul")
SITE = "https://verdict-archive.vercel.app"
TITLE = "오늘 할 일"
EVENING = 16  # from this hour in Seoul the Korean close is in and both opens are ahead
INDEX, PLACE = {"KOSPI": "코스피가", "SP500": "S&P 500이"}, {"KR": "국내", "US": "미국"}
FUND = {"KOSPI": "코스피 ETF", "SP500": "S&P 500 ETF", "NASDAQ100": "나스닥 100 ETF"}  # what a strategy is compared with, by its index
UNIT, AMOUNT = 100_000_000, "1억원"  # what the shares are counted for; with a tenth of it up to half of them come to less than one. The bot does any other amount
FEW = 5  # so many shares stand in the first picture, on an evening without a trade as well; more take pictures of their own
NAMED = 4  # new shares in the first picture, when all of them stand in the next one
ROOM = 750  # CSS pixels that the groups of a long list may fill in one picture: Telegram shrinks a higher one until it is hard to read
SOLD, LATELY = 5, dt.timedelta(days=7)  # so many names of what leaves or was sold; how long that is news
TRADED = "이미 가진 수량과 다른 만큼만 사고파세요."
WAITED = "자료가 아직 다 들어오지 않아 보유 종목을 그대로 둡니다. 자료가 들어온 날 저녁에 리밸런싱합니다."
UNRANKED = "순위를 계산할 자료가 아직 들어오지 않아 다음에 살 종목을 알 수 없습니다."
RETURN, COMING = "현재 수익률", "편입 예정"
BASIS = "수익률은 환율과 거래비용을 반영한 원화 기준입니다."
EARLY = "공개 전의 편입과 편출은 같은 규칙을 과거 시세에 적용한 백테스트입니다."

Deals = list[tuple[str, list[str]]]  # when, and what is sold and bought then


def day_text(day: str | dt.date) -> str:
    day = dt.date.fromisoformat(day) if isinstance(day, str) else day
    return f"{day:%m.%d}({'월화수목금토일'[day.weekday()]})"


def seen(value: float, step: str = "0.1") -> Decimal:
    """Rounded as the site does: half away from zero."""
    return Decimal(value).quantize(Decimal(step), ROUND_HALF_UP)


def pct_text(value: float | Decimal | None) -> str:
    """+68.7%, -7.6%, and 0.0% for what rounds to nothing."""
    return "–" if value is None else f"{seen(value):+,}%" if seen(value) else "0.0%"


def _by(day: str, plan: dict) -> str:
    """08.21, or 2025.08.21 for a day of another year than the last close."""
    return day.replace("-", ".")[5 if day[:4] == plan["as_of"][:4] else 0:]


def _deals(plan: dict, now: dt.datetime) -> Deals:
    """What to sell and buy, market by market, with when in as few words as there are: 12.28(월) 23:30 매매. Once the market is open it
    says until when, and once the session is over that it was meant for, nothing."""
    out = []
    for trade in plan["trades"]:
        market, day = trade["market"], dt.date.fromisoformat(trade["day"])
        opens, closes = (at(day, market).astimezone(KST) for at in (market_open, market_close))
        if now < closes:
            when = f"{day_text(opens.date())} {opens:%H:%M}" if now < opens else f"{day_text(closes.date())} {closes:%H:%M}까지"
            out.append((f"{f'{PLACE[market]} ' if plan['trend'] else ''}{when} 매매", trade["lines"]))
    return out


def _lacks(plan: dict) -> bool:
    """The day to decide has been, and data for it had not come in."""
    return plan["next"] <= plan["as_of"]


def _word(plan: dict, deals: Deals) -> str:
    return ", ".join(when for when, _ in deals) or ("리밸런싱 연기" if _lacks(plan) else "매매 없음")


def _reason(plan: dict) -> list[str]:
    """Why that is so, where it is not as it should be."""
    return [f"{day_text(plan['next'])} 리밸런싱에 필요한 {WAITED}"] if _lacks(plan) else []


def _apart(line: str) -> tuple[str, str]:
    """새로 살 종목: 모더나, 옥타 as a label and its names; a sentence has no label."""
    label, colon, names = line.partition(": ")
    return (label, names) if colon else ("", line)


def _facts(followed: Followed, plan: dict) -> list[tuple[str, str, str, str]]:
    """What it has made since the first of what it holds now came in, beside its index, and when it decides next: a close of New York is
    known here on a later weekday. Label, figure, note, and whether it is only compared with."""
    out, signal, day = [], plan["signal"], dt.date.fromisoformat(plan["next"])
    if signal:
        index = signal["indexes"][0]
        out += [("누적 수익률", pct_text(signal["return_pct"]), f"{_by(signal['entry_date'], plan)} 편입 이후{', 백테스트 포함' if signal['day'] < plan['record']['since'] else ''}", ""),
                (FUND[index["key"]], pct_text(index["return_pct"]), "", "quiet")]
    if _lacks(plan):
        return out
    evening = day + dt.timedelta(days=followed.markets[0] == "US")
    while evening.weekday() > 4:
        evening += dt.timedelta(days=1)
    return [*out, ("다음 리밸런싱일", day_text(day), "" if evening == day else f"결과는 {day_text(evening)} 저녁", "")]


def _parts(plan: dict) -> list[tuple[str, list[dict]]]:
    """What it holds, country by country and then the funds: 국내 종목 40%. A fund has no RS."""
    parts = [(f"{place} 종목", [i for i in plan["items"] if i["market"] == market and i["rs"] is not None]) for market, place in PLACE.items()]
    return [(f"{name} {round(4 * sum(i['weight_pct'] for i in items)) / 4:g}%", items) for name, items in [*parts, ("올웨더", [i for i in plan["items"] if i["rs"] is None])] if items]


def _listed(plan: dict, deals: Deals) -> bool:
    """Whether each share is named: when there is something to trade, or when they are few."""
    return bool(deals) or len(plan["items"]) <= FEW and all(i["rs"] is not None for i in plan["items"])


def _held(plan: dict, deals: Deals) -> list[tuple[str, str]]:
    """국내 종목 40%, 미국 종목 35%, 올웨더 25%. With trades ahead it is what they lead to."""
    return [("매매 후 보유" if deals else "보유", ", ".join(name for name, _ in _parts(plan)))] if plan["trend"] else []


def _made(item: dict) -> str:
    """What a share has made since it came in."""
    signal = item["signal"]
    return "" if not signal else pct_text(signal["return_pct"]) if signal["entry_date"] else COMING


def _count(item: dict, usdkrw: float) -> str:
    shares = int(UNIT * item["weight_pct"] / 100 / (item["price"] * (usdkrw if item["market"] == "US" else 1) * 1.003))
    return f"{shares:,}주" if shares else "1주 미만"


def _rows(plan: dict, deals: Deals, usdkrw: float) -> tuple[list[str], list[list[str]]]:
    """The shares with their counts, where there is something to trade, and with what they have made; what stands over each column first."""
    made = any(i["signal"] for i in plan["items"])
    return (["매매 후 보유" if deals else "보유 종목", *([f"{AMOUNT} 기준"] if deals else []), *([RETURN] if made else [])],
            [[i["name"], *([_count(i, usdkrw)] if deals else []), *([_made(i)] if made else [])] for i in plan["items"]])


def _state(followed: Followed, plan: dict) -> list[str]:
    """What the next decision hangs on: each country's index beside its average, or the held shares that have slipped."""
    if not plan["trend"]:
        if not plan["waiting"]:
            return [UNRANKED]
        stays = followed.plan.stays
        out = [f"{i['name']}({f'{i["rank"]}위' if i['rank'] else '순위 없음'})" for i in plan["items"] if not i["rank"] or i["rank"] > stays]
        return [f"지금 {stays}위 밖에 있는 종목: {', '.join(out)}. 리밸런싱일에도 그러면 팝니다."] if out else []
    lines, average = [], plan["trend"]["average"]
    for m in plan["trend"]["markets"]:
        own, by = f"{PLACE[m['market']]} 종목", f"{INDEX[m['index']]} {average}일선보다 {abs(m['gap']):.1f}%"
        held = any(i["market"] == m["market"] and i["rs"] is not None for i in plan["items"])
        lines.append(f"{by} 높아 {own}을 {'보유합니다' if held else '살 수 있습니다'}." if m["up"] else
                     f"{by} 낮습니다. 리밸런싱일 종가에도 낮으면 {own}을 팝니다." if held else f"{by} 낮아 {own}은 사지 않습니다.")
    return [*lines, *([] if plan["waiting"] else [UNRANKED])]


def _gone(plan: dict) -> list[str]:
    """What the shares that leave at the next open have made, what those sold in the last days have brought, and all that were sold within a year."""
    lately, sold = (dt.date.fromisoformat(plan["as_of"]) - LATELY).isoformat(), plan["sold"]
    return [f"{title}: {', '.join(f'{p["name"]} {pct_text(p["return_pct"])}' for p in which[:SOLD])}{f' 외 {len(which) - SOLD}종목' if len(which) > SOLD else ''}" for title, which in (
        ("편출 예정 종목의 현재 수익률", plan["leaving"]), ("최근 1주 편출 종목의 실현 수익률", [p for p in sold["picks"] if p["exit_date"] > lately])) if which] + (
        [f"최근 1년 편출 {sold['scored']}종목: 평균 실현 수익률 {pct_text(sold['avg_return_pct'])}, 벤치마크 평균 {pct_text(sold['avg_index_pct'])}, 승률 {seen(100 * sold['won'] / sold['scored'], '1')}%"] if sold["scored"] else [])


def _early(plan: dict) -> bool:
    """Whether one of the purchases it tells of was made before anybody was told."""
    days = [*(i["signal"] and i["signal"]["day"] for i in plan["items"]), *(p["day"] for p in plan["leaving"]), plan["sold"]["day"]]
    return any(day and day < plan["record"]["since"] for day in days)


def _each(ideas: dict, now: dt.datetime) -> list[tuple[Followed, dict, Deals]]:
    return [(f, plan := ideas["strategies"][f.key], _deals(plan, now)) for f in FOLLOWED]


def _notes(each: list[tuple[Followed, dict, Deals]]) -> list[str]:
    """The sentences that a picture has no room for, strategy by strategy, and what the figures stand on."""
    out = []
    for f, plan, _ in each:
        own = [*_state(f, plan), *([plan["news"]] if plan["news"] else []), *_gone(plan)]
        out += [f"[{STRATEGIES[f.key]}]", *own, ""] if own else []
    early = [plan["record"]["since"] for _, plan, _ in each if _early(plan)]
    return [*out, *([f"수량은 전략마다 {AMOUNT}을 넣을 때의 수량이고 손절가는 없습니다. {TRADED}"] if any(deals for _, _, deals in each) else []),
            *([BASIS] if any(plan["signal"] or _gone(plan) for _, plan, _ in each) else []), *([f"{max(early).replace('-', '.')} {EARLY}"] if early else [])]


def _seen(each: list[tuple[Followed, dict, Deals]]) -> str:
    """12.24 종가, or 국내 12.28, 미국 12.24 종가: the newest close of each market."""
    last: dict[str, str] = {}
    for f, plan, _ in each:
        for market, day in [(m["market"], m["as_of"]) for m in plan["trend"]["markets"]] if plan["trend"] else [(f.markets[0], plan["as_of"])]:
            last[market] = max(day, last.get(market, day))
    days = {market: last[market].replace("-", ".")[5:] for market in PLACE}
    return f"{days['KR'] if len(set(days.values())) == 1 else ', '.join(f'{PLACE[market]} {day}' for market, day in days.items())} 종가"


def text(ideas: dict, now: dt.datetime) -> list[str]:
    """The message without a picture."""
    each = _each(ideas, now)
    lines = [f"{TITLE}, {_seen(each)}"]
    for f, plan, deals in each:
        lines += ["", f"[{STRATEGIES[f.key]}]", *(line for when, names in deals for line in (when, *names)), *([] if deals else [_word(plan, deals)]), *_reason(plan), *(f"{label}: {names}" for label, names in _held(plan, deals))]
        if _listed(plan, deals):
            for i in plan["items"]:
                made = _made(i)
                lines.append(f"{i['name']}{f' {_count(i, ideas["usdkrw"])}' if deals else ''}{made and f', {made if made == COMING else f"{RETURN} {made}"}'}")
        lines += [f"{label} {figure}{f' ({note})' if note else ''}" for label, figure, note, _ in _facts(f, plan)]
    return chunk([*lines, "", *_notes(each), "", SITE], f"{TITLE} (계속)\n")


def _lists(followed: Followed, plan: dict, usdkrw: float) -> list[str]:
    """The shares of a long list with their counts, in as many pictures as they need. The head of a group says what stands small under the
    names, which is what they have made, or that all of them are still to come in."""
    from verdict.telegram.card import columns, title
    out, room = [], 0
    for name, items in _parts(plan):
        made = [_made(i) for i in items]
        about = COMING if set(made) == {COMING} else RETURN if any(made) else ""
        if about == COMING:
            made = [""] * len(items)
        high = 49 if any(made) else 31  # with something small under the names, or without
        most = 2 * ((ROOM - 73) // high)
        for start in range(0, len(items), most):
            rows = [(i["name"], _count(i, usdkrw), small) for i, small in zip(items[start:start + most], made[start:start + most], strict=True)]
            if (needs := 73 + high * ((len(rows) + 1) // 2)) > room:
                out.append(title(STRATEGIES[followed.key], followed.key, f"{AMOUNT} 기준"))
                room = ROOM
            out[-1] += columns(f"{name}, {about}" if about else name, "매매 후 수량", rows)
            room -= needs
    return out


def _brief(label: str, names: str) -> tuple[str, str]:
    """새로 살 종목: the first of them, where all stand in the next picture with their counts. What is sold is named here alone, and in full."""
    each = names.split(", ")
    return (label, f"{', '.join(each[:NAMED])} 외\u00a0{len(each) - NAMED}종목" if label == "새로 살 종목" and len(each) > NAMED + 1 else names)


def card(ideas: dict, now: dt.datetime) -> list:
    from verdict.telegram.card import Photo, e, facts, lead, pairs, render, table, title, way
    each, lists = _each(ideas, now), []
    body = f"<header><span>{TITLE}</span><span>{e(_seen(each))}</span></header>"
    for f, plan, deals in each:
        named, few = _listed(plan, deals), len(plan["items"]) <= FEW
        body += "<section>" + title(STRATEGIES[f.key], f.key) + ("" if deals else lead(_word(plan, deals), False))
        for when, lines in deals:
            body += lead(when, True) + pairs([_apart(line) if few else _brief(*_apart(line)) for line in lines], True)
        body += pairs([*(("", line) for line in _reason(plan)), *_held(plan, deals)])
        if named and few:
            body += table(*_rows(plan, deals, ideas["usdkrw"]))
        elif named:
            lists += [(drawn, f"{STRATEGIES[f.key]}: 매매 후 보유할 종목과 수량") for drawn in _lists(f, plan, ideas["usdkrw"])]
        body += facts([(label, figure, note, look or way(figure)) for label, figure, note, look in _facts(f, plan)]) + "</section>"
    caption = "\n".join([*(f"{STRATEGIES[f.key]}: {_word(plan, deals)}" for f, plan, deals in each), *(["내 금액에 맞춘 수량: /buy 3000만"] if any(deals for _, _, deals in each) else []), SITE])
    first, *others = render([body, *(drawn for drawn, _ in lists)])
    return [Photo(first, caption, "\n".join(_notes(each))), *(Photo(png, words) for png, (_, words) in zip(others, lists, strict=True))]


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
