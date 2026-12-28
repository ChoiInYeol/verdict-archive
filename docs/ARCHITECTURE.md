# 구조

데이터베이스 서버는 없다. GitHub Actions가 파이썬 패키지 `verdict`로 파일을 만들어 저장소에 커밋하고, Next.js가 그 파일로 사이트를 만든다.
요청할 때 새로 받는 것은 현재가와 종목 차트의 시세뿐이다.

```mermaid
flowchart LR
    clubs[6개 학회 사이트] --> collect[수집 · 전사]
    yahoo[Yahoo 시세<br/>KRX 기준가] --> prices[시세 배치]
    ns[비공개 naver-stock<br/>RS · 업종 · 지수 구성] --> market[시장 자료]
    collect --> reports[파싱 · 채점]
    prices --> reports --> strategy[매일 알리는 두 전략]
    prices --> market
    files[strategies/*.toml] --> strategy & board[전략 순위<br/>판단 · 기록 · 일별 값]
    sec[SEC 재무 자료] --> board
    market --> strategy & board
    strategy & board --> site[페이지 모델<br/>apps/web/data] --> web[사이트 · API · 텔레그램]
    yahoo -. 요청할 때 .-> web
```

**전략은 파일이다.** `strategies/*.toml` 하나가 규칙이고, 이름, 갈래, 견줄 ETF, 알림 여부까지 그 파일에 있다. 계산(`verdict/factory/`), 페이지 자료(`verdict/site/strategies.py`), 화면, API, 봇은 파일에 무엇이 있는지를 읽을 뿐 전략의 이름을 모른다. 새 전략을 더할 때 고치는 코드는 없다.

| 층 | 하는 일 | 전략을 더할 때 |
|---|---|---|
| `strategies/{키}.toml` | 규칙과 읽을 말. `["KR", "US"]`면 나라마다 하나씩 | 새 파일 |
| `verdict/factory/past.py` | 올리기 전의 백테스트. PC에서 한 번 | `uv run va factory past KEY` |
| `verdict/factory/engine.py`, `trade.py` | 규칙대로 사고판다. 앞의 것은 종목의 순위를 매겨 다음 시가에, 뒤의 것은 ETF 몇 개를 종가나 시가에, 한 번에 또는 나눠서 | 저절로 |
| `verdict/factory/board.py` | 밤마다 판단하고, 결정을 적고, 일별 값을 잇는다. `mix.py`는 전략을 묶은 전략 | 저절로 |
| `verdict/site/strategies.py` | 수익률, 시장 상황별 성적, ETF와의 비교를 페이지 자료로 | 저절로 |
| `apps/web/lib/board.ts`, `trade.ts` | 순위, 지금 시장에 맞는 전략, 문장. ETF를 사고파는 전략의 다음 주문. 화면, API, 봇이 함께 쓴다 | 저절로 |
| `/strategy`, `/strategy/{키}`, `/strategy/compare`, `/api/strategies`, 봇 | 보여 준다 | 저절로 |

## 무엇을 바꾸려면 어디를 고치나

