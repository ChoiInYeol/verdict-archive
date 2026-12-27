"""Telegram messages as pictures with a short caption: long text is hard to read in a chat.

A card is a small HTML page rasterized by Playwright's Chromium (the collectors' browser) in Pretendard, the site's typeface, from
node_modules. It looks as the bot's pictures do (apps/web/lib/telegram/image.tsx): no line, box or frame parts one thing from
another, only room does, every other row of a sheet is shaded, and there are no sentences. The senders fall back to their text messages when a card cannot
be drawn.
"""
from __future__ import annotations

import base64
import html
from dataclasses import dataclass

from verdict import lake

FONTS = lake.ROOT / "node_modules" / "pretendard" / "dist" / "web" / "static" / "woff2"
WIDTH, SCALE = 540, 2  # CSS pixels, and how many of the picture's stand for each
LARGEST = 10_000  # width and height together: Telegram refuses a larger photo
COLORS = {"top3": "#6a4ce2", "dual": "#00897a"}  # of the strategies, as on the site
CSS = """
*{box-sizing:border-box;margin:0;font-weight:inherit}
body{background:#fff;color:#11171d;font:400 17px/1.45 Pretendard;word-break:keep-all;overflow-wrap:anywhere;width:%dpx}
main{padding:38px}
header,h2,.pairs p{display:flex;justify-content:space-between}
header,h2 span,dt,small{font-size:14px;font-weight:400;color:#6b7178}
section{margin-top:52px}
header+section{margin-top:30px}
h2{align-items:center;font-size:19px;font-weight:700;line-height:1.3}
h2 b::before{content:"";display:inline-block;width:9px;height:9px;margin-right:8px;border-radius:5px;background:var(--own);vertical-align:.12em}
.lead{margin-top:9px;font-size:30px;font-weight:700;line-height:1.26;letter-spacing:-.02em;white-space:nowrap}
*+.lead~.lead{margin-top:32px}
mark{color:inherit;padding:0 5px;margin-left:-5px;background:linear-gradient(transparent 58%%,#ffe291 58%%,#ffe291 92%%,transparent 92%%)}
.said{margin-top:14px}
.names{display:grid;grid-template-columns:max-content 1fr;gap:7px 14px;align-items:baseline;margin-top:20px}
.names dd{font-weight:700}
.facts{display:grid;grid-template-columns:195px 130px 1fr;margin-top:28px}
.facts dd{margin:2px 0;font-size:20px;font-weight:700;line-height:1.25;letter-spacing:-.01em}
.facts small{font-size:13px}
table{width:calc(100%% + 16px);margin:22px -8px 0;border-collapse:separate;border-spacing:0}
th,td{height:29px;padding:0 0 0 20px;font-size:14.5px;text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}
th{height:22px;font-size:12px;font-weight:400;color:#6b7178}
th:first-child,td:first-child{width:100%%;max-width:0;padding-left:8px;overflow:hidden;text-overflow:ellipsis;font-weight:700;text-align:left;border-radius:4px 0 0 4px}
th:last-child,td:last-child{padding-right:8px;border-radius:0 4px 4px 0}
.group td{height:34px;padding-top:6px;font-size:12.5px}
.odd td{background:#f4f5f6}
td.up,td.down{font-weight:700}
.pairs{display:grid;grid-template-columns:1fr 1fr;gap:7px 32px;margin-top:24px}
.pairs p{font-size:14px;color:#6b7178;white-space:nowrap}
.pairs b{color:#11171d;font-weight:700}
.up{color:#cc2827}
.down{color:#1d60bc}
.quiet{color:#6b7178}
""" % WIDTH


@dataclass(frozen=True)
class Photo:
    png: bytes
    caption: str


def e(value: object) -> str:
    return html.escape(str(value))


def way(figure: str) -> str:
    """Red for a gain, blue for a loss."""
    return {"+": "up", "-": "down"}.get(figure[:1], "")


