# 파이프라인 가이드 — 데이터 흐름 · 스크립트 · 명령어

> **역할: 명령어/실행 SSOT**. 구조는 [architecture](architecture.md), 흐름은 [data_flow](data_flow.md).

> 작성: 2026-06-12  
> 목적: API 수집→가공→학습→예측 전체 흐름을 한 문서에서 파악.  
>
> ⚠️ **문서 갱신 규칙:** 새 스크립트·학습방법·검증방법·DB 변경 시 이 문서도 함께 갱신.

---

## 1. 4개 데이터 소스 — 언제 무엇을 쓰나

```
                 새 경기 있을 때       분석·학습 할 때        웹앱 보여줄 때
KRA API    ─────────▶ 수집 전용          (안 씀)               (안 씀)
Supabase   ─────────▶ 쓰기(저장)        (egress 주의)         ◀── 읽기
DuckDB     ─────────  (안 씀)      ◀── 모든 분석·학습        (안 씀)
매트릭스   ─────────  (안 씀)      ◀── 모델 학습 입력         (안 씀)
```

### KRA API — 수집 전용

- **언제:** 출전표 발표일(수~목), 경기 결과 도착일(금~일 밤)
- **뭘 받음:** 출전표·경기결과·구간기록·조교·기수성적
- **어디로 감:** 바로 Supabase INSERT/UPDATE
- **파일:** `src/kra/client.ts` (`KRAClient`)

### Supabase — 저장 원천 + 웹 서비스

| 방향 | 누가 | 예시 |
|---|---|---|
| 쓰기 | sync 스크립트 | race_entries INSERT/UPDATE |
| 쓰기 | apply_learned_weights | weight_history INSERT, predictions UPDATE |
| 쓰기 | promote_version | model_versions is_active 변경 |
| 읽기 | Vercel 프론트엔드 | 출전마 화면, 예측 점수 |

- **주의:** egress(데이터 전송량) 한도 있음. 대량 분석 쿼리는 DuckDB 사용.
- **6/23 리셋** 이후 egress 복구 예정.

### DuckDB — Supabase 복사본, 오프라인 분석 전용

```bash
npm run db:pull               # 전체 (증분 — 바뀐 날짜만)
npm run db:pull -- --table X  # 단일 테이블만
npm run db:pull -- --full     # 증분 무시하고 전량
```

- **파일:** `data/local.duckdb` (로컬 전용, git 제외)
- **어댑터:** `src/db/localDb.ts` — supabase-js API를 그대로 흉내냄
- `ReadClient` 인터페이스를 공유해서 코드 변경 없이 Supabase ↔ DuckDB 교체 가능

**증분 동기화 (2026-09-29~)** — 설계 `docs/superpowers/specs/2026-09-29-db-pull-incremental-design.md`

원천에서 **날짜별 내용 해시**(`md5(string_agg(t::text ORDER BY PK))`)를 한 줄씩 받아
미러 안 `_sync_state`에 저장된 지난 지문과 비교하고, **해시가 달라진 날짜만** 한 트랜잭션으로
`DELETE → INSERT BY NAME → 지문 갱신` 한다. 실측: `race_entries` 88,593행이 전량 6.9초 →
안 바뀌었으면 **0.7초·0행 수신**, 2일 바뀌면 294행만 수신.

- ⚠️ **미러에서 해시를 재계산하면 안 된다** — Postgres와 DuckDB의 행 문자열 표기가 달라
  전부 "바뀜"이 된다. 비교 축은 **"원천 지금 vs 원천 그때"**.
- ⚠️ **`predictions.reasons`는 미러에서 객체가 아니라 JSON 문자열로 올 수 있다**(컬럼 타입 추론에 따라). 미러에서 읽는 코드는 문자열이면 `JSON.parse` 할 것 — 값 모양이 supabase-js와 다르면 조용히 틀린다.
- **전량으로 되돌아가는 경우:** 첫 실행 · 지문 없음 · 바뀐 날짜가 절반 초과 · `--full` ·
  `DATABASE_URL` 없음(REST 폴백은 지문 SQL을 못 돌림). 원천에 **컬럼이 추가되면** `t::text`가
  바뀌어 전 날짜 해시가 달라지므로 자동으로 전량이 된다.
