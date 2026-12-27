"""What companies earned and own, quarter by quarter, and the day from which it was known: the fields `earnings` and `equity` of a formula.

    earnings    net income of the last four quarters that belongs to the shareholders
    equity      their part of the net worth at the end of the last quarter
    count       shares there are, on the basis of the filing (America only: Korea's market values are in the marcap archive)

America: every figure as it was first filed with the SEC, from data.sec.gov, which is free for all to use. The table is in data/silver, and
`refresh` asks again for the members of the indexes that may have reported since.
Korea: OpenDART's bulk files of all statements, which its page gives to a browser only. They hold the figures of today, so a report that was
corrected later shows the correction, but it counts from the day the first version was received. Its terms do not say whether figures
may be passed on: files and table stay in cache/, and nothing but ranks and chosen shares leaves it. The evening's decisions take
the same two figures from Naver's PER and PBR (`tonight`), and need neither.

    uv run va factory accounts           # Korea: fetch what is missing on the page and build the table anew
    uv run va factory accounts america   # the American table anew, all companies; about five minutes
"""
from __future__ import annotations

import csv
import gzip
import json
import re
import time
import urllib.error
import urllib.request
import zipfile
from collections.abc import Iterable, Iterator
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
from pathlib import Path

import numpy as np
import pandas as pd

from verdict import lake
from verdict.files import replace_atomic

FIELDS = ("earnings", "equity")
COLUMNS = ("share", "end", "filed", *FIELDS, "count")
OLD = 330  # sessions a figure counts without a newer one: a year's report, its deadline and some patience
AGENT = "generic-research-script"  # who asks, without anybody's name


def on(table: pd.DataFrame, days: pd.DatetimeIndex, shares: list[str], names: Iterable[str] = FIELDS) -> dict[str, np.ndarray]:
    """The newest figures known at the close of each day, day by share. What was filed on a day counts from the next session on, for nobody
    says at what hour it came."""
    out = {name: np.full((len(days), len(shares)), np.nan) for name in names}
    at = {share: j for j, share in enumerate(shares)}
    for share, own in table.sort_values(["share", "filed", "end"]).groupby("share"):
        if share not in at:
            continue
        own = own[own["end"] >= own["end"].cummax()]  # an old quarter filed late is no news
        rows = np.searchsorted(days, own["filed"].to_numpy(), side="right")
        for name in names:
            line = out[name][:, at[share]]
            for start, value in zip(rows, own[name].to_numpy(np.float64)):
                line[start:] = value
                line[start + OLD:] = np.nan
    return out


# ── America ──────────────────────────────────────────────────────────────────

FACTS = "https://data.sec.gov/api/xbrl/companyfacts/CIK{:010d}.json"
PROFIT = ("NetIncomeLoss", "NetIncomeLossAvailableToCommonStockholdersBasic", "ProfitLoss")
WORTH = ("StockholdersEquity", "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest")
COUNT = (("dei", "EntityCommonStockSharesOutstanding"), ("us-gaap", "WeightedAverageNumberOfDilutedSharesOutstanding"), ("us-gaap", "WeightedAverageNumberOfSharesOutstandingBasic"))
QUARTER, YEAR = (75, 125), (350, 380)  # days: 12 to 17 weeks, and a year of 52 or 53
SINCE = pd.Timestamp("2015-06-30")
WAIT = 105  # days after a quarter's end the next one ends and may be told
FEW = 2e6  # no company of the indexes has fewer shares
MEETING = ("14A", "14C")  # invitations to the yearly meeting repeat a figure two months later, under a tag of their own
QUIET = 5  # companies in a row without an answer: then the SEC is not there, and the evening does not wait for the other five hundred
THEN = 60  # days after the first filing that told of a period in which another one, or a correction of it, is of the same time


def ciks() -> dict[str, list[int]]:
    """A share's numbers at the SEC, the present one first and then those its company had before a change of its holding company. The SEC gives
    its list of tickers to no program, so ours was put together once, by its table or by the company's name."""
    with lake.SILVER_CIKS.open(encoding="utf-8") as fh:
        return {f"US_{row['ticker']}": [int(n) for n in row["cik"].split()] for row in csv.DictReader(fh)}