def title(name: str, key: str, stamp: str = "") -> str:
    """A strategy's name behind its colour."""
    return f'<h2 style="--own:{COLORS[key]}"><b>{e(name)}</b><span>{e(stamp)}</span></h2>'


def lead(text: str, todo: bool) -> str:
    """What there is to do in a few large words, under the stroke of a marker; grey when there is nothing."""
    return f'<p class="lead"><mark>{e(text)}</mark></p>' if todo else f'<p class="lead quiet">{e(text)}</p>'


def said(lines: list[str]) -> str:
    """What has to be understood, in both languages."""
    return "".join(f'<p class="said">{e(line)}</p>' for line in lines)


def names(rows: list[tuple[str, str]]) -> str:
    """BUY and what is bought."""
    return f'<dl class="names">{"".join(f"<dt>{e(label)}</dt><dd>{e(text)}</dd>" for label, text in rows)}</dl>'


def pairs(rows: list[tuple[str, str]]) -> str:
    """Two in a row: a label and its figure."""
    return f'<div class="pairs">{"".join(f"<p><span>{e(label)}</span><b>{e(text)}</b></p>" for label, text in rows)}</div>' if rows else ""


def facts(rows: list[tuple[str, str, str, str]]) -> str:
    """Up to three figures side by side: label, figure, a small note, and how the figure looks (`way`, or quiet for what is only compared with)."""
    return f'<dl class="facts">{"".join(f"<div><dt>{e(label)}</dt><dd class={look or "plain"}>{e(figure)}</dd><small>{e(note)}</small></div>" for label, figure, note, look in rows)}</dl>'


def sheet(heads: list[str], rows: list[list[str]]) -> str:
    """Rows as in a spreadsheet, every other one shaded, under what stands over each column. A row of one cell is the head of a group."""
    out, shaded = "", True
    for row in rows:
        if len(row) == 1:
            out, shaded = f'{out}<tr class="group"><td colspan="{len(heads)}">{e(row[0])}</td></tr>', True
            continue
        out += f"<tr{' class=odd' if shaded else ''}>{''.join(f'<td class={way(cell) or "plain"}>{e(cell)}</td>' for cell in row)}</tr>"
        shaded = not shaded
    return f"<table><thead><tr>{''.join(f'<th>{e(head)}</th>' for head in heads)}</tr></thead><tbody>{out}</tbody></table>"


def render(cards: list[str]) -> list[bytes]:
    """Each card's HTML body as a PNG. Raises if the browser or the typeface is missing, or if Telegram would refuse the picture."""
    from playwright.sync_api import sync_playwright

    faces = "".join(
        f"@font-face{{font-family:Pretendard;font-weight:{weight};src:url(data:font/woff2;base64,"
        f"{base64.b64encode((FONTS / f'Pretendard-{name}.woff2').read_bytes()).decode()}) format('woff2')}}"
        for name, weight in (("Regular", 400), ("Bold", 700)))
    out = []
    with sync_playwright() as p:
        browser = p.chromium.launch()
        try:
            page = browser.new_page(viewport={"width": WIDTH, "height": 600}, device_scale_factor=SCALE)
            for body in cards:
                body = body.replace("S&amp;P 500", "S&amp;P&nbsp;500")  # one name, never over two lines
                page.set_content(f'<!doctype html><html lang="ko"><head><meta charset="utf-8"><style>{faces}{CSS}</style></head><body><main>{body}</main></body></html>')
                if not page.evaluate("Promise.all([400, 700].map((weight) => document.fonts.load(`${weight} 16px Pretendard`))).then((all) => all.every((faces) => faces.length))"):
                    raise RuntimeError("Pretendard did not load")
                if (size := SCALE * sum(page.locator("main").bounding_box()[side] for side in ("width", "height"))) > LARGEST:
                    raise RuntimeError(f"{size:,.0f} pixels wide and high, more than the {LARGEST:,} that Telegram takes")
                out.append(page.locator("main").screenshot(type="png"))
        finally:
            browser.close()
    return out