- **증분 적재가 실패하면** 조용히 넘어가지 않고 경고 후 전량으로 폴백한다.
- **미러 신선도 경고** — 마지막 동기화가 3일(`MIRROR_STALE_DAYS`)을 넘으면 미러를 읽을 때
  stderr 경고가 뜬다. **막지는 않는다**(백테스트는 일부러 과거 미러로 돌린다).
  끄려면 `MIRROR_STALE_WARN=off`.
- ⚠️ **`db:pull`은 "완료" 출력 뒤에도 잠깐 파일을 쥔다**(`close()` 미지원 → GC).
  직후 다른 명령을 이어 돌리면 잠금 에러가 날 수 있다 — 몇 초 뒤 재시도.
  잠금 에러의 PID는 **자기 자신일 수 있다**(PID가 실행마다 다르면 남이 아니다).

```typescript
// 자동 분기: DB_SOURCE=supabase면 Supabase, 없으면 DuckDB
export async function getReadClient(): Promise<ReadClient>
```

**db:pull이 복사하는 대상 14개** (전략 SSOT: `src/db/mirror/tableSpecs.ts`)

| 전략 | 대상 |
|---|---|
| **증분** (날짜 키가 PK 앞자리) | `race_entries` · `predictions` · `training_logs` · `combo_dividends` · `shadow_predictions` |
| **전량** (작아서 이득 0) | `races` · `horses` · `jockey_stats` · `race_par_times` · `weight_history` · `model_versions` |
| **전량**(뷰 — 날짜 키 없음) | `race_sectional_stats` · `horse_sectional_ability` · `horse_running_style_by_distance` |

### 매트릭스 — JSONL 파일, 모델 학습 입력

- **파일:** `data/training_matrix.jsonl` (로컬 전용, git 제외)
- **만들기:** `npm run extract:matrix` (DuckDB → JSONL, 1회 추출 후 반복 재사용)
- **db:pull 후 재추출 필요** (새 데이터 반영)

**한 행의 구조:**
```json
{
  "race_date": 20260601, "meet": 1, "rc_no": 5, "hr_name": "마사춘향",
  "ord": 2, "win_odds": 3.8, "top3": 1, "top2": 1,
  "features": [
    { "name": "rating_abs", "value": 87 },
    { "name": "dist_finish_ratio", "value": 0.72 },
    ...  // 60개
  ]
}
```

---

## 2. 라이브 예측 흐름 (사전/사후)

```
predictRace(db, rcDate, meet, rcNo)
  ↓
gatherRaceInputs()        ← DuckDB or Supabase (ReadClient)
  → race_entries JOIN jockey_stats JOIN training_logs JOIN ...
  → ScoreEngineInput 조립

getActiveModelVersion()   ← model_versions 테이블 (is_active=true)
  ↓
  model_type='rho-legacy' → ScoreEngine.calculateScores() (Spearman 가중치)
  model_type='logistic'   → scoreLogistic() (LogisticModel artifact)
  ↓
total_score + predicted_rank + item_scores
  ↓
predictions 테이블 upsert (Supabase)
```

**현재 활성 모델:** id=5, label='logit-20260611', type='logistic'  
→ `scoreLogistic()` 경로 사용 중. `buildFeatures()` → 로지스틱 점수 → 21항목으로 기여도 묶음.

**사전/사후 자동 분기:**
```
race_entries.ord = NULL  → 사전 모드 (출전표 기반, 베팅 전 예측)
race_entries.ord = 1~N   → 사후 모드 (결과 포함, 백테스트·학습)
```

---

## 3. 스코어 엔진 구조

```
ScoreEngine.calculateScores(input: ScoreEngineInput)
  ↓
  21개 scoreItems 함수 호출 (src/engine/scoreItems/*.ts)
  ↓
  각 항목 rawScore (0~1)
  ↓
  ITEM_WEIGHTS 가중 합산 → total_score (0~100)
  ↓
  HorseScoreResult { total, items: { [itemId]: { rawScore, weight, ... } } }
```

**두 경로:**
- `ScoreEngine` → Spearman 경로 (`rho-legacy`)
- `scoreLogistic()` → 로지스틱 경로 (현재 라이브)
  - `buildFeatures(input)` → 60개 원시 피처
  - `featureToItem(name)` → 21개 항목별 기여도 묶음
  - 출력 형식은 ScoreEngine과 동일 (UI 공유)

---

## 4. 세 가지 핵심 분석 스크립트

### benchmark_all.ts (`npm run benchmark`)

