"""A message is recorded as sent only once it was, and nothing secret is printed or stored."""

import datetime as dt
import json
import re

import pytest
import requests

from verdict import lake
from verdict.telegram import card, delivery, orders


def test_a_receipt_stops_repeats_and_a_failure_leaves_none(tmp_path, monkeypatch, capsys):
    monkeypatch.setenv("TELEGRAM_BOT_TOKEN", "secret-test-token")
    monkeypatch.setenv("TELEGRAM_CHAT_ID", "test-chat")
    receipt = tmp_path / "delivery.json"

    def fail(*a, **kw):
        raise requests.ConnectionError("token-bearing-url-secret-test-token")
    monkeypatch.setattr(requests, "post", fail)
    assert delivery.deliver(["text"], scope="day", receipt=receipt) == 1
    assert not receipt.exists() and "secret-test-token" not in capsys.readouterr().out

    class Response:
        status_code = 200

        def json(self):
            return {"ok": True}
    calls = []
    monkeypatch.setattr(requests, "post", lambda *a, **kw: calls.append(kw) or Response())
    assert delivery.deliver(["one", "two"], scope="day", receipt=receipt) == 0 and len(calls) == 2
    assert delivery.deliver(["one", "two"], scope="day", receipt=receipt) == 0 and len(calls) == 2
    assert delivery.deliver(["one"], scope="next day", receipt=receipt) == 0 and len(calls) == 3
    assert "test-chat" not in receipt.read_text()


def test_one_message_covers_several_plans_and_only_a_new_one_sends_again(tmp_path, monkeypatch):
    monkeypatch.setenv("TELEGRAM_BOT_TOKEN", "t")
    monkeypatch.setenv("TELEGRAM_CHAT_ID", "c")

    class Response:
        status_code = 200

        def json(self):
            return {"ok": True}
    calls = []
    monkeypatch.setattr(requests, "post", lambda *a, **kw: calls.append(kw) or Response())
    receipt = tmp_path / "delivery.json"
    assert delivery.deliver(["both"], scope=["orders:kr1", "orders:us1"], receipt=receipt) == 0
    for known in ("orders:kr1", "orders:us1"):
        assert delivery.deliver(["both"], scope=[known], receipt=receipt) == 0 and len(calls) == 1
    assert delivery.deliver(["revised"], scope=["orders:kr2", "orders:us1"], receipt=receipt) == 0 and len(calls) == 2


def evening(**strategies):
    """What the evening left behind: dual momentum on Seoul's close, the three strongest on New York's."""
    none = {"told": "2026-12-21", "trades": [], "news": None, "items": [], "waiting": [], "signal": None, "leaving": [],
            "sold": {"day": None, "scored": 0, "won": 0, "avg_return_pct": None, "avg_index_pct": None, "picks": []}, "record": {"since": "2026-12-21"}}
    top3 = none | {"as_of": "2026-12-23", "next": "2026-12-24", "trend": None}
    dual = none | {"as_of": "2026-12-24", "next": "2026-12-30",
            "trend": {"average": 100, "parts": [{"next": "2026-12-30", "stocks_pct": 0}] * 4, "markets": [
                {"market": "KR", "index": "KOSPI", "up": False, "gap": -12.9, "as_of": "2026-12-24"}, {"market": "US", "index": "SP500", "up": True, "gap": 1.2, "as_of": "2026-12-23"}]}}
    both = {"top3": top3 | strategies.get("top3", {}), "dual": dual | strategies.get("dual", {})}
    return {"as_of": both["dual"]["as_of"], "usdkrw": 1400, "strategies": both}


def trade(market, day, **sides):
    return {"market": market, "day": day, "lines": [], "sell": [], "less": [], "buy": [], "more": [], "keep": [], "funds": None} | sides


def seoul(when):
    return dt.datetime.fromisoformat(when).replace(tzinfo=orders.KST)


