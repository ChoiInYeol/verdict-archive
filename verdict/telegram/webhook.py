"""Install the command webhook using existing Actions secrets; never logs credential values.

Run via telegram-webhook-setup.yml, which builds the site first. Installs production-only Vercel secrets,
deploys that build, verifies the protected route, then registers Telegram's webhook and command menu.

The webhook secret is new on every run, and the deployment picks it up before Telegram does: if this stops
halfway, the next deployment of the site would refuse Telegram's messages until the workflow is run again.
A build that fails does so before anything here has changed.
"""
from __future__ import annotations

import os
import re
import secrets
import subprocess
import time

import requests

from verdict import lake

WEBHOOK_URL = "https://verdict-archive.vercel.app/api/telegram/webhook"
PUBLIC_COMMANDS = [
    {"command": "today", "description": "오늘 매매 / Trades today"},
    {"command": "orders", "description": "다음 시가, 종가 주문 / Orders at the next open or close"},
    {"command": "portfolio", "description": "보유 종목, 수익률 / Holdings"},
    {"command": "buy", "description": "매수 수량 / Share counts (예: /buy 3000만)"},
    {"command": "trades", "description": "매매 내역 / Buys and sells"},
    {"command": "asset", "description": "자산 변화 / Account value (예: /asset 3000만)"},
    {"command": "return", "description": "수익률 비교 / Strategies vs indexes"},
    {"command": "rank", "description": "전략 순위 / Strategies by return"},
    {"command": "regime", "description": "지금 시장, 이럴 때 잘된 전략 / Market now, what worked"},
    {"command": "strategy", "description": "전략의 수익률, 보유 종목 / One strategy (예: /strategy 한국 모멘텀)"},
    {"command": "cap", "description": "시가총액 순위 / Market cap ranking"},
    {"command": "volume", "description": "거래대금 순위 / Most traded"},
    {"command": "gainers", "description": "상승률, 하락률 순위 / Gainers, losers"},
    {"command": "market", "description": "시장 시가총액 변화 / Market cap over time"},
    {"command": "stock", "description": "종목 분석 / Chart (예: /stock 삼성전자)"},
    {"command": "odds", "description": "목표 확률 / Odds (예: /odds 3000만 월 200만 10억 10년)"},
    {"command": "help", "description": "명령 보기 / Commands"},
]
ADMIN_COMMANDS = PUBLIC_COMMANDS + [{"command": "refresh", "description": "새로 받기 / Refresh"}]

WEB_ROOT = "apps/web"
BUILD = lake.ROOT / ".vercel" / "output"
VERCEL_CLI = "vercel@69.1.0"  # as in refresh-daily.yml


def deploy(token):
    """Upload the build made beforehand. Asking Vercel to build main fails whenever its newest commit is a daily
    refresh: vercel.json skips [prebuilt] commits."""
    done = subprocess.run(["npx", "--yes", VERCEL_CLI, "deploy", "--prebuilt", "--prod", f"--token={token}"], cwd=lake.ROOT, stdout=subprocess.DEVNULL)
    if done.returncode:
        raise RuntimeError("Vercel deployment failed after the secrets changed: run this workflow again")


def api(method, url, *, label, **kwargs):
    """No exception bodies or URLs: Telegram URLs contain the bot token."""
    try:
        response = requests.request(method, url, timeout=30, allow_redirects=False, **kwargs)
        if not response.ok:
            raise RuntimeError(f"{label} failed (HTTP {response.status_code})")
        return response.json()
    except (requests.RequestException, ValueError):
        raise RuntimeError(f"{label} connection/JSON failure") from None


def required(name):
    value = os.environ.get(name, "").strip()
    if not value:
        raise ValueError(f"missing Actions secret/environment: {name}")
    return value