**DuckDB 직접 읽기.** 가장 무거운 전체 파이프라인.

```
DuckDB → collectRaces()
  ↓ gatherRaceInputs() × 전체 경주
  ↓ ScoreEngine.calculateScores() → rawScores (Spearman용)
  ↓ buildFeatures() → features (Logistic/GBDT용)
  ↓
Gate A: 피처 간 Pearson r 경고 (|r|>0.5)
  ↓
Gate B: holdout(첫 시험 분기 직전 분기, 기본 2024-Q4) 연승률 개선량으로 항목 포함/탈락  (1회, 롤링과 분리) — 2026-10-04 W-005, 기본 --from 20220101
  ↓
rollingBlocks() — 분기 확장윈도우 (2024 부트스트랩, 2025-Q1부터 테스트)
  ↓ 분기마다 trainAllModels() 재학습 (spearman·logistic·gbdt·pl)
  ↓ 저장된 챔피언(model_versions) + 시장(win_odds)과 함께 채점
  ↓
롤링 연승율 표 + 시장 깊은 진단(불일치·순위별·상위3 묶음)
```

CLI: `--gate-only`(게이트만) · `--no-gate`(롤링만) · `--champion <id>`(챔피언 지정).
코드: `src/engine/eval/{collect,gates,models,score,rolling,market,champion,report}.ts` (얇은 `scripts/benchmark_all.ts` 오케스트레이터).
DuckDB 직접 쓰는 이유: `ScoreEngine.calculateScores()`(rawScores)와 `buildFeatures()`(features) 둘 다 필요하기 때문.

### backtest_box.ts (`npm run backtest:box`)

**매트릭스 파일 읽기.** 복승 3마리 박스 베팅 특화.

```
data/training_matrix.jsonl → train / holdout 분리
  ↓
baseline vs baseline+후보 두 버전 학습
  ↓
holdout에서:
  예측 상위 3마리 박스 베팅 시뮬
  복승 배당 파일 있으면 ROI 계산
  ↓
출력: 박스 적중률 / ROI% / Brier
```

주요 옵션:
```bash
--candidate class_move      # 신규 후보 효과 격리 검증
--label top2                # top2 라벨 기준 (기본 top3)
--model both                # logistic + PL 둘 다 비교
--split 20250101            # train/holdout 분리 날짜
```

다분기 버전: `npm run backtest:box:quarters` (5분기 연속 → 3/5 이상 양수 = 채택 기준)

### probe_box_segments.ts (`npm run probe:box-seg`)

**라이브 예측 그대로** 4두 박스(복승 6·삼복승 4조합)를 샀을 때, 경주를 **인기 1위 배당 강약**(≤1.8 / 보통 / 3.0+)과
**모델 1순위 우승확률**(<0.246 / 중간 / ≥0.338)으로 나눈 구간별 회수율. 미러만(DB·KRA 0회), 조합배당은 2026-07-31~ 수집분만.

```bash
npm run probe:box-seg -- --from 20260731 --to 20261031   # 탐색 구간 재현 (판정 아님)
npm run probe:box-seg                                     # 사전등록 판정 2026-11~12 (2027-01-01 전 실행 거부)
```

- 예측은 **경주일 전날(KST)까지 생성된 것만** — 사후 재생성 예측(일부 있음)은 결과를 봤을 수 있어 제외.
- 구간 경계·판정(H1·H2)은 `src/engine/eval/boxSegments.ts`에 고정. 스펙 `docs/superpowers/specs/2026-10-29-box-segment-prereg.md`.

### backtest_box_size.ts (`npm run backtest:box:size`)

**질문이 다르다.** box/box:quarters는 "이 신호를 넣으면 나아지나"(피처 판정)를 묻고,
이건 **"예측 상위 몇 두를 박스로 사는 게 나은가"**(베팅 두수 판정)를 묻는다.
상위 2·3·4·5·6두를 한 번에 스윕해 적중률·ROI·분기별 부호를 낸다.

```bash
npm run backtest:box:size -- --from 20250101 --to 20260510
--matrix data/training_matrix_2022.jsonl   # 기본값
--div    data/quinella_dividends.jsonl     # 복승 확정배당
```