def test_the_message_goes_out_on_the_evening_of_a_close_or_a_decision_and_while_there_is_something_to_trade(tmp_path, monkeypatch):
    path = tmp_path / "ideas.json"
    monkeypatch.setattr(lake, "GOLD_IDEAS", path)

    def sent(day, hour):
        return orders.tonight(seoul(f"{day}T{hour:02}:00")) is not None
    path.write_text(json.dumps(evening()), encoding="utf-8")
    assert sent("2026-12-24", 19) and not sent("2026-12-24", 5) and not sent("2026-12-25", 5) and not sent("2026-12-25", 19)
    # What dual momentum has to trade may still go out on Seoul's first session of the new year.
    path.write_text(json.dumps(evening(dual={"as_of": "2026-12-30", "trades": [trade("KR", "2027-01-04", buy=["1"])]})), encoding="utf-8")
    assert sent("2026-12-31", 9) and sent("2027-01-04", 15) and not sent("2027-01-04", 16)
    # The three strongest are decided on New York's close of the 31st, which is told on New Year's Day, when Seoul is closed: with a trade or without.
    path.write_text(json.dumps(evening(top3={"as_of": "2026-12-31", "told": "2027-01-01"}, dual={"as_of": "2026-12-30"})), encoding="utf-8")
    assert sent("2027-01-01", 19) and not sent("2027-01-01", 9) and not sent("2027-01-04", 19)
    path.write_text(json.dumps(evening(top3={"as_of": "2026-12-31", "told": "2027-01-01", "trades": [trade("US", "2027-01-04", buy=["1"])]}, dual={"as_of": "2026-12-30"})), encoding="utf-8")
    assert sent("2027-01-01", 19) and sent("2027-01-05", 5) and not sent("2027-01-05", 6)  # New York closes at six in the morning
    drawn = []
    monkeypatch.setattr(orders, "pictures", lambda *ways: "picture")
    monkeypatch.setattr(orders, "preview", drawn.append)
    assert orders.main(["--dry-run", "--now", "2027-01-01T19:10"]) == 0 and drawn == ["picture"]  # Seoul's time


def test_a_message_is_sent_again_only_when_a_close_or_a_decision_is_new(tmp_path, monkeypatch):
    path, scopes = tmp_path / "ideas.json", []
    path.write_text(json.dumps(evening()), encoding="utf-8")
    monkeypatch.setattr(lake, "GOLD_IDEAS", path)
    monkeypatch.setattr(orders, "tonight", lambda now: json.loads(path.read_text(encoding="utf-8")))
    monkeypatch.setattr(orders, "pictures", lambda *ways: ["picture"])
    monkeypatch.setattr(orders, "deliver", lambda chunks, *, scope, receipt, force: scopes.append(scope) or 0)
    for name in ("TELEGRAM_BOT_TOKEN", "TELEGRAM_CHAT_ID"):
        monkeypatch.setenv(name, "x")
    assert orders.main([]) == 0
    path.write_text(json.dumps(evening(dual={"next": "2027-01-08"})), encoding="utf-8")  # the first run of the evening could not decide, the second did
    assert orders.main([]) == 0
    assert scopes == [["ideas:top3:2026-12-23:2026-12-24", "ideas:dual:2026-12-24:2026-12-30"], ["ideas:top3:2026-12-23:2026-12-24", "ideas:dual:2026-12-24:2027-01-08"]]


def share(ticker, **over):
    """An American share that was bought on the 24th of August and has made 68.7% since."""
    bought = {"day": "2026-08-21", "entry_date": "2026-08-24", "price": 142.7, "return_pct": 68.73, "index": "NASDAQ100", "index_pct": -7.57}
    return {"market": "US", "ticker": ticker, "name": f"이름 {ticker}", "price": 250.0, "weight_pct": 33.33, "rs": 99, "rank": 1, "signal": bought} | over


NEW = {"day": "2026-12-23", "entry_date": None, "price": None, "return_pct": None, "index": "NASDAQ100", "index_pct": None}
MADE = {"day": "2026-08-21", "entry_date": "2026-08-24", "return_pct": 9.57, "indexes": [{"key": "NASDAQ100", "return_pct": -7.57}]}
FUND = {"market": "US", "price": 100.0, "rs": None, "rank": None, "signal": None}
CALM = {"items": [share("SPYM", **FUND, weight_pct=30), share("TLT", **FUND, weight_pct=70)], "waiting": [share("AAA")]}


