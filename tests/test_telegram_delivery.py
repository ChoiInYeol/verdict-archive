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


def trade(market, day, *lines):
    return {"market": market, "day": day, "lines": list(lines), "sell": [], "buy": []}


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
    path.write_text(json.dumps(evening(dual={"as_of": "2026-12-30", "trades": [trade("KR", "2027-01-04", "새로 살 종목: 가")]})), encoding="utf-8")
    assert sent("2026-12-31", 9) and sent("2027-01-04", 15) and not sent("2027-01-04", 16)
    # The three strongest are decided on New York's close of the 31st, which is told on New Year's Day, when Seoul is closed: with a trade or without.
    path.write_text(json.dumps(evening(top3={"as_of": "2026-12-31", "told": "2027-01-01"}, dual={"as_of": "2026-12-30"})), encoding="utf-8")
    assert sent("2027-01-01", 19) and not sent("2027-01-01", 9) and not sent("2027-01-04", 19)
    path.write_text(json.dumps(evening(top3={"as_of": "2026-12-31", "told": "2027-01-01", "trades": [trade("US", "2027-01-04", "새로 살 종목: 마")]}, dual={"as_of": "2026-12-30"})), encoding="utf-8")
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


def sections(photo):
    """What the evening's first picture says of the three strongest and of dual momentum."""
    return photo.png.decode().replace("&amp;", "&").replace("&#x27;", "'").split("<section>")