def main():
    read_only = os.environ.get("READ_ONLY", "false").lower() == "true"
    bot = required("TELEGRAM_BOT_TOKEN")
    chat = required("TELEGRAM_CHAT_ID")
    vercel = required("VERCEL_TOKEN")
    project = required("VERCEL_PROJECT_ID")
    team = required("VERCEL_ORG_ID")
    repo = required("GITHUB_REPOSITORY")
    token = os.environ.get("TELEGRAM_ACTIONS_TOKEN", "").strip()
    if not read_only and not token:
        raise ValueError("add repository secret TELEGRAM_ACTIONS_TOKEN (this repository only, Actions: read/write)")
    if not re.fullmatch(r"-?\d+", chat) or not re.fullmatch(r"[\w.-]+/[\w.-]+", repo):
        raise ValueError("invalid configured chat/repository")
    if not re.fullmatch(r"[\w-]+", project) or not re.fullmatch(r"[\w-]+", team):
        raise ValueError("invalid Vercel project/team")
    if not BUILD.is_dir():
        raise ValueError("no build to deploy: run `vercel build --prod` first")
    tg = f"https://api.telegram.org/bot{bot}"
    me = api("POST", f"{tg}/getMe", label="Telegram bot validation")
    destination = api("POST", f"{tg}/getChat", label="Telegram chat validation", json={"chat_id": chat})
    if me.get("ok") is not True or destination.get("ok") is not True:
        raise ValueError("Telegram bot/chat validation failed")
    owner = os.environ.get("TELEGRAM_ALLOWED_USER_ID", "").strip()
    if not owner and destination["result"]["type"] == "private":
        owner = chat
    if not re.fullmatch(r"\d+", owner):
        raise ValueError("group/channel destination requires TELEGRAM_ALLOWED_USER_ID (the command owner's user id)")
    rooms = os.environ.get("TELEGRAM_ALLOWED_CHAT_IDS", "").strip()
    if rooms and any(not re.fullmatch(r"-?\d+", room.strip()) for room in rooms.split(",")):
        raise ValueError("TELEGRAM_ALLOWED_CHAT_IDS must be comma-separated numeric chat ids")
    gh_headers = {"Authorization": f"Bearer {token or required('GITHUB_TOKEN')}", "Accept": "application/vnd.github+json"}
    api("GET", f"https://api.github.com/repos/{repo}", label="GitHub repository validation", headers=gh_headers)
    if token:
        api("GET", f"https://api.github.com/repos/{repo}/actions/workflows/refresh-daily.yml",
            label="GitHub workflow token validation", headers=gh_headers)
    vh = {"Authorization": f"Bearer {vercel}"}
    params = {"teamId": team}
    project_doc = api("GET", f"https://api.vercel.com/v9/projects/{project}", label="Vercel project validation", headers=vh, params=params)
    # The site is the apps/web workspace of the monorepo; Vercel installs from the repository root.
    if project_doc.get("rootDirectory") != WEB_ROOT:
        api("PATCH", f"https://api.vercel.com/v9/projects/{project}", label="Vercel root directory", headers=vh, params=params,
            json={"rootDirectory": WEB_ROOT})
        print(f"Vercel root directory set to {WEB_ROOT}.", flush=True)
    secret = secrets.token_urlsafe(32)
    env = {"TELEGRAM_BOT_TOKEN": bot, "TELEGRAM_CHAT_ID": chat, "TELEGRAM_ALLOWED_USER_ID": owner,
           "TELEGRAM_WEBHOOK_SECRET": secret,
           "TELEGRAM_REFRESH_ENABLED": "false" if read_only else "true",
           # Vercel's schedules send this as a bearer token to /api/cron/* (apps/web/vercel.json).
           "CRON_SECRET": secrets.token_urlsafe(32)}
    # A nonempty sentinel disables additional rooms when the allowlist is empty; the route ignores it.
    env["TELEGRAM_ALLOWED_CHAT_IDS"] = rooms or "none"
    if not read_only:
        env["TELEGRAM_ACTIONS_TOKEN"] = token
    for key, value in env.items():
        saved = api("POST", f"https://api.vercel.com/v10/projects/{project}/env", label=f"Vercel {key} configuration",
                    headers=vh, params={**params, "upsert": "true"},
                    json={"key": key, "value": value, "type": "sensitive", "target": ["production"]})
        if saved.get("failed"):
            raise RuntimeError(f"Vercel {key} configuration was rejected")
    print("Production command environment configured (values hidden).", flush=True)
    deploy(vercel)
    # Probe the stable production alias, not a preview domain, before moving Telegram delivery.
    for attempt in range(15):
        try:
            probe = api("POST", WEBHOOK_URL, label="Production webhook verification",
                        headers={"X-Telegram-Bot-Api-Secret-Token": secret}, json={"update_id": 0})
            if probe.get("ok") is True:
                break
        except RuntimeError:
            if attempt == 14:
                raise
        time.sleep(2)
    else:
        raise RuntimeError("Production webhook verification failed")
    registered = api("POST", f"{tg}/setWebhook", label="Telegram webhook registration",
                     json={"url": WEBHOOK_URL, "secret_token": secret, "allowed_updates": ["message", "callback_query"],
                           "max_connections": 1, "drop_pending_updates": False})
    if registered.get("ok") is not True:
        raise RuntimeError("Telegram webhook registration rejected")
    scopes = [(None, PUBLIC_COMMANDS), ({"type": "chat", "chat_id": owner}, ADMIN_COMMANDS)]
    for room in sorted({chat, *(r.strip() for r in rooms.split(",") if r.strip())}):
        if room.startswith("-"):
            scopes.append(({"type": "chat_member", "chat_id": room, "user_id": int(owner)}, ADMIN_COMMANDS))
    for scope, commands in scopes:
        body = {"commands": commands, **({"scope": scope} if scope else {})}
        menu = api("POST", f"{tg}/setMyCommands", label="Telegram command menu", json=body)
        if menu.get("ok") is not True:
            raise RuntimeError("Telegram command menu registration rejected")
    print(f"Command webhook ready: {WEBHOOK_URL} ({'read-only' if read_only else 'queries and refresh'})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