- **분기마다 그 분기 시작 전 데이터로만 재학습**(walk-forward) — 한 번 학습해 전 구간에 쓰면 누수.
- 비용은 실제 매수 조합 수 `C(k,2)`로 정산(`settleBoxN`) — 두수를 늘리면 적중률이 오르는 건
  당연하므로, 비용을 안 세면 "많이 살수록 좋다"는 가짜 결론이 난다.
- 전부 로컬 파일 + DuckDB 미러 → **Supabase egress 0**. 미러가 오래됐으면 `db:pull` 선행.
- ⚠️ 배당은 사후 확정배당 = 내 베팅의 희석 미반영 → **ROI는 낙관적 상한**. 환급률 기준선 −20%.

### probe_feature_corr.ts (`npm run probe:corr`)

**매트릭스 파일 읽기.** Gate A 진단 전용.

```
data/training_matrix.jsonl → 전체 피처 로드
  ↓
신규 후보 × 기존 전체 피처 Pearson r 계산
  ↓
|r| > 0.5 경고 + 상위 5개 상관 피처 표시
```

```bash
npm run probe:corr -- --new class_move,dist_change
# 출력 예:
# ▸ class_move → ✅ 새 정보(|r|≤0.5) [기존 최대 |r|=0.203]
```

경고 = 자동 탈락 아님. 사람이 판단 후 Gate B 진행.

### ~~walkforward_eval.ts~~ → benchmark에 통합 (2026-06-14)

> **✅ 삭제됨.** 옛 walkforward의 롤링 검증·시장 진단·챔피언 대결은 모두 `npm run benchmark`로
> 흡수됐다. benchmark가 DuckDB 위에서 롤링 확장윈도우로 분기별 강건성을 채점한다.
> 아래 `benchmark_all.ts` 항목 참조.

---

## 5. DuckDB 직접 vs 매트릭스 — 왜 나뉘나

| 스크립트 | 읽는 곳 | 이유 |
|---|---|---|
| `benchmark_all` | DuckDB 직접 | rawScores(Spearman용) + features(Logistic용) 둘 다 필요 |
| `backtest_box` | 매트릭스 | features만 필요, 빠른 반복 가능 |
| `probe:corr` | 매트릭스 | features만 필요, 빠른 반복 가능 |
| `learn_logistic` | 매트릭스 | 동일 |
| `apply_learned_weights` | Supabase | 읽기+쓰기 모두 필요 (weight_history, predictions 갱신) |

---

## 6. 모델 버전 관리 (model_versions)

```
model_versions 테이블
  id | label              | model_type   | weights | artifact      | is_active
  1  | v1-rho-legacy      | rho-legacy   | {...}   | null          | false
  5  | logit-20260611     | logistic     | {}      | LogisticModel | true  ← 현재
```

- `is_active=true` 행이 라이브 예측에 사용됨
- `model_type='logistic'` → `artifact`에 LogisticModel JSON 저장 → `scoreLogistic()` 사용
- `model_type='rho-legacy'` → `weights`의 Spearman 가중치 사용 → `ScoreEngine` 사용

```bash
npm run promote -- --id N   # id=N을 is_active로 변경
```

---

## 7. 전체 명령어 정리

### 수집 (KRA API → Supabase)

```bash
npm run sync:cards -- --date YYYYMMDD   # 출전표 (API26_2)
npm run sync -- --date YYYYMMDD         # 경기 결과 (API214_1)
npm run sync:training                   # 조교 기록 (API18_1)
npm run sync:jockey                     # 기수 통산성적 (jkpresult)
npm run sync:gate                       # 주행심사 결과(홈페이지) 최근분 / --from --to 백필
```

### 로컬 미러 (Supabase → DuckDB)

```bash
npm run db:pull                         # 전체 테이블 복사
npm run db:pull -- --table race_entries # 단일 테이블만
```

### 과거 결과 백필 (학습구간 확장)

```bash
npm run backfill:results -- --from 20220101 --to 20240523   # KRA 쿼터 소비 — 사용자 직접 실행. rate limit 시 다음날 재실행(멱등)
npm run db:pull                                             # 백필 후 로컬 미러 갱신
```

### 매트릭스 관리

```bash
npm run extract:matrix                  # DuckDB → data/training_matrix.jsonl
npm run extract:matrix -- --from 20240101 --to 20991231 --out data/training_matrix.jsonl
```

### 신호 검증 (Gate A → B)