def test_the_picture_tells_both_strategies_what_to_trade_and_when():
    fund = {"market": "US", "ticker": "SPYM", "name": "SPYM", "price": 100.0, "weight_pct": 30, "rs": None, "rank": None, "signal": None}
    korean = {**fund, "market": "KR", "ticker": "000001", "name": "가나", "price": 1000.0, "weight_pct": 5, "rs": 91, "rank": 1}
    american = {**korean, "market": "US", "name": "라", "price": 100.0}
    calm = {"items": [fund, {**fund, "name": "TLT", "weight_pct": 70}], "waiting": [korean, american]}
    three = {"items": [{**american, "name": name, "weight_pct": 33.33, "rank": rank} for name, rank in (("마", 1), ("바", 2), ("사", 8))], "waiting": [{**american, "name": "아", "rank": 3}]}

    def evening_of(top3=three, dual=calm, now="2026-12-24T19:00"):
        photo = orders.card(evening(top3=top3, dual=dual), seoul(now))[0]
        return photo, *sections(photo)[1:]

    photo, first, second = evening_of()
    assert photo.caption == f"미국 상승률 상위 3종목: 매매 없음\n듀얼 모멘텀: 매매 없음\n{orders.SITE}" and "국내 12.24, 미국 12.23 종가" in sections(photo)[0]
    assert all('<p class="lead quiet">매매 없음</p>' in part and "<mark>" not in part for part in (first, second))
    # Three shares are always named, and with counts only when there is something to trade: nobody makes them equal again on another evening.
    assert "<th>보유 종목</th></tr>" in first and re.findall(r"<td class=plain>(.*?)</td>", first) == ["마", "바", "사"]
    assert "<dt>다음 리밸런싱일</dt><dd class=plain>12.24(목)</dd><small>결과는 12.25(금) 저녁</small>" in first
    # Funds alone are named in a word.
    assert "<dt>보유</dt><dd>올웨더 100%</dd>" in second and "SPYM" not in second and "<dt>다음 리밸런싱일</dt><dd class=plain>12.30(수)</dd><small></small>" in second
    # The sentences stand under the picture. A share that has slipped is told of before the day that sells it.
    assert photo.notes.strip() == "\n".join([
        "[미국 상승률 상위 3종목]", "지금 6위 밖에 있는 종목: 사(8위). 리밸런싱일에도 그러면 팝니다.", "",
        "[듀얼 모멘텀]", "코스피가 100일선보다 12.9% 낮아 국내 종목은 사지 않습니다.", "S&P 500이 100일선보다 1.2% 높아 미국 종목을 살 수 있습니다."])

    news = "새로 알리기 시작한 전략입니다."
    traded = (three | {"as_of": "2026-12-24", "next": "2026-12-31", "news": news, "trades": [trade("US", "2026-12-28", "새로 살 종목: 마, 바, 사")]}, {
        "items": [korean, {**american, "price": 4000.0}, {**fund, "weight_pct": 90}], "waiting": [korean], "trades": [
            trade("US", "2026-12-24", "올웨더를 100%에서 90%로 줄입니다.", "새로 살 종목: 라"), trade("KR", "2026-12-28", "새로 살 종목: 가나")]})
    photo, first, second = evening_of(*traded)
    assert photo.caption.startswith("미국 상승률 상위 3종목: 12.28(월) 23:30 매매\n듀얼 모멘텀: 미국 12.24(목) 23:30 매매, 국내 12.28(월) 09:00 매매\n내 금액에 맞춘 수량: /buy 3000만\n")  # in a group the bot reads commands alone
    assert '<mark>12.28(월) 23:30 매매</mark></p><dl class="pairs todo"><dt>새로 살 종목</dt><dd>마, 바, 사</dd></dl>' in first
    assert "<th>매매 후 보유</th><th>1억원 기준</th></tr>" in first and "<td class=plain>마</td><td class=plain>237주</td>" in first and "결과는 01.01(금) 저녁" in first
    # Each market with its own hour, and what is sold and bought there.
    assert ('<mark>미국 12.24(목) 23:30 매매</mark></p><p class="said todo">올웨더를 100%에서 90%로 줄입니다.</p><dl class="pairs todo"><dt>새로 살 종목</dt><dd>라</dd></dl>'
            '<p class="lead"><mark>국내 12.28(월) 09:00 매매</mark></p><dl class="pairs todo"><dt>새로 살 종목</dt><dd>가나</dd></dl>'
            '<dl class="pairs"><dt>매매 후 보유</dt><dd>국내 종목 5%, 미국 종목 5%, 올웨더 90%</dd></dl>') in second
    assert "<td class=plain>라</td><td class=plain>1주 미만</td>" in second  # a share at $4,000 costs more than 5% of 1억원
    for said in (news, orders.TRADED, "코스피가 100일선보다 12.9% 낮습니다. 리밸런싱일 종가에도 낮으면 국내 종목을 팝니다.", "S&P 500이 100일선보다 1.2% 높아 미국 종목을 보유합니다."):
        assert said in photo.notes, said

    # Sent late, it says until when; once the session is over there is nothing left to trade in that market. New York closes early on Christmas Eve.
    assert "<mark>미국 12.25(금) 03:00까지 매매</mark>" in evening_of(*traded, now="2026-12-25T01:00")[2]
    assert "올웨더를" not in evening_of(*traded, now="2026-12-25T03:00")[2]
    assert evening_of(*traded, now="2026-12-29T06:00")[0].caption.startswith("미국 상승률 상위 3종목: 매매 없음\n듀얼 모멘텀: 매매 없음\n")
    # Without prices nobody knows the ranks: that is said, and not that every share is to be sold. A day to decide without its data is no evening without a trade.
    unknown = {"items": [{**i, "rank": None} for i in three["items"]], "waiting": []}
    photo, first, second = evening_of(unknown, calm | {"next": "2026-12-24", "waiting": []})
    assert photo.notes.count(orders.UNRANKED) == 2 and "밖에 있는 종목" not in photo.notes and photo.caption.startswith("미국 상승률 상위 3종목: 매매 없음\n듀얼 모멘텀: 리밸런싱 연기\n")
    assert f'<p class="lead quiet">리밸런싱 연기</p><p class="said">12.24(목) 리밸런싱에 필요한 {orders.WAITED}</p>' in second and "다음 리밸런싱일" not in second

    # The same without a picture.
    words = "\n".join(orders.text(evening(top3=three, dual=calm), seoul("2026-12-24T19:00")))
    assert "[미국 상승률 상위 3종목]\n매매 없음\n마\n바\n사\n다음 리밸런싱일 12.24(목) (결과는 12.25(금) 저녁)\n\n[듀얼 모멘텀]\n매매 없음\n보유: 올웨더 100%\n다음 리밸런싱일 12.30(수)\n" in words
    words = "\n".join(orders.text(evening(top3=traded[0], dual=traded[1]), seoul("2026-12-24T19:00")))
    assert "12.28(월) 23:30 매매\n새로 살 종목: 마, 바, 사\n마 237주\n" in words and "국내 12.28(월) 09:00 매매\n새로 살 종목: 가나\n매매 후 보유: 국내 종목 5%, 미국 종목 5%, 올웨더 90%\n" in words


