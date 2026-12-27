"""verdict/portfolio/ledger.py keeps the engine's account share by share: what the shares have added is what the account has made."""

import numpy as np
import pandas as pd
import pytest

from verdict.factory import live, track
from verdict.factory.followed import DUAL, TOP3
from verdict.portfolio import ledger

DAYS = pd.bdate_range("2025-10-01", "2026-12-18")
SHARES = [f"US_{chr(65 + n)}" for n in range(26)]  # more than either strategy holds, as there always are


@pytest.fixture
def quotes(monkeypatch):
    """Shares that move by a few percent a day, now and then without an open, and one that is taken off the market."""
    draw = np.random.default_rng(7)
    won = 100 * np.exp(np.cumsum(draw.normal(0.001, 0.03, (len(DAYS), len(SHARES))), axis=0))
    opened = won * np.exp(draw.normal(0, 0.01, won.shape))
    opened[draw.random(won.shape) < 0.02] = 0.0
    dead = np.zeros(won.shape, bool)
    dead[200:, 7] = True
    monkeypatch.setattr(track, "outside", lambda plan, days: np.where(np.arange(len(days)) % 2, 0.004, -0.002))
    return live.Quotes(DAYS, SHARES, {}, np.ones(won.shape, bool), won, opened, dead, [])


def records(one, picked):
    """A decision every ten sessions: each part of the money is asked in turn."""
    out = []
    for n, t in enumerate(range(20, len(DAYS), 10)):
        after, day = one.plan.after[n % len(one.plan.after)], f"{DAYS[t]:%Y-%m-%d}"
        out.append({"as_of": day, "parts": {after: {"after": after, "day": day, "shares": picked(n)}}})
    return out


@pytest.mark.parametrize("one", (TOP3, DUAL), ids=lambda one: one.key)
def test_the_days_of_all_shares_add_up_to_the_engines_own_line(one, quotes):
    draw = np.random.default_rng(3)
    told = records(one, lambda n: [] if one is DUAL and n % 7 == 6 else [SHARES[j] for j in draw.choice(len(SHARES), one.plan.hold, replace=False)])
    total, made = ledger.account(one, told, quotes)
    line = track.follow(one, told, quotes)
    assert total.to_numpy() == pytest.approx(line.to_numpy()[1:], abs=1e-12) and list(total.index) == list(line.index[1:])
    assert made.sum(axis=1).cumsum().to_numpy() == pytest.approx(total.to_numpy() - 1, abs=1e-12)


def test_what_a_share_has_made_belongs_to_the_purchase_that_was_held(quotes):
    told = records(TOP3, lambda n: ["US_A", "US_B", "US_C"] if n % 2 else ["US_A", "US_D", "US_E"])
    picks = [{"market": "US", "ticker": "D", "name": "D", "entry_date": entry, "price": 1, "exit_date": out, "last": 1, "return_pct": 0} for entry, out in (("2026-11-02", None), ("2025-10-30", "2026-10-30"))]
    out, (total, made) = ledger.year(TOP3, told, quotes, picks), ledger.account(TOP3, told, quotes)
    assert out["since"] == "2025-12-18" and [p["exit_date"] for p in out["picks"]] == [None, "2026-10-30"]  # the same day a year ago, as the pages count one
    share = made.loc[made.index > out["since"], "US_D"].sum() / total[out["since"]] * 100
    assert sum(p["made_pct"] for p in out["picks"]) == pytest.approx(share, abs=0.002)


def test_nothing_is_said_before_a_session_has_followed(quotes):
    pick = {"market": "US", "ticker": "A", "name": "A", "entry_date": None, "price": None, "exit_date": None, "last": 1, "return_pct": None}
    day = f"{DAYS[-1]:%Y-%m-%d}"
    assert ledger.year(TOP3, [{"as_of": day, "parts": {0: {"after": 0, "day": day, "shares": ["US_A"]}}}], quotes, [pick]) == {"since": day, "picks": [{**pick, "made_pct": None}]}
