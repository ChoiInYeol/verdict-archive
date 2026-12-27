"""Strategy files in, their record out. The format is in verdict/factory/spec.py, the method in docs/ALPHA-FACTORY.md.

    uv run va factory build [LIST ...]  # the price arrays, after new data (about a minute; private, cache/factory)
    uv run va factory check KEY         # can the file be read, and what has it done as written, year by year?
    uv run va factory windows           # choose anew each year from strategies/pool-signals.toml, and judge every file that is not on the board (two minutes; seconds while the sweep is still good)
    uv run va factory past [KEY ...]    # what the strategies on the board did until they were put there, once for each rule (factory/past.py; a minute)
    uv run va factory accounts [america]  # what companies earned and own: Korea's files from OpenDART's page, or all American ones anew (market/accounts.py)
    uv run va factory exits             # the followed strategies with stops and profit targets added (factory/exits.py; seconds)

`windows` keeps every setting of the sweep in cache/factory/sweeps, runs it again only when the file, the prices or the engine have
changed, and writes data/gold/market/factory_years.json, which both factory pages are made of (verdict/site/factory.py). `exits` writes
data/gold/strategy/exits.json for the pages of the two strategies.
"""
from __future__ import annotations

import argparse
import json

from verdict import lake
from verdict.factory import exits, expr, panel, past, spec, study, windows
from verdict.factory.followed import DUAL
from verdict.files import replace_atomic
from verdict.market.shares import FEWEST

SWEPT = "pool-signals"


def plain(value):
    """JSON without numpy, four decimals."""
    if isinstance(value, dict):
        return {k: plain(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [plain(v) for v in value]
    return round(value, 4) if isinstance(value, float) else value


def check(key: str) -> int:
    s = spec.load(key)
    plan = s.plan()
    held, found = study.run(plan), windows.alone(s)
    years = [year for year, gap in zip(found["tested"], found["years"]) if gap is not None]
    print(json.dumps(plan.__dict__, ensure_ascii=False, indent=1))
    print(f"\n{s.doc['name']}: 평균 {held['count']:.1f}종목, 주식 비중 {held['invested']:.0f}%, 연 회전율 {held['turnover']:.0f}%")
    print(f"  매수 {traded(study.outcome(held['trades']['made'].tolist()))}")
    print(f"  {years[0]}~{years[-1]}년 CAGR {found['cagr']:.1f}%, 코스피보다 연 {found['gap']:+.1f}%p ({'우연으로 보기 어려움' if found['sure'] else '우연일 수 있음'}), 앞선 해 {len(years)}년 중 {found['ahead']}년")
    for names, gaps in ((found["tested"], found["years"]), (windows.STATES, found["states"])):
        print("  " + "  ".join(f"{name} {'없음' if gap is None else f'{gap:+.1f}'}" for name, gap in zip(names, gaps)))
    return 0


def judge() -> int:
    # Those on the board have pages of their own. The mean of fewer than FEWEST shares may not be published from the private prices.
    files = [s for s in spec.every() if s.key != SWEPT and (not s.show or s.key == DUAL.spec.key) and s.plan().hold >= FEWEST]
    found = plain(windows.judge(spec.load(SWEPT), DUAL.spec, files, lambda done, of: print(f"  {done:,} / {of:,}", flush=True)))
    replace_atomic(lake.GOLD_FACTORY, lambda fh: json.dump(found, fh, ensure_ascii=False, separators=(",", ":"), allow_nan=False))
    print(f"wrote {lake.rel(lake.GOLD_FACTORY)}: {found['settings']:,} settings, {len(found['combos'])} on the map, {len(found['tested'])} years looked at, to {found['as_of']}")
    return 0


def traded(own: dict) -> str:
    """The purchases of a rule as traders count them."""
    if not (own["won"] and own["avg_loss_pct"]):
        return f"{own['scored']:,}건, 이익 {own['won']:,}건"
    rate, payoff = own["won"] / own["scored"], own["avg_gain_pct"] / -own["avg_loss_pct"]
    return f"{own['scored']:,}건, 승률 {100 * rate:.0f}%, 평균 이익 {own['avg_gain_pct']:+.1f}%, 평균 손실 {own['avg_loss_pct']:+.1f}%, 손익비 {payoff:.1f}, TPI {rate * (1 + payoff):.1f}"


def sell() -> int:
    page, found = exits.judge()
    replace_atomic(lake.GOLD_EXITS, lambda fh: json.dump(plain(page), fh, ensure_ascii=False, indent=1, allow_nan=False))
    for key, table in found.items():
        print(f"\n{key}, {page['since'][:4]}~{page['as_of']}: 연 % 2020~2023년, 2024년부터, 최대 낙폭 %")
        for way, own in table.items():
            print(f"  {way:14s} {own['early']:6.1f} {own['late']:6.1f} {own['mdd']:6.1f}   {traded(own)}")
    print(f"\nwrote {lake.rel(lake.GOLD_EXITS)}")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(prog="va factory", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("do", choices=("build", "check", "windows", "past", "accounts", "exits"))
    parser.add_argument("keys", nargs="*")
    args = parser.parse_args()
    if args.do == "build":
        for name in args.keys or panel.UNIVERSES:
            print(lake.rel(panel.build(name)))
        return 0
    if args.do == "windows":
        return judge()
    if args.do == "exits":
        return sell()
    if args.do == "accounts":
        from verdict.market import accounts
        return accounts.main(args.keys)
    if args.do == "past":
        for s in [spec.load(key) for key in args.keys] or [s for s in spec.shown() if not s.mix and "follow" not in s.doc and not past.kept(s)]:
            found = past.keep(s)
            print(f"{s.key} on {found['panel']}: {found['before']['from'] if found['before'] else found['dates'][0]} to {found['dates'][-1]}, 100 before 2020 became {found['values'][-1]}", flush=True)
        return 0
    if len(args.keys) != 1:
        parser.error("check needs one strategy file")
    return check(args.keys[0])


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (spec.SpecError, expr.FormulaError) as problem:
        raise SystemExit(f"전략 파일을 고쳐야 합니다: {problem}") from None