def test_the_message_tells_what_the_shares_have_made_since_they_came_in():
    bought = {"day": "2026-08-21", "entry_date": "2026-08-24", "price": 142.7, "return_pct": 68.73, "index": "NASDAQ100", "index_pct": -7.57}
    share = {"market": "US", "ticker": "MRNA", "name": "모더나", "price": 250.0, "weight_pct": 50, "rs": 99, "rank": 1, "signal": bought}
    waiting = share | {"name": "팔로", "rank": 2, "signal": bought | {"day": "2026-12-23", "entry_date": None, "price": None, "return_pct": None, "index_pct": None}}
    fund = share | {"name": "SPYM", "weight_pct": 100, "rs": None, "rank": None, "signal": bought | {"index": "SP500"}}
    indexes = [{"key": "NASDAQ100", "return_pct": -7.57}, {"key": "SP500", "return_pct": None}]
    leaving = [{"name": "찰스 리버", "day": "2026-11-06", "exit_date": None, "return_pct": 3.25}]
    sold = {"day": "2026-03-27", "scored": 8, "won": 5, "avg_return_pct": 34.47, "avg_index_pct": 2.98, "picks": [
        {"name": name, "day": "2026-03-27", "exit_date": day, "return_pct": made} for name, day, made in (*((f"팔린 {i}", "2026-12-21", 10.0 * i) for i in range(6)), ("루멘텀", "2026-12-17", -32.39), ("샌디스크", "2026-12-16", 19.46))]}
    three = {"items": [share, waiting], "waiting": [share], "signal": {"day": "2026-08-21", "entry_date": "2026-08-24", "return_pct": 9.57, "indexes": indexes}, "leaving": leaving, "sold": sold}
    calm = {"items": [fund], "waiting": [share], "signal": {
        "day": "2025-11-20", "entry_date": "2025-11-21", "return_pct": -0.03, "indexes": [{"key": "KOSPI", "return_pct": 11.01}, {"key": "SP500", "return_pct": 2.65}]}}
    ideas, now = evening(top3=three, dual=calm), seoul("2026-12-24T19:00")
    [photo], words = orders.card(ideas, now), "\n".join(orders.text(ideas, now))
    _, first, second = sections(photo)
    assert "<th>보유 종목</th><th>현재 수익률</th></tr>" in first and "<td class=plain>모더나</td><td class=up>+68.7%</td>" in first and "<td class=plain>팔로</td><td class=plain>편입 예정</td>" in first
    # The whole beside its index's fund, which is grey: the colours belong to the strategy.
    assert '<dt>누적 수익률</dt><dd class=up>+9.6%</dd><small>08.24 편입 이후, 백테스트 포함</small></div><div><dt>나스닥 100 ETF</dt><dd class=quiet>-7.6%</dd>' in first
    assert "<dt>누적 수익률</dt><dd class=plain>0.0%</dd><small>2025.11.21 편입 이후, 백테스트 포함</small></div><div><dt>코스피 ETF</dt><dd class=quiet>+11.0%</dd>" in second
    assert "모더나, 현재 수익률 +68.7%\n팔로, 편입 예정\n누적 수익률 +9.6% (08.24 편입 이후, 백테스트 포함)\n나스닥 100 ETF -7.6%\n" in words
    # Of what was sold the last week is news. Six of the seven would be too many to name. The words are those of the bot (apps/web/lib/telegram/book.ts).
    for said in ("편출 예정 종목의 현재 수익률: 찰스 리버 +3.3%", "최근 1주 편출 종목의 실현 수익률: 팔린 0 0.0%, 팔린 1 +10.0%, 팔린 2 +20.0%, 팔린 3 +30.0%, 팔린 4 +40.0% 외 2종목",
                 "최근 1년 편출 8종목: 평균 실현 수익률 +34.5%, 벤치마크 평균 +3.0%, 승률 63%", orders.BASIS, f"2026.12.21 {orders.EARLY}"):
        assert said in words and said in photo.notes, said
    # An evening without anything bought says nothing of it. When all shares are sold for others, what they have made is told still.
    quiet = "\n".join(orders.text(evening(top3={"items": [share | {"signal": None}]}), now))
    assert "편입" not in quiet and "수익률" not in quiet
    [photo] = orders.card(evening(top3={"items": [waiting], "leaving": leaving}), now)
    assert "편출 예정 종목의 현재 수익률: 찰스 리버 +3.3%\n" in photo.notes and orders.EARLY in photo.notes and "<td class=plain>팔로</td><td class=plain>편입 예정</td>" in sections(photo)[1]
    # Only what was bought before anybody was told is a backtest.
    later = evening(top3={"items": [{**share, "signal": bought | {"day": "2026-12-21"}}], "signal": three["signal"] | {"day": "2026-12-21"}, "sold": sold | {"day": "2026-12-22"}})
    assert "백테스트" not in "\n".join(orders.text(later, now))