| 하려는 일 | 고치는 곳 | 확인 |
|---|---|---|
| 리포트의 종목, 날짜, 목표가가 틀렸다 | 원문을 보고 `data/silver/reference/corrections.json` | `uv run va refresh --from reports` |
| 같은 종류의 오독이 반복된다 | `verdict/reports/` | 정답셋: `uv run va evaluate` |
| 학회 사이트가 바뀌었다 | `verdict/collect/` | `uv run va collect` |
| 새 전략을 시험한다 | `strategies/*.toml` (코드가 아니라 파일) | [ALPHA-FACTORY.md](ALPHA-FACTORY.md) |
| 전략을 전략 순위에 올린다 | 그 파일에 `[show]`를 적고 `uv run va factory past KEY` | `uv run va refresh --from strategies --to export`, `tests/test_board.py` |
| 전략을 묶는 방법을 더한다(지금은 같은 금액, 최근 1년, 시장 상황) | `verdict/factory/mix.py`의 `choose`와 `spec.py`의 `MIXED` | `tests/test_board.py`가 앞날을 보지 않는지 확인한다 |
| ETF를 사고파는 규칙의 새 형태(새 조건, 새 주문 시각) | `verdict/factory/trade.py`와 `spec.py`의 `[trade]`, 지금 시세로 이어 가는 `apps/web/lib/trade.ts` | `tests/test_trade.py`, `npm test`. 두 곳이 같은 날 같은 ETF를 보유하는지 견준다 |
| 식에 쓸 자료를 더한다 | 과거는 `verdict/factory/panel.py`, 밤은 `verdict/factory/tonight.py`. 회계 자료는 `verdict/market/accounts.py` | 두 곳의 판단이 같은지 지난 두 달로 견준다 |
| 크게 벌었던 방법들의 표나 연말 급락주 목록을 다시 만든다 | `verdict/research/`. 결과는 `cache/research/`에만 쓰고 전략과 사이트는 읽지 않는다 | `uv run va research --help` |
| 매일 저녁 알리는 전략을 더하거나 뺀다 | 전략 파일의 `[follow]`. 나머지는 [STRATEGY.md](STRATEGY.md#전략을-바꿀-때)의 순서대로 | `tests/test_strategy_words.py`가 화면의 말과 전략 파일을 대조한다 |
| 업종 ETF 순위의 ETF를 바꾼다 | `verdict/site/catalog.py`의 `SECTOR_FUNDS` | `uv run va refresh --from sector-funds --to sector-funds` 뒤에 `uv run va refresh --from export --to export` |
| 미국 지수의 구성 종목이 종목 코드를 바꿨다 | `data/silver/reference/us_index_members.json` | `uv run va factory build POOL`이 시세 없는 종목을 알려 준다 |
| 화면에 값을 하나 더한다 | `verdict/site/` → `apps/web/lib/schemas.ts` → 화면, 한 번에 | `uv run va refresh --from export --to export` |
| 전략, 학회, 업종의 표시 이름 | `verdict/site/catalog.py` | 이름이 없으면 export가 실패한다 |
| 텔레그램 저녁 알림 | `verdict/telegram/` | `--dry-run`이 그림을 파일로 남긴다 |
| 텔레그램 봇의 답 | `apps/web/lib/telegram/` | `npm test` |
| 다음 시가나 종가의 주문(봇의 `/orders`, 아침과 오후의 주문 알림) | 계산은 `apps/web/lib/trade.ts`, 그림은 `lib/telegram/orders.ts`, 보내는 것은 `app/api/cron/[job]/route.ts`. `[trade]`가 있는 전략 파일은 저절로 나온다 | `npm test`의 `trade`, `orders`, `webhook` |
| 편입일, 현재 수익률, 실현 수익률, 기회비용 | 계산은 `verdict/portfolio/signals.py`, 화면의 말은 `apps/web/lib/signals.ts` | `tests/test_signals.py`, `npm test` |
| 승률, 손익비, TPI | 이긴 수와 평균 이익, 평균 손실은 `verdict/factory/study.py`의 `outcome`, 거기서 나오는 손익비와 TPI는 `apps/web/lib/signals.ts`의 `rewardOf` | `tests/test_signals.py`, `npm test` |
| 손절과 익절을 더했을 때의 표(전략 페이지) | `verdict/factory/exits.py`, 이름은 `verdict/site/catalog.py`의 `EXITS` | 비공개 시세가 있는 PC에서 `uv run va factory exits` 뒤에 `uv run va refresh --from export --to export` |
| 최근 1년의 매매 내역과 종목마다 계좌에 더한 금액(봇의 `/trades`, `/asset`) | `verdict/portfolio/ledger.py` → `data/gold/strategy/trades.json` | `tests/test_ledger.py`가 엔진의 수익률과 대조한다 |
| 시가총액, 거래대금 순위와 시장 시가총액(봇의 `/cap`, `/volume`, `/market`) | `verdict/market/publish.py`, `verdict/market/caps.py`, 지금 가격은 `apps/web/lib/prices/yahoo.ts` | `tests/test_naver_data.py`, `npm test` |
| 할 일, 개장 시각, 늦은 갱신을 알리는 말 | `apps/web/lib/todo.ts`와 `lib/moments.ts`(화면과 봇이 함께 쓴다), 저녁 알림은 `verdict/telegram/orders.py` | `npm test`, `tests/test_strategy_words.py` |
| 페이지를 더하거나 메뉴 이름을 바꾼다 | `apps/web/lib/nav.ts` 한 곳 | `npm test`. 메뉴에 없는 페이지가 있으면 실패한다 |
| 색, 글자 크기 | `packages/ui/src/styles/globals.css` | 밝은 화면과 어두운 화면 둘 다 본다 |
| 예약 시각 | `apps/web/vercel.json`의 `schedules` | [OPS.md](OPS.md) |
| 배치 순서 | `verdict/cli.py`의 `STEPS`와 `refresh-daily.yml` | `tests/test_va.py`가 둘을 대조한다 |
| 파일 위치 | `verdict/lake.py` 한 곳 | |

## 하루의 흐름

| 시각 (KST) | 작업 | 하는 일 |
|---|---|---|
| 거래일 08:35\~08:50 | `/api/cron/orders` | 시가 주문 알림: ETF 전략이 시가에 사고팔 것과 기준 가격, 두 전략이 그 시가에 사고팔 것 |
| 거래일 15:00\~15:15 | `/api/cron/orders` | 종가 주문 알림: ETF 전략이 종가에 사고팔 것과 지정가 |
| 평일 18:30 | `refresh-daily` | 새 리포트, 시세, 채점, 두 전략의 판단과 기록, ETF를 사고파는 전략의 다음 주문, 사이트 배포. 약 5분 |
| 이어서 | `evening-message` | 저녁 알림: 두 전략이 사고팔 종목과 수량, 다음 리밸런싱일 |
| 밤 21시~2시와 6시 | `refresh-market` | naver-stock이 그날 자료를 적재했으면 RS와 업종, 전략 순위를 새로 싣는다. 월말이면 전략마다 판단해 적는다. 없으면 바로 끝난다 |

`refresh-daily`의 순서는 `uv run va steps`가 보여 준다. 시세를 받는 것은 앞의 시세 배치뿐이고, 그 뒤는 저장된 시세만 읽어서 몇 번을 돌려도 결과가 같다.

## 데이터

자세한 배치는 [DATA-LAYERS.md](DATA-LAYERS.md). 잃으면 다시 만들 수 없는 것만 적는다.

| 파일 | 왜 |
|---|---|
| `data/bronze/**` | 수집 이력, 닫은 모의 계좌의 관측. 추가만 한다 |
| `data/gold/signals/{날짜}.json`, `data/gold/portfolio/ideas/{날짜}.json`, `ideas/top3/{날짜}.json` | 그날 공개한 신호와 두 전략의 판단. 다시 쓰지 않는다 |
| `data/gold/strategies/decisions/*.jsonl`, `past/*.json` | 전략 순위의 매달 결정과 올리기 전의 백테스트. 다시 만들면 이미 보여 준 값이 바뀐다 |
| `data/gold/market/report_trials.jsonl` | 2026-12-23까지 시험한 가설의 기록. 더 쓰지 않고 지우지도 않는다 |
| `data/silver/reference/corrections.json` | 사람이 원문과 대조한 교정 |
| `cache/marcap/` (git 밖) | 2026-12-11까지의 국내 시세. 원본이 삭제됐다. 비공개 백업이 있다([OPS.md](OPS.md)) |

나머지 gold와 `apps/web/data`는 언제든 다시 만든다.

**다른 저장소가 읽는 파일**: naver-stock은 이 저장소의 `apps/web/data/reports.json`에서 최근 1년 리포트의 종목(`market`, `ticker`, `date`)을 읽어 적재 목록에 더한다.
파일 이름이나 이 세 값을 바꾸면 그쪽 `tools/daily.py`도 고친다.

**공개하지 않는 것**: 네이버의 가격, 거래량, 재무 수치와 OpenDART로 만든 국내 회계 표. 저장소와 사이트에는 계산한 순위와 백분위, 고른 종목의 이름, 5종목 이상의 평균과 중앙값만 싣는다. 미국 회계 표는 SEC의 공개 자료라 `data/silver/accounts`에 있다.
종목 차트의 시세는 저장하지 않고 요청할 때 Yahoo에서 받는다.

## 웹

- **계약**: `apps/web/data/*.json`은 `verdict/site/`만 쓴다. 파일마다 zod 스키마가 `lib/contract.ts`에 있고, export 직후(0.5초)와 빌드에서 검사한다.
  형식이 틀리면 게시되지 않는다. 서버 코드는 `lib/data.ts`로만 읽는다.
- **렌더링**: 모든 주소는 미리 만든 껍데기가 CDN에서 바로 나오고, 주소에 따라 달라지는 부분은 `<Suspense>` 안에서 이어서 나온다(Cache Components).
  종목 2천여 개의 페이지를 배포 때마다 만들지 않아도 된다. ISR은 쓰지 않는다. 배포 때마다 2천여 쪽을 다시 쓰면 요금제의 쓰기 한도를 넘을 수 있다.
- **공개 API**: `/api/strategies`는 전략 순위 전체, `/api/strategies/{키}`는 전략 하나의 규칙과 보유 종목, 그리고 지수와 같은 팩터의 ETF 옆에 둔 일별 값이다. 화면과 같은 자료를 빌드할 때 만들어 두고, 전략마다의 페이지가 그래프를 그릴 때 읽는다.
- **현재가**: `/api/quotes`와 `/api/prices/{종목}`이 Yahoo를 CDN 뒤에 둔다. 화면은 게시된 종가를 먼저 보여 주고 현재가가 오면 바꾼다. 실패해도 빈칸이 생기지 않는다. 봇은 물을 때마다 같은 코드(`lib/prices/`)로 직접 받는다.
  지수의 전일 종가는 저녁에 저장한 값(`ideas.json`의 `indices`)을 쓴다. Yahoo가 알려 주는 것은 며칠 전 값일 때가 있었다.
  미국은 실시간, 국내는 약 20분 늦다. 공식 API가 아니라서 언제든 막힐 수 있다. 휴장일과 특별 거래 시간은 파이프라인의 달력(`verdict/prices/calendars.py`)이
  `calendar.json`으로 나가 화면도 같은 달력을 쓴다. "종가"는 체결 시각이 마감 뒤인 값에만 붙인다.
- **차트**: 시간에 따른 선과 캔들은 TradingView Lightweight Charts(`components/charts/time-chart.tsx`, 로고는 라이선스 조건이라 지우지 않는다). 나머지 작은 그림은 SVG다.
- **큰 목록**: 리포트와 종목 표는 `public/data/`의 열 단위 파일로 한 번만 받는다(`lib/download.ts`).
- **글꼴**: `scripts/font.ts`가 빌드 전에 소스와 데이터에 나오는 글자만 골라 Pretendard를 파일 하나(약 120KB)로 만든다. 새 글자는 다음 빌드에 들어간다.
- **할 일과 늦은 자료**: 무엇을 언제 사고파는지, 갱신이 늦었는지를 화면과 봇이 같은 코드(`lib/todo.ts`)로 말한다. 늦으면 그렇다고 적고, 일주일 넘게 멈추면 할 일과 수량을 내린다([STRATEGY.md](STRATEGY.md#화면과-봇이-하는-말)).
  시각에 따라 바뀌는 글은 `components/live/stages.tsx` 안에 둔다. 바뀔 때마다의 모습이 HTML에 모두 들어가므로 작은 부분만 감싼다. 종목마다 붙는 "전략 보유", "매수 대기" 표시는 `ended:hidden` 클래스로 함께 사라진다.

## 되풀이된 문제와 지금의 장치

변경 이력과 지난 작업 기록에서 세 번 이상 나온 것들이다.

| 문제 | 장치 |
|---|---|
| 오래된 숫자를 말없이 보여 줬다. 2026-11에는 갱신이 4주 멈췄는데 표시가 없었고, 2026-12에는 국내 시세 원본이 삭제된 채 네 번 게시했다 | 상태 검사가 시장마다 마지막 거래일을 보고, 2거래일을 넘으면 게시를 막고 하루만 늦어도 텔레그램으로 알린다. 시장 자료의 날짜도 본다 |
| 리포트의 종목, 날짜, 목표가를 잘못 읽었다 | 2,421줄짜리 파일 하나를 단계별 파일로 나눴다. 교정은 `corrections.json` 한 곳이고 새 리포트는 시세와 어긋나면 알린다 |
| 값 하나를 바꾸면 작성기, 스키마, 화면이 어긋났다 | 스키마 목록이 한 곳이고 export 직후 검사한다 |
| 시장 자료와 코스피 200 판단이 하루 이상 늦었다 | 밤마다 새 적재를 확인한다. 판단에 쓰는 종가는 저녁 시세 배치에서 채운다 |
| 전략이나 화면을 하나 더할 때마다 여러 파일을 함께 고쳐야 했다 | 전략의 이름과 규칙은 파일에만 있고, 계산, 페이지, API, 봇은 그 파일을 읽는다. 새 파일이 모든 곳에 나오는지 `tests/test_board.py`와 `npm test`가 확인한다 |
| 과거 성적이 가장 좋은 설정을 고르고 싶어진다 | 전략은 파일이고 시험한 설정은 모두 센다. 해마다 그 전 5년만 보고 고른 규칙으로 다음 1년을 재고, 시장 상태별로도 본다. 결과를 보고 만든 규칙은 `made` 날짜 뒤의 기록만 증거다([ALPHA-FACTORY.md](ALPHA-FACTORY.md)) |
| 늦은 자료에 맞추느라 이미 있는 것도 늦게 나온다. ETF 전략의 다음 주문을 다음 날 새벽에 오는 비공개 시세의 날짜까지만 계산해, 미국 전략의 주문이 뉴욕이 열린 뒤에야 나올 뻔했다. 예행연습은 비공개 시세가 제때 온다고 가정해 놓쳤다 | 주문은 공개 시세의 마지막 종가까지, 견주는 수익률만 같은 날짜까지 계산한다. 주문이 하루라도 밀리면 상태 검사가 그 저녁에 알린다. 예행연습에는 자료마다 실제로 오는 시각을 넣는다 |
| 한 곳의 자료가 빠지면 상관없는 것까지 멈춘다 | ETF 하나의 시세가 오지 않으면 그 ETF를 쓰는 전략만 자기 날짜(`as_of`)에 머물고 나머지 전략은 갱신한다. 전략 순위가 통째로 실패해도 저녁 알림은 나간다 |
| 검사가 느리고 많아서 갱신이 자주 실패했다 | 게시를 막는 것은 세 가지뿐이다([OPS.md](OPS.md)). `va check`는 다섯 검사를 동시에 돌린다 |
| 검사가 통과했는데 실제로는 보지 않았다. ESLint 설정에 TypeScript가 빠져 213개 파일을 열지 않고 통과했고, 시세 테스트의 가짜 응답은 Yahoo와 열 이름이 달랐다 | typescript-eslint로 바꾸고 경고도 실패로 본다. 큰 변경 뒤에는 저녁 작업 전체를 실제 자료로 한 번 돌려 본다(아래) |
| 긴 파일과 문서를 매번 처음부터 읽었다 | 코드는 영역별 패키지, 문서는 주제마다 하나. 끝난 일은 변경 이력에만 둔다 |

## 배포 전에 저녁 작업을 미리 돌리기

시세, 채점, 전략을 고친 날은 테스트만으로 부족하다. 저녁과 같은 순서로 한 번 돌리고, 바뀐 값을 본 다음 되돌린다. 2026-12-26에는 이 연습이 휴일 다음 날의 저녁 갱신을 멈추게 했을 오류를 찾았다. 아래 명령은 텔레그램으로 보내지 않고 커밋도 하지 않는다.

```bash
uv run va collect && uv run va refresh --from benchmarks --to health   # 약 2분
uv run va orders --dry-run                                             # 저녁 그림을 artifacts/telegram/preview에
git status --short data apps/web/data                                  # 다 봤으면 바뀐 파일은 되돌리고 새로 생긴 파일은 지운다
```

워크플로, 패키지, 캐시를 바꾼 날은 깃허브에서 두 번 이어서 돌린다. 첫 실행은 새로 설치하고 두 번째부터 보관한 것을 쓴다. 2026-12-24에는 첫 실행이 모두 통과하고 두 번째가 멈췄다.

## 알려진 한계

- **채점 기준**: 국내는 배당을 뺀 수익률, 미국은 배당을 포함한 수익률이고 비교 지수는 가격지수다. 두 시장의 숫자를 나란히 비교할 수 없다. 전략 화면의 비교 지수는 모두 배당을 재투자한 값이다.
- **발간일**: 표지 날짜와 업로드 날짜 중 늦은 쪽이다. 실제로 처음 공개된 시각은 알 수 없다. 2026-12부터는 처음 받은 날을 따로 적는다(`first_seen.json`).
- **전략의 배당**: 듀얼 모멘텀과 팩터 전략은 산 종목의 배당을 빼고 계산해 배당만큼 낮게 나온다. 그래서 전략 순위에서는 지수도 배당을 뺀 값과 견준다. 상위 3종목, ETF, 그 밖의 화면의 비교 지수에는 배당을 넣는다.
- **ETF를 사고파는 전략**: 신호를 낸 종가와 시가에 원하는 만큼 체결된다고 본다. 시초가 매매는 시가를 보고 그 시가에 산 것으로 계산하지만, 실제로는 개장 직전의 예상 체결가로 판단해야 한다. 세금은 빼지 않는다. 국내 레버리지 ETF의 세금은 매일의 과표기준가에 달려 있는데 그 자료가 없다. 수익률 표는 비공개 시세가 온 날까지라 보유 현황과 다음 주문보다 하루 이틀 뒤처진다.
- **전략 순위의 회계 자료**: 국내는 나중에 고친 값이 들어 있다. 미국은 주식 수를 종류별로만 적는 회사(비자, 버크셔 등 구성 종목의 3%쯤)의 시가총액을 몰라 가치, 소형주, 멀티팩터의 백테스트에서 빠진다.
- **생존 편향**: 미국 지수의 구성 종목은 그날그날의 목록이지만, 2017년부터의 745종목 가운데 인수되거나 파산한 109종목은 시세를 구하지 못해 두 전략의 백테스트에서 빠졌다([DATA-LAYERS.md](DATA-LAYERS.md)). 미국 시장 전체로 계산한 곳(`/lab`의 미국 성적)은 지금 남아 있는 큰 회사만 있어 과거 성적이 실제보다 좋게 나온다. 업종 분류도 지금의 것을 과거에 그대로 쓴다.