```bash
npm run probe:corr -- --new feat1,feat2         # Gate A: 피처 상관 진단
npm run backtest:box -- --candidate feat1       # Gate B: 단일 분기
npm run backtest:box:quarters -- --candidate feat1  # Gate B: 5분기 (표준)
npm run backtest:box -- --label top2 --model both   # top2 + logistic/PL 비교
```

### 경주 전개(race shape) 가설 실측

```bash
npm run probe:shape    # 초반 200m 위치그룹 × 유지력 × G3F 격차 × 필요속도 가설 5종 (DuckDB 로컬, 그룹 경계는 스크립트 상단 LEAD/CHASE)
```

### 모델 학습 (benchmark 계열)

```bash
npm run benchmark                         # 9개 모델 전체 (DuckDB 직접)
npm run benchmark -- --include <itemId>   # 게이트 무관 강제 포함 (통제 A/B ON, 예: shape_signal)
npm run benchmark -- --exclude <itemId>   # 강제 제외 (통제 A/B OFF)
npm run learn:logistic                    # 매트릭스로 로지스틱만
npm run learn:logistic -- --matrix <path> --label <name> [--model logistic|pl-top3] [--l2 0.02] [--iters 800] [--shadow]
                                           # --shadow: is_shadow=true로 등록 + train_until 기록 (섀도 실험용, 2026-09-18)
npm run refresh:logistic                  # 재학습
npm run verify:logistic                   # 검증
```

### 섀도 실험실 (실험 버전 채점·비교 — `/lab`, 2026-09-18)

```bash
npm run shadow:leak-check -- [--from YYYYMMDD] [--to YYYYMMDD] [--sample N]
# 읽기전용(DuckDB 미러, DB쓰기 없음). 활성 모델의 보존된 사전 예측을 과거채우기 경로로 재계산해 일치 검증.
# 합격(순위 완전일치 + |Δtotal_score|<1e-6) = 과거 채우기 개방 조건.

npm run shadow:backfill -- --version <id> [--from YYYYMMDD] [--to YYYYMMDD] [--dry-run] [--force-unverified]
# --version의 train_until 이후만 채움(from ≤ train_until은 거부). leak-check 합격 전엔 거부(강제는 --force-unverified).
# source='backfill'로 shadow_predictions 저장, 이미 source='live' 행이 있는 경주는 건너뜀.

npm run exp:learning
# 학습 방식 실험(오프라인, DuckDB 미러): E0 수렴점검(800회 vs 3000회) → E1 l2×iters 튜닝(2024Q4 holdout) → E2 pl-top3(상위3 조건부 로짓).
# 판정은 6분기 롤링 연승 Δ 사전등록 기준(기준선=라이브 v7). 결과는 실행 후 별도 기록.
```

**섀도 실험 사이클:** 학습(`learn:logistic -- --shadow`) → `shadow:leak-check` → `shadow:backfill` → `/lab`에서 라이브 대비 관찰 → 합격 후보만 기존 `promote`로 승격 (승격 자동화 없음, 실험은 라이브와 완전 분리).

**승격 체크리스트(pl-top3 주의):** `pl-top3`로 학습한 섀도 버전을 승격하면 라이브 스코어러는 선형(`logistic`) 경로로 채점하지만 그 artifact엔 Platt 보정이 없어 `p_top3`가 null로 나와 `/picks`가 비게 된다. 승격 전후로 `npm run calib:fit-live`를 돌려 보정을 새로 적합하거나(또는 기존 보정이 유효한지 확인 후) 진행할 것.

### Spearman 가중치 (기존 경로)

```bash
npx tsx scripts/learn_weights_once.ts    # 미리보기 (DB 수정 안 함)
npx tsx scripts/apply_learned_weights.ts # 실제 적용 (Supabase 쓰기)
```

### 검증 + 승격

```bash
npm run benchmark                         # 롤링 분기 검증 + 챔피언 대결 + 시장 진단
npm run benchmark -- --champion 3         # 특정 model_versions id를 챔피언으로 비교
npm run promote -- --id N                 # 모델 활성화 (Supabase 쓰기)
npm run backfill                          # predictions 전체 재계산
npm run backfill -- --date YYYYMMDD       # 특정 날짜만
```

### 정확도 확인