def test_a_long_list_stands_on_a_picture_of_its_own():
    """Telegram makes a high picture small: twenty-five shares under each other could not be read."""
    bought = {"day": "2026-12-22", "entry_date": "2026-12-23", "price": 90.0, "return_pct": 11.0, "index": "SP500", "index_pct": 1.0}
    share = {"market": "US", "ticker": "A", "name": "가", "price": 100.0, "weight_pct": 5, "rs": 99, "rank": 1, "signal": bought}
    coming = {"signal": bought | {"entry_date": None, "price": None, "return_pct": None, "index_pct": None}}
    items = [*(share | {"name": f"미국{n}"} for n in range(5)), share | coming | {"name": "새 종목"}, *(share | coming | {"market": "KR", "name": f"국내{n}"} for n in range(3)), share | {"name": "SPYM", "rs": None, "rank": None, "weight_pct": 55}]

    def pictures(shares, *lines):
        dual = {"items": shares, "trades": [trade("US", "2026-12-24", *lines)]}
        return orders.card(evening(dual=dual), seoul("2026-12-24T19:00"))
    first, second = pictures(items, "새로 살 종목: 새 종목")
    body, more = sections(first)[2], second.png.decode()
    assert "<dt>새로 살 종목</dt><dd>새 종목</dd>" in body and "<dd>국내 종목 15%, 미국 종목 30%, 올웨더 55%</dd>" in body and "미국0" not in body
    assert "/buy 3000만" in first.caption and second.caption == "듀얼 모멘텀: 매매 후 보유할 종목과 수량" and not second.notes
    assert all(more.count(f"<span>{i['name']}<") == 1 for i in items) and "<span>1억원 기준</span>" in more
    # Each country and the funds by themselves. Where all are still to come in, the head says it once.
    korean, rest = more[more.index("<h3><span>국내"):].split("<h3><span>미국")
    assert korean.startswith("<h3><span>국내 종목 15%, 편입 예정</span><span>매매 후 수량</span></h3>") and "<small" not in korean
    assert rest.startswith(" 종목 30%, 현재 수익률</span>") and rest.count("<small class=plain>편입 예정</small>") == 1 and rest.count("<small class=up>+11.0%</small>") == 6 and "<h3><span>올웨더 55%, 현재 수익률</span>" in rest
    [only] = pictures(items[5:], "새로 살 종목: 새 종목")  # five can stand in the first one
    assert "<td class=plain>새 종목</td>" in sections(only)[2]
    # Of twenty new shares, which all stand in the next picture, the first names four. What is sold is named here alone, and so in full.
    names = [f"종목{n}" for n in range(20)]
    first, second = pictures([share | coming | {"name": name} for name in names], f"팔 종목: {', '.join(names)}", f"새로 살 종목: {', '.join(names)}")
    assert f"<dt>팔 종목</dt><dd>{', '.join(names)}</dd>" in sections(first)[2] and "<dd>종목0, 종목1, 종목2, 종목3 외\u00a016종목</dd>" in sections(first)[2]
    # No share is lost where one picture is not enough.
    names = [f"종목{n}" for n in range(60)]
    _, *others = pictures([share | {"name": name} for name in names], "새로 살 종목: 종목0")
    assert len(others) == 3 and all(sum(photo.png.decode().count(f"<span>{name}<") for photo in others) == 1 for name in names)


