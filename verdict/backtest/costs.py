"""Trading costs of every backtest engine, in one place.

Selling pays the Korean securities transaction tax. Both directions pay slippage and commission, which nobody
can know exactly: published figures use the higher value in FRICTIONS, and the lab's own screen shows both.
The tax is charged on US shares too: they have none, but a Korean account pays for the currency exchange.
Index parking is an ETF trade: no tax. The paper account froze its own costs when it opened (portfolio/account/rules.py).

What goes in and out of a fund every day (factory/trade.py) sends its orders into the auctions, where there is no spread to pay, and lives on the
commission: 0.015% an order at Korean brokers' online rates, 0.1% for American funds. Its page tells what the higher ones would leave.
"""
from __future__ import annotations

from dataclasses import dataclass

SELL_TAX = 0.002
FRICTIONS = (0.0005, 0.001)  # slippage + commission, each way


@dataclass(frozen=True)
class Costs:
    buy: float
    sell: float
    park: float


def case(friction: float) -> Costs:
    return Costs(buy=friction, sell=friction + SELL_TAX, park=friction)


BASE = case(max(FRICTIONS))
FUND = {"KR": (0.00015, 0.0005, 0.001), "US": (0.001, 0.0025)}  # an order: the one that counts, and those it is shown with