```bash
npx tsx scripts/accuracy_stats.ts        # 운영 적중률 (단/연/복승)
npm run probe:v7-accuracy -- --from YYYYMMDD --to YYYYMMDD  # v7 라이브 판정(강추/주목/전체, model_version별)
npm run probe:picks-fav [-- --from YYYYMMDD]  # 선별 표시마 × 경주 전 인기 대용값 진단(W-007, 로컬 미러)
npm run probe:picks -- --band [--live] [--from YYYYMMDD]  # 주목 문턱 후보별 구간·합계 실측 (목표는 문턱 이상 전체 기준)
```

**v7 라이브 판정 (`probe:v7-accuracy`):** predictions(수요일 사전 예측, 무변경) × race_entries(금요일 결과 ord)를
클라이언트 조인해 강추(`p_top3≥0.72`)/주목(`[0.62,0.72)`)/전체 티어별 연승(3착내) 적중률을 계산한다.
읽기전용, DuckDB 미러 우선(`getReadClient()`). **DuckDB가 기본 소스이므로 최신 결과를 보려면 먼저
`npm run db:pull -- --table predictions`와 `npm run db:pull -- --table race_entries`(또는 전체 `npm run db:pull`)로
갱신해야 한다** — 안 하면 지난 미러 시점 데이터로 판정된다. 순수 판정 로직은
`src/engine/eval/v7Accuracy.ts`(테스트: 동일 디렉터리 `.test.ts`), DB 조회·CLI 출력은
`scripts/probe_v7_accuracy.ts`.


### 경주 전 배당 관찰 (`npm run probe:live-odds`) — O-005

```bash
npm run probe:live-odds -- --date 20260925 --meet 1 --rc 1   # 발주 60분 전
npm run probe:live-odds -- --date 20260925 --meet 1 --rc 1   # 발주 20분 전
npm run probe:live-odds -- --date 20260925 --meet 1 --rc 1   # 발주 직후
```

**왜 필요한가:** `API160_1`이 아직 시행 안 된 경주에도 조합배당을 내려준 사례가 있다(2026-08-23).
그게 **발매 중 실시간 배당**이면 배당 블렌드 후보가 "라이브 배당 API 없음"으로 보류된 전제가 깨진다
(검증 당시 연승 +7~11.5%p 양성). 확정배당을 미리 노출한 것뿐이면 트랙은 종결.

호출할 때마다 원본을 `data/live_odds/<date>_m<meet>_r<rc>/`에 저장하고(git 제외), 직전·최초 호출과
pool별로 비교해 `변함 / 그대로 / 신규 / 사라짐` 건수와 바뀐 조합 예시를 찍는다. 마지막 줄이 판정이다.
비교 로직은 `src/kra/oddsSnapshot.ts`(순수 함수, 테스트 11건), KRA 호출은 **사용자가 직접 실행**.

### sync 건전성 점검

```bash
npm run probe:sync-health                    # 최근 6주 경주일별 결과·조합배당·발주시각 대조
npm run probe:sync-health -- --from 20260801 # 범위 지정
```

두 짝을 같이 쓴다 — **`probe:sync-health`는 "DB에 찼나", `probe:sync-runs`는 "어떻게 채워졌나"**를 본다.

```bash
npm run probe:sync-runs                        # 최근 7일 실행 점검
npm run probe:sync-runs -- --from 2026-09-18   # 범위 지정 (YYYY-MM-DD)
npm run probe:sync-runs -- --from 2026-09-18 --full  # 짧은 폴 로그까지 전부
```

**왜 로그를 까야 하나:** 폴러는 **KRA가 전부 실패해도 exit 0**이다(다음 폴이 메우므로 빨간불을
안 띄운다). 2026-09-21 전수조사에서 실행 142건이 전부 초록불인데 KRA 전멸률은 17~58%였다.
`gh run list` 성패로는 아무것도 안 보인다. DB로도 대신 못 한다 — `result_at`은 폴러가 매번
덮어써서 "마지막 재작성 시각"이라 결과 도착 지연을 못 구한다.

출력: ①실행 횟수(일자×잡×알람/예약) ②폴러 알람 무결성(외부 알람 하루 48회 기대)
③KRA 전멸·조합배당 실패·성공과 전멸률 + 호출 수 추정(한도 3,000 대비) ④경주별 결과 도착 지연.
`gh` 로그인만 있으면 되고 **KRA는 안 부른다**(쿼터 소비 0).