def told(at="2026-12-24T19:00", **strategies):
    """The pictures of an evening, the strategies' parts of the first one without their tags, and the same evening in text."""
    ideas = evening(**strategies)
    first, *others = orders.card(ideas, seoul(at))
    parts = [re.sub(r"(<[^>]+>)+", "|", part.replace("&amp;", "&").replace("&#x27;", "'")) for part in first.png.decode().split("<section>")]
    return first, others, parts, "\n".join(orders.text(ideas, seoul(at)))


def test_the_picture_tells_both_strategies_what_to_trade_and_when():
    three = {"items": [share("MRNA"), share("PANW", signal=NEW, rank=2), share("OKTA", rank=8)], "waiting": [share("NEXT")], "signal": MADE}
    first, others, (head, top, dual), words = told(top3=three, dual=CALM)
    assert first.caption == f"TOP 3: NO TRADE\nDUAL: NO TRADE\n{orders.SITE}" and not others and "KR 12.24, US 12.23 CLOSE" in head
    # On an evening without a trade the few shares are named with what they have made, and whichever has slipped. Funds are named by the bot.
    for said in ("|TOP 3|", "|NO TRADE|", "|MRNA|33.3%|+68.7%|", "|PANW|33.3%|NEW|", "|SINCE 26.08.24|+9.6%|BACKTEST|", "|NASDAQ 100|-7.6%|", "|NEXT|12.25 FRI|", "|OUT OF TOP 6|OKTA #8|"):
        assert said in top, f"{said}: {top}"
    assert "|DUAL|NO TRADE|" in dual and "SPYM" not in dual and "|NEXT|12.30 WED|" in dual and "|KOSPI vs MA100|-12.9%|S&P 500 vs MA100|+1.2%|" in dual and "SINCE" not in dual
    assert "[TOP 3]\nNO TRADE\nMRNA 33.3% +68.7%\n" in words and "SINCE 26.08.24 +9.6% (BACKTEST)\nNASDAQ 100 -7.6%\nNEXT 12.25 FRI\nOUT OF TOP 6 OKTA #8\n" in words

    # Something to trade: when, which side, and how many shares there are of each afterwards for one amount.
    leaving = [{"market": "US", "ticker": "CRL", "name": "찰스 리버", "day": "2026-11-06", "exit_date": None, "return_pct": 3.25}]
    korean = share("000001", market="KR", name="가나", price=1000.0, weight_pct=5, signal=NEW)
    traded = {"top3": three | {"as_of": "2026-12-24", "next": "2026-12-31", "leaving": leaving, "trades": [trade("US", "2026-12-28", sell=["CRL"], buy=["PANW"], keep=["MRNA", "OKTA"])]},
              "dual": {"items": [korean, share("LLY", price=4000.0, weight_pct=2), *({**f, "weight_pct": f["weight_pct"] * 0.9} for f in CALM["items"])], "waiting": [korean],
                       "trades": [trade("US", "2026-12-24", buy=["LLY"], funds=[100, 90]), trade("KR", "2026-12-28", buy=["000001"], keep=["000009"])]}}
    first, others, (head, top, dual), words = told(**traded)
    assert first.caption == ("TOP 3: 12.28 MON 23:30 KST\nSELL CRL\nBUY PANW\nHOLD MRNA, OKTA\nDUAL: US 12.24 THU 23:30 KST\nBUY LLY\nETF MIX 100% → 90%\n"
                             f"DUAL: KR 12.28 MON 09:00 KST\nBUY 가나\n/buy 3000만\n{orders.SITE}")  # in a group the bot reads commands alone
    assert "₩100,000,000" in head and not others
    assert "|12.28 MON 23:30 KST|WEIGHT|QTY AFTER|₩|SELL|CRL|0%|0|–|BUY|PANW|33.3%|94|" in top and "|HOLD|MRNA|33.3%|94|" in top
    # A share at $4,000 costs more than 2% of the amount: none. Each fund stands under what the funds have before and after.
    assert "|US 12.24 THU 23:30 KST|" in dual and "|LLY|2%|0|₩0|" in dual and "|ETF MIX 100% → 90%|SPYM|27%|" in dual and "|KR 12.28 MON 09:00 KST|" in dual and "|가나|5%|4,985|" in dual and "000009" not in dual
    assert "12.28 MON 23:30 KST\n₩100,000,000\nSELL\nCRL 0% 0\nBUY\nPANW 33.3% 94\n" in words and "ETF MIX 100% → 90%\nSPYM 27% " in words

    # Sent late, it says until when; once the session is over there is nothing left to trade in that market. New York closes early on Christmas Eve.
    assert "DUAL: US UNTIL 03:00 KST\n" in told("2026-12-25T01:00", **traded)[0].caption
    assert "LLY" not in told("2026-12-25T03:00", **traded)[0].caption
    assert told("2026-12-29T06:00", **traded)[0].caption.startswith("TOP 3: NO TRADE\nDUAL: NO TRADE\n")