def test_the_notes_are_folded_away_under_a_picture_which_is_not_lost_for_them(tmp_path, monkeypatch):
    monkeypatch.setenv("TELEGRAM_BOT_TOKEN", "t")
    monkeypatch.setenv("TELEGRAM_CHAT_ID", "c")
    calls, strict = [], []

    class Response:
        def __init__(self, status):
            self.status_code = status

        def json(self):
            return {"ok": self.status_code == 200}

    def post(url, *, data, files, timeout):
        calls.append(data)
        return Response(400 if strict and "caption_entities" in data else 200)
    monkeypatch.setattr(requests, "post", post)
    photo = card.Photo(b"png", "모더나 😀: 매매 있음", "[듀얼 모멘텀]\n첫째 줄\n\n둘째 줄\n")
    assert delivery.deliver([photo], scope="one", receipt=tmp_path / "r.json") == 0
    [sent] = calls
    [quote] = json.loads(sent["caption_entities"])
    units = sent["caption"].encode("utf-16-le")  # Telegram counts in these: the face is two
    assert quote["type"] == "expandable_blockquote" and units[2 * quote["offset"]:2 * (quote["offset"] + quote["length"])].decode("utf-16-le") == "[듀얼 모멘텀]\n첫째 줄\n\n둘째 줄"
    # Refused with the quotation it goes out without, and a refusal of that too is a failure.
    strict.append(True)
    assert delivery.deliver([photo], scope="two", receipt=tmp_path / "r.json") == 0 and len(calls) == 3 and "caption_entities" not in calls[-1] and "둘째 줄" in calls[-1]["caption"]
    monkeypatch.setattr(requests, "post", lambda url, **kw: Response(400))
    assert delivery.deliver([photo], scope="three", receipt=tmp_path / "r.json") == 1
    # Notes that are too long for a caption lose whole lines, and a picture without notes has no quotation.
    [long, _] = delivery._captions("제목", "\n".join(f"{n} {'가' * 50}" for n in range(40)))
    assert 900 < len(long["caption"]) <= delivery.CAPTION and re.search(r"\n\d+ 가{50}$", long["caption"])
    assert delivery._captions("제목", "") == [{"caption": "제목"}]


def test_a_return_is_rounded_as_the_site_rounds_it():
    assert [orders.pct_text(v) for v in (3.25, -3.25, 1.15, 0.04, -0.04, 1234.56, None)] == ["+3.3%", "-3.3%", "+1.1%", "0.0%", "0.0%", "+1,234.6%", "–"]


def test_a_picture_that_telegram_would_refuse_goes_out_as_text(monkeypatch):
    """Width and height together may come to 10,000 pixels."""
    monkeypatch.undo()  # the real card.render, in a browser
    try:
        [png] = card.render([card.lead("오늘 할 일", False)])
    except Exception as error:  # noqa: BLE001 - no browser or typeface on this computer
        pytest.skip(str(error)[:80])
    assert png.startswith(b"\x89PNG") and int.from_bytes(png[16:20], "big") == 1080
    long = "<p>가</p>" * 200
    assert delivery.pictures(lambda: card.render([long]), lambda: ["text"]) == ["text"]