**왜 필요한가:** GitHub Actions 이력의 성패만으로는 데이터 구멍이 안 보인다. 휴장일 실패가
섞여 빨간불이 무뎌지고, KRA 타임아웃으로 결과가 통째로 빠진 날은 이력만 봐선 티가 안 난다
(2026-08 실측: 0808·0814·0821이 이 방식으로 발견됐다). 판정 기준은 `race_entries.ord` 채움 여부.

경주일별로 `ok / 결과 대기(오늘·미래) / 조합배당 누락 / 결과 구멍`을 찍고, 구멍이 있으면
백필 명령(`npm run sync -- --date …`)을 그대로 출력한다. 발주시각(`races.st_time`)이 결과 도착
후에도 남아 있는지도 함께 감시한다(2026-08-23 보존 수정의 회귀 감시).

**오탐을 판정에 반영해 둔 것 2가지** — 안 그러면 경고가 무뎌진다:
조합배당은 2026-07-29 forward-only 도입이라 그 이전 경주의 0건은 정상이고,
발주시각은 2026-08-23 이전 데이터가 이미 지워져 복구 불가이므로 회귀 감시에서 제외한다.

⚠️ **항상 Supabase 라이브를 읽는다**(DuckDB 미러 아님) — 미러는 마지막 `db:pull` 시점이라
"지금 채워졌나"에 답할 수 없다. 또 PostgREST 1000행 캡을 피해 전부 서버 `count`로 센다
(행을 받아 세면 조용히 틀린 수가 나온다). 순수 판정 로직은 `src/utils/syncHealth.ts`.

---

## 8. 신호 발굴 표준 절차

```
1. buildFeatures.ts에 신호 추가 (raw 측정값만, 판단·정규화 금지)
2. npm run extract:matrix              매트릭스 재추출 (DuckDB 필요)
3. npm run probe:corr -- --new 신호명  Gate A: 상관 진단
4. npm run backtest:box:quarters -- --candidate 신호명  Gate B: 5분기 (3/5 양수 = 채택)
5. 채택 확정 시 score_roadmap.md 마스터 상태표 + accuracy_metrics.md §9 변경 이력 갱신
6. npm run benchmark                   9개 모델 전체 재비교
7. npm run promote -- --id N           챔피언 모델 활성화
```

**채택/탈락 기준:**

| 게이트 | 도구 | 통과 | 탈락 |
|---|---|---|---|
| A | `probe:corr` | |r|≤0.5 (경고만, 자동탈락 X) | |r|≈1.0 + 정보 없음 |
| B | `backtest:box:quarters` | 5분기 중 ≥3 양수 | <3 양수 (노이즈) |

**라이브 클린 필수:** 피처가 경기 후에만 수집되면(예: `wg_hr`) = 사전 예측 누수 = 보류.

---

## 9. sync 자동화·백업 (2026-07-12, L-002~005)

### 무인 sync (GitHub Actions)
- `.github/workflows/sync.yml` — 출마표 수·목·금 15:00 KST(`sync:cards`, 기본 = 내일~일요일 남은 경주 — 수=금토일·목=금토일·금=토일, 경주 당일 제외. 2026-10-02 변경). 결과는 **2026-08-29부터 고정 슬롯이 아니라 발주시각 기반 폴러**: ① `resultsPoll`(`scripts/resultsPoll.ts`, `sync:poll`) 경주 있는 날 KST 10:00~21:45·15분 간격 — 출마표 발주시각(`races.st_time`)+15분이 지났는데 착순 없는 경주가 있을 때만 KRA 호출(없으면 KRA 안 부름), ② `resultsCatchup`(`scripts/catchupSync.ts`, `sync:catchup`) 매일 KST 07:00 — 최근 7일 hole·gap 날짜를 자동 재싱크(폴러가 그날 전멸해도 다음날 복구, 2일 이상 묵으면 실패 메일). KRA 클라이언트에 지수 백오프 재시도(4회)+**타임아웃 30초**+keep-alive off 탑재. 한때 120초·5회까지 늘렸으나 **정상 응답이 1~4초**라 여유가 아니라 낭비였다(무응답 구간에서 경마장당 10분 소모). 무응답일 땐 오래 기다려도 안 오고, 인프로세스 재시도는 출발지 IP를 못 바꿔 실효가 없다 — 복구는 캐치업(새 러너 = 새 IP)이 맡는다. 근거: TODO O-006. 결과 sync는 조합배당(combo_dividends)도 함께 수집(API160_1, 2026-07-29). 상세 → docs/status/05-data-infra.md.
- `--fail-on-empty`는 **휴장일과 장애를 구분**한다(`emptySyncVerdict`): 0건 + 에러 0 = 휴장일 → 정상 종료 / 0건 + 에러 있음 = KRA 장애 → exit 1. 혹서기 휴장(7/31~8/2)마다 빨간불이 뜨던 오탐 제거.
- 실패·0건(`--fail-on-empty`) 시 GitHub이 계정 이메일로 통지. 휴장일엔 0건 오탐 가능 — 확인 후 무시.
- 수동 재실행: GitHub → Actions → Sync → Run workflow — **target은 `racecard`(출마표) 또는 `results`(결과)**, date는 YYYYMMDD(생략 시 자동). ⚠️ npm 스크립트명(`sync:cards`)과 잡/입력값(`racecard`)이 다름 — 혼동 주의.
- 필요 secrets: `KRA_API_KEY`·`SUPABASE_URL`·`SUPABASE_ANON_KEY`·`SUPABASE_SERVICE_ROLE_KEY`·`ANTHROPIC_API_KEY`(env 검증 스키마가 요구, sync는 호출 안 함).