def test_an_evening_without_its_data_is_no_evening_without_a_trade():
    blind = {"items": [share("MRNA", rank=None)], "waiting": []}
    first, _, (_, top, dual), words = told(top3=blind, dual=CALM | {"next": "2026-12-24", "waiting": []})
    assert first.caption.startswith("TOP 3: NO TRADE\nDUAL: POSTPONED\n") and orders.UNRANKED in top and "OUT OF" not in top  # nobody knows the ranks: no share has slipped
    assert f"|POSTPONED|12.24 THU {orders.WAITED}|" in dual and "|NEXT|" not in dual and orders.WAITED in words
    # Only what was bought before anybody was told is a backtest, and before the first purchase nothing has been made.
    assert orders.BACKTEST not in told(top3={"items": [share("MRNA")], "signal": MADE | {"day": "2026-12-21"}})[3]
    assert "SINCE" not in told(top3={"items": [share("MRNA", signal=None)]})[3]


def test_a_long_list_stands_on_pictures_of_its_own():
    """Telegram makes a high picture small. The first names every share, the others count them, and none is lost."""
    names = [f"T{n}" for n in range(60)]
    first, others, (_, _, dual), _ = told(dual={"items": [share(name, weight_pct=1.5) for name in names], "trades": [trade("US", "2026-12-24", sell=["OLD"], buy=names)]})
    assert ", ".join(names) in dual and "|SELL|OLD|" in dual and "\nSELL OLD\nBUY 60\n" in first.caption and len(others) == 3
    pages = [re.sub(r"(<[^>]+>)+", "|", photo.png.decode()) for photo in others]
    assert all(sum(page.count(f"|{name}|1.5%|") for page in pages) == 1 for name in names)
    assert "|SELL|OLD|0%|0|–|BUY|T0|" in pages[0] and all("|QTY AFTER|₩|BUY|" in page for page in pages[1:]) and {photo.caption for photo in others} == {"DUAL: US 12.24 THU 23:30 KST"}


def test_a_return_is_rounded_as_the_site_rounds_it():
    assert [orders.pct_text(v) for v in (3.25, -3.25, 1.15, 0.04, -0.04, 1234.56, None)] == ["+3.3%", "-3.3%", "+1.1%", "0.0%", "0.0%", "+1,234.6%", "–"]


def test_a_picture_that_telegram_would_refuse_goes_out_as_text(monkeypatch):
    """Width and height together may come to 10,000 pixels."""
    monkeypatch.undo()  # the real card.render, in a browser
    try:
        [png] = card.render([card.lead("NO TRADE", False)])
    except Exception as error:  # noqa: BLE001 - no browser or typeface on this computer
        pytest.skip(str(error)[:80])
    assert png.startswith(b"\x89PNG") and int.from_bytes(png[16:20], "big") == 1080
    long = "<p>가</p>" * 200
    assert delivery.pictures(lambda: card.render([long]), lambda: ["text"]) == ["text"]