def america() -> pd.DataFrame:
    return pd.read_parquet(lake.SILVER_US_ACCOUNTS)


def refresh(shares: Iterable[str], today: pd.Timestamp) -> pd.DataFrame:
    """The American table with what these companies have filed since, written if anything is new. Only those are asked that may have told
    of another quarter: before a decision, not every night."""
    table, numbers = america(), ciks()
    last = table.groupby("share")["end"].max()
    due = [share for share in sorted(shares) if share in numbers and (share not in last.index or last[share] + pd.Timedelta(days=WAIT) < today)]
    fresh = _filed({share: numbers[share] for share in due}, _ask)
    new = (pd.concat([table, fresh]) if len(fresh) else table).drop_duplicates(["share", "end"], keep="first").sort_values(["share", "end"], ignore_index=True)  # a figure once known stays
    if len(new) > len(table):
        _keep(new, lake.SILVER_US_ACCOUNTS)
    print(f"accounts: {len(due)} American companies asked, {len(new) - len(table)} new quarters")
    return new


def _keep(table: pd.DataFrame, path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    replace_atomic(path, lambda fh: table.to_parquet(fh.buffer, compression="zstd", index=False))


def _ask(cik: int) -> bytes | None:
    """All a company has filed, or None where the SEC has nothing. It allows ten questions a second; two at a time with a pause stay far below."""
    for again in range(3):
        time.sleep(0.35 * (1 + 10 * again))
        try:
            with urllib.request.urlopen(urllib.request.Request(FACTS.format(cik), headers={"User-Agent": AGENT, "Accept-Encoding": "gzip"}), timeout=20) as answer:
                return gzip.decompress(answer.read())
        except urllib.error.HTTPError as refused:
            if refused.code == 404:
                return None
            if refused.code in (401, 403, 429) or again == 2:
                raise
        except OSError:
            if again == 2:
                raise
    return None


def _filed(wanted: dict[str, list[int]], ask) -> pd.DataFrame:
    """The quarters of these companies. What was known of one that does not answer stands; once the SEC says no, or nothing at all, no other is
    asked for."""
    silent, quiet = {}, 0

    def one(share: str) -> pd.DataFrame:
        nonlocal quiet
        if quiet >= QUIET or any(getattr(why, "code", None) in (401, 403, 429) for why in list(silent.values())):
            return pd.DataFrame(columns=COLUMNS)
        try:
            bodies = [body for cik in wanted[share] if (body := ask(cik)) is not None]
        except OSError as why:
            silent[share], quiet = why, quiet + 1
            return pd.DataFrame(columns=COLUMNS)
        quiet = 0
        return quarters([json.loads(body).get("facts", {}) for body in bodies]).assign(share=share) if bodies else pd.DataFrame(columns=COLUMNS)
    with ThreadPoolExecutor(2) as pool:
        found = [table for table in pool.map(one, wanted) if len(table)]
    for share, why in list(silent.items())[:1]:
        print(f"::warning::accounts: {len(silent)} of {len(wanted)} American companies gave no answer, first {share[3:]}: {why}; what was known of them stands")
    return pd.concat(found)[list(COLUMNS)] if found else pd.DataFrame(columns=COLUMNS)


def _first(facts: list[dict], tags: Iterable[tuple[str, str]], flow: bool, unit: str = "USD") -> pd.DataFrame:
    """start, end, val, filed: every period once, as it was first filed, by the first of the `tags` that were used then. Later filings repeat
    it, corrected or not, and some put it under another tag years afterwards."""
    rows = [{"tag": place, "accn": fact["accn"], "start": fact.get("start"), "end": fact["end"], "val": fact["val"], "filed": fact["filed"]}
            for place, (family, tag) in enumerate(tags) for own in facts for fact in own.get(family, {}).get(tag, {}).get("units", {}).get(unit, ()) if ("start" in fact) == flow and not fact["form"].endswith(MEETING)]
    table = pd.DataFrame(rows, columns=["tag", "accn", "start", "end", "val", "filed"])
    table = table.assign(**{name: pd.to_datetime(table[name]) for name in ("start", "end", "filed")})
    table = table[table["end"] >= SINCE - pd.DateOffset(years=2)]
    period = ["start", "end"] if flow else ["end"]
    table = table[table["filed"] <= table.groupby(period, dropna=False)["filed"].transform("min") + pd.Timedelta(days=THEN)]
    return table.sort_values(["tag", "filed", "accn"], kind="stable").drop_duplicates(period)[["start", "end", "val", "filed"]]


def alone(facts: pd.DataFrame) -> pd.DataFrame:
    """Quarters alone, as told or as one stretch since the year began less the shorter one, whichever was known first. A fourth quarter is
    usually the second kind: the year less nine months, known on the day the later of the two was filed."""
    days = (facts["end"] - facts["start"]).dt.days + 1
    pairs = facts.merge(facts, on="start", suffixes=("", "_less"))
    pairs = pairs[(pairs["end"] - pairs["end_less"]).dt.days.between(*QUARTER)]
    less = pd.DataFrame({"start": pairs["end_less"] + pd.Timedelta(days=1), "end": pairs["end"], "val": pairs["val"] - pairs["val_less"], "filed": pairs[["filed", "filed_less"]].max(axis=1)})
    return pd.concat([facts[days.between(*QUARTER)], less]).sort_values(["end", "filed"], kind="stable").drop_duplicates("end").reset_index(drop=True)


def last_year(facts: pd.DataFrame) -> pd.DataFrame:
    """end, val, filed: the sum of the four quarters to each end, or the year as it was told where they cannot be told apart."""
    one = alone(facts)
    four = one.assign(begin=one["start"].shift(3), val=one["val"].rolling(4).sum(), filed=pd.concat([one["filed"].shift(k) for k in range(4)], axis=1).max(axis=1))
    whole = facts[((facts["end"] - facts["start"]).dt.days + 1).between(*YEAR)]
    four = four[((four["end"] - four["begin"]).dt.days + 1).between(*YEAR)]
    return pd.concat([whole, four])[["end", "val", "filed"]].sort_values(["end", "filed"], kind="stable").drop_duplicates("end").reset_index(drop=True)


def quarters(facts: list[dict]) -> pd.DataFrame:
    """One row for each quarter whose earnings and net worth are both known, `filed` on the day the later of them came."""
    profit = last_year(_first(facts, [("us-gaap", tag) for tag in PROFIT], flow=True)).rename(columns={"val": "earnings"})
    worth = _first(facts, [("us-gaap", tag) for tag in WORTH], flow=False).rename(columns={"val": "equity", "filed": "filed_worth"})
    table = profit.merge(worth[["end", "equity", "filed_worth"]], on="end")
    table["filed"] = table[["filed", "filed_worth"]].max(axis=1)
    # That of the filing that told of the quarter, or of the one before it.
    table = pd.merge_asof(table.sort_values("filed"), counted(facts), on="filed", tolerance=pd.Timedelta(days=200))
    return table[table["end"] >= SINCE].sort_values("end")[list(COLUMNS[1:])]


def counted(facts: list[dict]) -> pd.DataFrame:
    """filed, count: how many shares there are, by the page in front of each filing. That number is typed by hand: some are in thousands, some are
    those of an empty company before a merger. One that fits neither the quarter's average, which is in the same filing, nor the number
    before it gives way to that average, or to the number before. What only foreign companies file is left out: it does not say how many
    shares one that is listed in New York stands for."""
    here = [{family: {tag: {"units": {unit: [f for f in own if f["form"].startswith("10-")] for unit, own in body["units"].items()}} for tag, body in tags.items() if (family, tag) in COUNT}
             for family, tags in own.items()} for own in facts]
    told = pd.concat([own.assign(place=place) for place, tag in enumerate(COUNT) if len(own := _first(here, [tag], flow=tag[0] == "us-gaap", unit="shares"))] or [pd.DataFrame(columns=["end", "filed", "val", "place"])])
    told = told[told["val"] >= FEW].sort_values("end").drop_duplicates(["filed", "place"], keep="last").pivot(index="filed", columns="place", values="val").reindex(columns=range(len(COUNT))).astype(float)

    def fits(number: float, *others: float) -> bool:
        there = [other for other in others if other == other]
        return not there or any(0.6 * other < number < 3 * other for other in there)
    out, last = [], np.nan
    for front, average in zip(told[0], told[1].fillna(told[2])):
        if not fits(front, average, last) or front != front:
            front = average if front != front or fits(average, last) else last
        out.append(last := front if front == front else last)
    return pd.DataFrame({"filed": pd.to_datetime(told.index), "count": np.array(out, float)})


# ── Korea ────────────────────────────────────────────────────────────────────

PAGE = "https://opendart.fss.or.kr/disclosureinfo/fnltt/dwld/main.do"
FILES, KOREA = lake.ACCOUNTS_CACHE / "dart", lake.ACCOUNTS_CACHE / "kr.parquet"
FINANCIALS = lake.ACCOUNTS_CACHE / "finance.csv"  # banks, insurers and brokers are in the files from 2023 on. Their years before were read once, on 2026-12-28, from the summaries in their yearly reports
LISTS = lake.RESEARCH_CACHE / "sources" / "dart_lists" / "filed"  # pages of every quarterly report since 2016, with the day it was received
KINDS = {"1분기보고서": 1, "반기보고서": 2, "3분기보고서": 3, "사업보고서": 4}
DEADLINE = {1: 45, 2: 45, 3: 45, 4: 90}  # days after the period's end, by law
OWN = {"profit": (r"ifrs(?:-full)?_ProfitLossAttributableToOwnersOfParent", r"ifrs(?:-full)?_ProfitLoss"),
       "worth": (r"ifrs(?:-full)?_EquityAttributableToOwnersOfParent", r"ifrs(?:-full)?_Equity")}
FINANCE = ("_금융기타", "_보험", "_은행", "_증권")


def korea() -> pd.DataFrame:
    return pd.read_parquet(KOREA)


def fetch_korea() -> Iterator[str]:
    """The page answers a browser and nothing else, so a browser presses each button once, one after the other."""
    from playwright.sync_api import sync_playwright
    FILES.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        page = browser.new_context(accept_downloads=True, locale="ko-KR").new_page()
        page.goto(PAGE, wait_until="networkidle", timeout=60_000)
        names = sorted(set(re.findall(r"\d{4}_[1-4]Q_(?:PL|BS)_\d+\.zip", page.content())))
        lacking = [name for name in names if not any(FILES.glob(f"{name[:10]}*.zip"))]
        yield f"OpenDART: {len(names)} files, {len(lacking)} to fetch"
        for name in lacking:
            with page.expect_download(timeout=90_000) as got:
                page.evaluate("name => window.location.href = '/cmm/downloadFnlttZip.do?fl_nm=' + name", name)
            got.value.save_as(FILES / f"{name}.part")
            (FILES / f"{name}.part").rename(FILES / name)
            yield f"  {name}"
            time.sleep(2)
        browser.close()


def _rows(path: Path) -> list[tuple]:
    """code, consolidated, end, kind, whether it is the shareholders' own part, the figure since the year began, the same a year before. The file names inside
    and the text are in Korea's old code page. A company that is not listed has no code, and amounts in other money are left out."""
    what, out = "worth" if "_BS_" in path.name else "profit", []
    wanted = re.compile(rb"^.*\t(?:" + "|".join(OWN[what]).encode() + rb")\t.*$", re.M)
    with zipfile.ZipFile(path) as z:
        for info in sorted(z.infolist(), key=lambda info: info.filename):
            name = info.filename if info.flag_bits & 0x800 else info.filename.encode("cp437").decode("cp949", "replace")
            for line in wanted.findall(z.read(info)):
                c = [cell.strip() for cell in line.decode("cp949", "replace").split("\t")]
                kind, code = KINDS.get(c[8]), re.fullmatch(r"\[([0-9A-Z]{6})\]", c[1])
                if kind is None or code is None or c[9] != "KRW":
                    continue
                cells = [float(v.replace(",", "")) if re.fullmatch(r"-?[\d,]+", v) else None for v in (*c[12:18], *[""] * 6)][:6]
                if what == "worth" or any(word in name for word in FINANCE):
                    now, ago = cells[0], cells[1] if what == "profit" and kind == 4 else None
                elif kind == 4:
                    now, ago = cells[1], cells[4]
                else:
                    now, ago = (cells[1], cells[3]) if cells[1] is not None else (cells[0], cells[2]) if kind == 1 else (None, None)
                out.append((code[1], "연결" in name, c[7], kind, "Owners" in c[10], now, ago))
    return out


def build_korea() -> pd.DataFrame:
    """The table of every listed company since 2015, by the day its reports were first received."""
    files = {what: sorted(FILES.glob(f"*_{kind}_*.zip")) for what, kind in zip(FIELDS, ("PL", "BS"))}
    finance = pd.read_csv(FINANCIALS, dtype={"code": str})
    with ProcessPoolExecutor(8) as pool:
        found = {what: pd.DataFrame([*(row for rows in pool.map(_rows, paths) for row in rows), *((code, True, end, 4, True, figure, None) for code, end, figure in zip(finance["code"], finance["end"], finance[what]))], columns=["code", "group", "end", "kind", "own", "now", "ago"]) for what, paths in files.items()}
    profit, worth = (_one(found[what]) for what in FIELDS)
    table = _last_year(profit).merge(worth[["code", "group", "end", "now"]].rename(columns={"now": "equity"}), on=["code", "group", "end"])
    table = table.sort_values("group", ascending=False).drop_duplicates(["code", "end"])  # the group's accounts where there are any
    table = table.assign(share="KR_" + table["code"], filed=_received(table), count=np.nan)
    table = table.dropna(subset=["earnings", "equity"]).sort_values(["share", "end"], ignore_index=True)[list(COLUMNS)]
    _keep(table, KOREA)
    return table


def _one(rows: pd.DataFrame) -> pd.DataFrame:
    """One row for each report: the part of the shareholders of the parent where it is told apart, else the whole."""
    rows = rows.dropna(subset="now").sort_values(["code", "group", "end", "kind", "own"], ascending=[True, True, True, True, False], kind="stable")
    rows = rows.drop_duplicates(["code", "group", "end", "kind"])
    return rows.assign(end=pd.to_datetime(rows["end"]))


def _last_year(rows: pd.DataFrame) -> pd.DataFrame:
    """The year to each report's end: what it tells since the year began, with the whole year before, less the same stretch of that year."""
    told = {(r.code, r.group, r.end, r.kind): r.now for r in rows.itertuples()}
    out = []
    for r in rows.itertuples():
        year = r.now
        if r.kind != 4:
            before = told.get((r.code, r.group, r.end - pd.offsets.MonthEnd(3 * r.kind), 4))
            same = r.ago if r.ago is not None and np.isfinite(r.ago) else told.get((r.code, r.group, r.end - pd.offsets.MonthEnd(12), r.kind))
            year = None if before is None or same is None else r.now + before - same
        out.append((r.code, r.group, r.end, r.kind, year))
    return pd.DataFrame(out, columns=["code", "group", "end", "kind", "earnings"])


def _papers() -> dict[tuple[str, str], pd.Timestamp]:
    """The day the first version of each quarter's report was received, by the lists the study of earnings kept (docs/archive/EARNINGS-AND-LOANS-2026-12.md)."""
    out: dict[tuple[str, str], pd.Timestamp] = {}
    for path in sorted(LISTS.glob("*.json")):
        for row in json.loads(path.read_bytes()).get("list", []):
            title = re.match(r"(?:사업|반기|분기)보고서\((\d{4})\.(\d{2})\)", re.sub(r"\s", "", row["report_nm"]))
            if row["stock_code"] and title:
                out.setdefault((row["stock_code"], f"{title[1]}-{title[2]}"), pd.Timestamp(row["rcept_dt"]))
    return out


def _received(table: pd.DataFrame) -> list[pd.Timestamp]:
    """Else the last day it may be handed in, with four days for weekends and holidays."""
    papers = _papers()
    return [papers.get((code, f"{end:%Y-%m}"), end + pd.Timedelta(days=DEADLINE[kind] + 4)) for code, end, kind in zip(table["code"], table["end"], table["kind"])]


def main(argv: list[str]) -> int:
    if argv == ["america"]:
        table = _filed(ciks(), _ask).sort_values(["share", "end"], ignore_index=True)
        _keep(table, lake.SILVER_US_ACCOUNTS)
    else:
        for line in fetch_korea():
            print(line, flush=True)
        table = build_korea()
    print(f"{table['share'].nunique()} companies, {len(table)} quarters from {table['end'].min():%Y-%m-%d} to {table['end'].max():%Y-%m-%d}")
    return 0