### predictions 스냅샷 (재학습·백필 전 필수)
- `npm run db:snapshot` — `predictions_snapshot_YYYYMMDD` 생성 (같은 날 재실행은 유지·종료, `--force` 교체, `--prune 3` 오래된 것 정리).
- **복원 (수동 SQL, Supabase SQL Editor):**
  ```sql
  BEGIN;
  TRUNCATE predictions;
  INSERT INTO predictions SELECT * FROM predictions_snapshot_20260712;  -- 날짜 교체
  COMMIT;
  ```

### 최후 방어선 — DuckDB 로컬 미러
- `npm run db:pull` 미러가 전 테이블 사본 (마지막 pull 시점 기준 — 이후 변경분은 복원 불가).
- 복원 개요: 미러에서 해당 테이블을 CSV/Parquet로 내보내 Supabase에 테이블 단위 upsert (사고 시 상황 봐서 수동 진행).

### 재학습 정책 (L-003)
- v7 라이브 1개 분기(약 12주) 누적 + `probe:v7-accuracy` 첫 판정까지 **재학습·승격 동결**.
- 이후 분기 1회 수동 사이클: `db:snapshot` → `extract:matrix -- --from 20220101` → `learn:logistic -- --label vN` → `db:pull --table model_versions` → `benchmark` → 판단 → `promote` → `calib:fit-live`(Platt 재적합)·`probe:picks`(임계 재확인).
- ⚠️ `learn:candidate`는 레거시 Spearman 가중치 경로 — 로지스틱 후보를 만들지 않으므로 재학습에 쓰지 말 것 (2026-09-18 정정).
- 마이그레이션 018(`supabase/migrations/018_shadow_predictions.sql` — `model_versions.is_shadow`/`train_until` + `shadow_predictions` 테이블) **2026-09-19 Supabase 적용 완료.** `learn:logistic`은 이제 항상 `model_type`·`is_shadow`·`train_until`을 기록한다.
- 섀도 실험 사이클(위 §7 참고)은 승격과 별개로 병행 가능 — L-003 동결과 충돌 없음(승격 아님).

---

## 10. 변경 이력

| 날짜 | 변경 내용 |
|---|---|
| 2026-06-12 | 초안: 4개 데이터 소스 · 라이브 예측 흐름 · 3개 핵심 스크립트 · 전체 명령어 정리 |
| 2026-07-11 | `probe:v7-accuracy` 추가 (v7 라이브 적중률 판정, L-001 predictions 보존 전략과 함께 도입) |
| 2026-07-12 | sync 자동화·predictions 스냅샷·재학습 동결 정책 섹션 추가 (L-002~005) |
| 2026-09-18 | 섀도 실험실(`/lab`) 명령어 추가 — `shadow:leak-check`·`shadow:backfill`·`exp:learning`·`learn:logistic --shadow`. 마이그레이션 018 미적용 경고 (재학습 정책 절) |
| 2026-09-21 | `probe:live-odds` 추가 — 경주 전 조합배당 실시간 여부 관찰(O-005) |
| 2026-12-05 | `probe:picks-fav` 추가 — 선별 표시마 × 경주 전 인기 대용값 진단(W-007, 종결) · `probe:picks --band/--live` 추가 |
