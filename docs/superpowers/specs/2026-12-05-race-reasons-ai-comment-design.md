# 예측 이유 저장 + 클릭형 AI 코멘트 (①+②) — 설계

> 작성 2026-12-05 · 브랜치 `feat/race-reasons` · 후속: ③ 결과 후 코멘트(별도 설계)
> 표기: **[사용자]** = 사용자가 정한 것 · **[Claude 판단]** = 대화 중 Claude가 정했고 사용자가 이의 없던 것 · **[빌더 재량]** = 구현자가 정해도 되는 것

---

## 1. 왜 만드나

모델이 경주마다 1·2·3순위를 내지만 **왜 그 순위인지 사람이 확인할 수단이 없다.** 지금 화면의 "주요 항목 점수"는 0.62 같은 막대 숫자라 납득 근거가 못 된다. [사용자]

- 목적은 두 갈래 [사용자]
  1. 사용자가 판단 근거를 **실제 숫자와 함께** 보고 납득하는 것 ("속도지수 85, 출전마 중 1위" 수준이어야 납득된다)
  2. **AI 코멘트·유튜브 대본의 재료**를 만드는 것. 이것도 지금 목표다.
- 이유는 **출전마 전원**에 대해 만든다. 1순위 말은 이길 이유와 함께 **못 이길 이유**도, 하위 말은 못 이길 이유와 함께 강점도 있으면 넣는다. [사용자]
- 이유를 **경주 전에 저장·고정**해 두고, 결과가 나온 뒤 그 이유가 맞았는지 따지는 결과 후 코멘트(③)를 만든다. [사용자] → 이번 범위는 ①+②지만 ③이 가능하도록 설계해야 한다.
- 부수 효과 [Claude 판단]: 이유를 같은 형식으로 빠짐없이 쌓으면, 몇 달 뒤 "속도지수 1위가 강점이었던 1순위 말이 실제로 몇 % 이겼나" 같은 **이유별 적중 통계**를 낼 수 있다(모델 개선 재료).

## 2. 범위

### 목표
- **① 이유 뽑기·저장**: 예측을 만들 때 출전마 전원의 이유를 계산해 저장. 모든 경주 자동, AI 호출 없음.
- **② 클릭형 AI 코멘트**: AI 예측 화면에서 버튼을 누른 경주만 Claude로 판세 요약 문단을 만들어 저장. [사용자] (모든 경주에 토큰을 쓰지 않기 위함)
- **근거 칩 표시**: AI 예측 화면 말 카드에 ▲강점·▼약점 칩을 숫자와 함께 항상 표시. AI 불필요.

### 비목표 (이번에 안 함)
- ③ 결과 후 코멘트(복기 + 이유 검증) — 별도 설계. 단 저장 구조는 ③을 수용해야 한다(§5.2 `kind`).
- 유튜브 대본 생성, 코멘트 말투 확정 — 말투는 "일단 기본으로 만들고 써 보며 고친다". [사용자]
- 과거 경주 이유 백필 — 배포 시점부터 쌓는다. [Claude 판단] (조합배당 수집과 같은 forward-only 방식. 필요하면 후속)
- 모델·피처·학습 변경. 레거시 `item_scores`·21항목 어댑터 제거(그대로 둔다).
- 이유 기반 통계 화면(③ 이후).

### 반목표 (작동해도 이러면 실패)
- AI가 **넘겨받은 이유 밖의 근거를 지어내는 것**.
- **모델이 안 쓰는 정보(주행심사)를 "모델 판단 근거"로 표기**하는 것.
- **경주 결과가 경주 전 코멘트에 새는 것**(경주 후에 버튼을 눌러도 경주 전 정보만 써야 한다).
- 공개 사이트에서 **아무나 버튼을 눌러 토큰을 쓰는 것**.
- 다시 만들기가 **이전 코멘트를 덮어쓰는 것**(말투 개선 이력이 사라진다).
- 무거운 이유 데이터가 주간 목록 조회 등에 딸려 와 **Supabase egress가 크게 느는 것**(이 프로젝트는 egress 제약이 있다).

## 3. 배경 — 지금 구조 (구현자가 알아야 할 것)

- 라이브 모델 = **v7-shape (`model_versions.id=7`, 로지스틱)**, 피처 108개. 정의 정본은 [docs/feature_catalog.md](../../feature_catalog.md).
- 채점: `src/engine/scorePredictor.ts`의 `scoreRaceRows()` → 말마다 `scoreLogistic()`(`src/engine/logisticScorer.ts`). 이 순간 **피처 raw 값(`buildFeatures(input)`)과 피처별 기여(βᵢ·zᵢ, zᵢ=(raw−mean)/std)가 메모리에 다 있다**. 지금은 기여를 21개 레거시 항목으로 합쳐 `predictions.item_scores`에만 저장하고 raw 값은 버린다.
- **21항목은 초기 Spearman 버전의 흔적**이다. v7은 이를 쓰지 않고, `featureItemMap.ts`가 표시용으로 다시 묶을 뿐이다. 이름과 내용이 어긋난다(예: "수득상금" 칸에 통산 착순·복승률, "배당률" 칸에 과거 인기). → 이유는 21항목을 물려받지 않고 **새 23개 묶음**(§4.1)을 쓴다. [사용자 승인]
- 예측 저장과 고정 규칙(이미 있음, 그대로 상속):
  - `src/sync/raceCardSync.ts`: 결과가 없는 경주만 `predictions`를 경주 단위 delete→insert. 결과가 있으면 스킵(사전 스냅샷 보호). 출마표 잡은 수·목·금에 **내일~일요일**만 받으므로 경주 당일에는 재계산되지 않는다.
  - `src/sync/dailySync.ts`: 예측이 없는 경주만 `forcePrecompetition: true`로 보충 insert. 이후 `actual_ord`만 UPDATE.
  - → **이유를 `predictions` 행에 같이 실으면 고정 규칙이 공짜로 따라온다.**
- 주행심사: `gate_tests` 테이블(migration 019, anon 읽기 허용, `sync:gate`로 주간 수집). **v7은 주행심사를 쓰지 않는다**(피처 1·2차 기각, 3차 판정 2027-01 초, `feat/gate-features` 브랜치).
- AI 예측 화면 = `client/src/pages/RaceDetail.tsx`(대시보드의 "AI 예측" 버튼). 상단에 **"AI 요약: (Claude API 연동 후 표시 예정)" 자리표시**가 있고, 상위 3두 `HorseCard` + "4-N위 펼치기"가 있다.
- 서버 함수 선례: `api/sync.ts`(Vercel Edge). 서버 환경변수에 비밀을 두고, 요청 헤더 `x-sync-key`가 `SYNC_SECRET`과 같아야 실행한다. 설정탭 수동 버튼이 호출. 테스트 `api/sync.test.ts`.

## 4. ① 이유 뽑기·저장

### 4.1 이유 묶음 23개 [사용자 승인]

| # | id(예시) | 묶음 | 포함 피처 (v7) | 대표값 예 |
|---|---|---|---|---|
| 1 | speed | 속도능력지수 | `speed_ability_raw`(+missing) | 지수 85 (1/12) |
| 2 | rating | 레이팅 | `rating_abs`, `rating_rel`, `rating_minus_field_mean` | 레이팅 72, 필드 평균 +8 |
| 3 | class_move | 등급 이동 | `class_move` | 한 등급 강급 |
| 4 | career | 통산 성적 | `career_finish_ratio`(+m), `career_place_rate`(+m), `career_n`, `earnings_asof_log`(+m), `late_finish_ratio_mean` | 통산 18전 복승률 33% |
| 5 | recent_form | 최근 착순 | `recent_ord_mean/slope/std/last`, `hist_n` | 최근 5전 5·4·2·1·1착 |
| 6 | time_improve | 기록 단축 | `sectional_total_improve`, `sectional_last_improve` | 같은 거리 0.8초 단축 |
| 7 | closing | 종반 능력 | `late_200m_speed_mean`, `late_pos_g1f_mean`, `late_pos_g1f_ratio_mean`, `late_gain_mean`, `early_to_finish_gain_mean` | 막판 200m 속도 2/12 |
| 8 | style_pace | 주행 성향×페이스 | `style_avg_ratio`(+m), `style_stddev`(+m), `early_pos_s1f_mean`, `early_pos_s1f_ratio_mean`, `x_{front,pace,stalker,closer}_{hot,normal,slow}` | 선행형, 느린 페이스 예상 |
| 9 | shape | 예상 전개 | `shape_pred_gap`, `shape_p_achieve` | 선두와 0.3초, 역전 41% |
| 10 | distance | 거리 적성 | `dist_finish_ratio`(+m), `same_dist_n` | 1400m 4전 상위 30% |
| 11 | track | 주로 적응 | `track_improvement` | 이 경마장 평균보다 1.2착 좋음 |
| 12 | burden | 부담중량 | `burden_over_avg`, `burden_ord_mean` | 평소보다 2kg 가벼움 |
| 13 | jockey | 기수 | `jockey_career_qu/win`, `jockey_recent_win/n` | 최근 90일 승률 21% (1/12) |
| 14 | chemistry | 기수-말 궁합 | `chemistry_improvement`, `combo_n` | 이 기수와 3전, 1.5착 좋음 |
| 15 | trainer | 조교사 | `trainer_top3`, `trainer60_n`, `trainer_recent_top2/n` | 60일 top3율 35% |
| 16 | interval | 휴양 간격 | `interval_days`, `interval_b_*` 8개 | 98일 만의 출전 |
| 17 | gate | 출발번호 | `gate_relative` | 12번 (가장 바깥) |
| 18 | age_sex | 나이·성별 | `age`, `sex_mare`, `sex_gelding`, `x_young_short`, `x_old_long` | 6세 암말 |
| 19 | season | 계절 성적 | `season_top3`, `season_n` | 겨울 5전 top3 3회 |
| 20 | popularity | 과거 인기 | `recent_pop_top2` | 최근 5전 중 4번 인기 1~2위 |
| 21 | training | 조교 | `train_*` 12개 | 주 3회 조교, 마지막 기수 기승 |
| 22 | medical | 의료 | `med_bled_asof/days_since`, `med_fatigue_asof/days_since` | 45일 전 피로회복 처치 |
| 23 | body_weight | 마체중 | `weight_diff_last/slope/n`, `body_weight`, `body_weight_minus_field_mean` | 3전 연속 체중 증가 |

**이유에서 제외** [사용자 승인]
- 경주 공통 피처: `rc_dist`, `field_rating_mean`, `field_rating_max`, `pace_hot`, `pace_slow`. 모든 말에 같은 값이라 말끼리의 차이를 설명하지 못한다. 경주 맥락(거리·예상 페이스)은 코멘트 입력의 경주 정보로 따로 넘긴다.
- 혈통 `pedigree_dsa_mean`(+m): 원재료 0%.
- `body_weight*`는 경주 전에 값이 없다(사전 모드 0). 묶음 23에는 남기되 대표값은 체중 변화 추세(`weight_diff_*`)로 한다. 당일 마체중은 표시하지 않는다.

**규칙**
- 피처→묶음 매핑은 **새 파일 하나에 단일 출처**로 둔다(예: `src/engine/reasons/reasonGroups.ts`). `featureItemMap.ts`(21항목)는 건드리지 않는다.
- 매핑에 없는 v7 피처가 생기면(향후 모델 교체) **테스트가 실패**해야 한다: "활성 모델 피처 전부가 묶음 23개 또는 제외 목록 중 정확히 하나에 속한다". 3차 판정이 통과해 `gtest_*` 피처가 들어오면 24번째 묶음 "주행심사"를 추가한다.

### 4.2 말 한 마리 × 묶음 하나에 저장할 것

| 필드 | 뜻 |
|---|---|
| `contrib` | 묶음에 속한 피처 기여(βᵢ·zᵢ) 합. `itemContributions`와 같은 계산(누락 피처는 raw=0 패리티 유지) |
| `rel` | **출전마 대비 상대 기여** = `contrib − (같은 경주 출전마 contrib 평균)`. 강약 판정의 기준. [Claude 판단] 이유는 "이 경주에서 왜 이 순위인가"라 평균적인 말이 아니라 출전마끼리 비교해야 한다. **단 기록 있는 말은 기록 있는 말끼리의 평균과 비교**한다(기록 없는 말은 전체 평균과 비교) — 기록 없는 말을 모델이 크게 깎아 평균이 내려가 "7두 중 6위인데 ▲"가 뜨던 것을 실측으로 확인(2026-12-05 사용자 결정) |
| `dir` | `rel > 0` → ▲ / `< 0` → ▼ |
| `value` | 대표 raw 값(숫자 또는 숫자 배열; 예 최근 착순 `[5,4,2,1,1]`). 결측이면 null |
| `missing` | 기록 없음 여부(데뷔마 등). "첫 출전이라 속도지수 없음"도 이유가 된다 |
| `field_rank` / `field_n` | 대표값의 출전마 중 순위 / 값이 있는 두수. "좋은 쪽"이 1위가 되도록 묶음별 방향 정의(예: 착순은 낮을수록, 속도는 높을수록). 동률 처리 [빌더 재량] |
| `text` | 사람이 읽는 한 줄(예 "최근 5전 우승마 평균보다 0.6% 느림 (7두 중 1위)"). 묶음별 포맷터가 만든다. 속도능력지수(기준 우승기록÷내 기록, 0.97~1.0대)는 소수로는 구분이 안 돼 **우승마 평균 대비 %**로 표기(2026-12-05 사용자 결정) |

- **대표값은 묶음당 하나**(숫자, 숫자 배열, 짧은 문자열 중 하나)로 통일한다. 예: 최근 착순은 배열, 주행 성향은 "선행형" 같은 문자열. 자연스러운 크기 순서가 없는 묶음(주행 성향×페이스, 나이·성별 등)은 `field_rank`/`field_n`을 null로 둔다. **강약 판정은 언제나 `rel`이고 대표값은 보여주기용**이다. [Claude 판단 — 빌더 점검 후 확정]
- **23개 묶음 전부 저장**한다(칩에 안 보이는 것까지). ③과 이유별 통계가 어떤 각도로든 따질 수 있어야 해서다. [Claude 판단]
- 묶음별 대표값·포맷터·좋은 방향 정의는 [빌더 재량]이되, 표 4.1의 "대표값 예"를 따르고 단위는 feature_catalog 산식대로(예 `gate_relative`는 화면에 실제 게이트 번호로 되돌려 표시).
- ⚠️ 함정: 묶음 안 피처끼리 계수 부호가 엇갈린다(예 `rating_abs` −0.036, `rating_minus_field_mean` +0.121). **강약은 묶음 합 `rel`로만 판정**하고 개별 피처 계수로 이유를 만들지 않는다. (메모: 계수 순위 ≠ 중요도)

### 4.3 주행심사 참고 정보 (모델 밖) [사용자 요청 · Claude 판단으로 구분 방식 결정]

- 말마다 **직전 경주 이후의 가장 최근 주행심사 1건**(직전 경주가 없으면 경주일 이전 가장 최근 1건)을 별도 칸에 저장: 심사일, 회차 내 순위/두수, 기록(초), 심사사유, 판정(합격 등).
- 매칭 키 `hr_no`. **경주일 이전 심사만**(as-of).
- 저장 위치는 이유와 같은 행이지만 **`ref`(참고) 칸으로 분리**해 23개 묶음과 섞지 않는다. 화면·프롬프트 모두 "참고(모델 밖)"로 표기.
- 조회 실패는 예측 저장을 막지 않는다(경고만, `ref` 비움).

### 4.4 저장 위치와 시점

- `predictions`에 **`reasons JSONB` 컬럼 추가**(새 migration `020_prediction_reasons.sql`, 멱등). 내용: `{ v: <이유 스키마 버전>, groups: { <id>: {contrib, rel, dir, value, missing, field_rank, field_n, text}, ... }, ref: { gate_test: {...} | null }, race: { pace_type, front_count } }`. 정확한 모양은 [빌더 재량].
- **예상 페이스는 여기 `race` 칸에 같이 저장한다.** 페이스는 DB 컬럼이 아니고 `scorePredictor.ts`의 `computePaceType`(서버)과 `client/src/lib/pace.ts`(화면)에서 따로 계산된다. 채점 때 쓴 값을 그대로 저장해야 코멘트가 모델이 본 것과 같은 페이스를 말한다. Edge 함수가 다시 계산하거나 클라이언트가 보낸 값을 믿지 않는다. 경주 공통 값이라 말마다 중복되지만 작다. [Claude 판단 — 빌더 점검 후 확정]
- 계산은 `scoreRaceRows()` 안 또는 바로 옆 순수 함수에서(경주 단위 입력 → 말별 reasons). 출전마 평균·순위가 필요하므로 **경주 단위**로 계산. 주행심사 조회는 `gatherRaceInputs()` 배치 조회에 붙이는 것을 권장(경주당 1쿼리).
- 선형 모델(`LINEAR_MODEL_TYPES`)일 때만 만든다. rho-legacy 경로는 `reasons=null`.
- **섀도 예측(`shadow_predictions`)에는 만들지 않는다.** [Claude 판단]
- 이로써 raceCardSync·dailySync 보충 경로가 자동으로 reasons를 실어 저장하고, **결과 도착 후에는 다시 쓰이지 않는다**(기존 규칙).
- DuckDB 미러: 컬럼 추가 시 `predictions` 전량 재수신이 자동으로 일어난다(pipeline_guide DuckDB 절). JSONB 객체 컬럼은 `localDb.ts`의 기존 처리 경로를 확인할 것.

### 4.5 egress 방어

- 클라이언트의 `predictions` `select('*')` 중 **여러 경주를 한꺼번에 읽는 것**은 `reasons`를 빼고 필요한 컬럼만 명시하도록 고친다. 확인된 곳: `client/src/lib/queries.ts` `useWeeklyPicks`(주간 전체). `usePredictionsByRace`(한 경주)는 그대로 둬도 된다. 나머지 `select('*')`·스크립트 쪽도 같은 기준으로 점검. [Claude 판단]
- 대략 규모(가설): 23묶음 × ~100B ≈ 말당 2~3KB → 한 경주 30KB 내외.

## 5. ② 클릭형 AI 코멘트

### 5.1 흐름

1. AI 예측 화면 상단 "AI 요약" 상자: 저장된 코멘트는 누구에게나 보인다. 버튼은 **이 브라우저에 암구호(`localStorage` `kra_sync_key`, 설정탭이 저장)가 있을 때만** 보이고, 없으면 "설정탭에서 암구호를 입력하면 만들 수 있어요" 안내만 나온다. [Claude 판단] 저장된 코멘트가 없으면 **[AI 코멘트 만들기]** 버튼, 있으면 최신 코멘트 + 생성 시각 + "경주 전 기준" 표시 + **[다시 만들기]**. [사용자 승인 — 시안 B]
2. 버튼 → 새 서버 함수 `api/comment.ts`(Vercel Edge, `api/sync.ts` 패턴) 호출. 본문 `{race_date, meet, rc_no}`.
3. 서버 함수:
   - **암구호 검사**: 헤더 `x-sync-key` = `SYNC_SECRET` 재사용. 불일치 401. 개인용 도구라 같은 암구호가 sync 디스패치와 코멘트 생성을 함께 여는 것을 감수한다. [Claude 판단]
   - **연타 방지**: 같은 경주의 `kind='pre'` 코멘트가 60초 안에 만들어졌으면 429. 클라이언트도 요청 중에는 버튼을 비활성화한다. [Claude 판단]
   - Supabase(서비스 키)에서 그 경주의 `predictions`(reasons 포함, `predicted_rank`, `p_win`, `p_top3`)와 `races`의 **경주 전 정보**(거리, 주로, `rc_name`·`age_cond`·`prize_cond`, 두수)를 읽는다. 예상 페이스는 `reasons.race`에서 가져온다(§4.4).
   - **결과 필드(`actual_ord`, `race_entries.ord`, 구간 결과, 확정배당)는 읽지도 넘기지도 않는다.** → 경주 후에 눌러도 경주 전 코멘트가 오염되지 않는다.
   - reasons가 없는 경주(배포 이전 등)는 409 + "이 경주는 이유 데이터가 없어요".
   - 프롬프트 구성(§5.3) → Claude 호출 → `race_comments`에 **insert**(덮어쓰기 금지) → 결과 반환.
4. 화면은 해당 경주의 최신 `kind='pre'` 코멘트를 보여준다. 이전 것은 이력으로 남는다(이력 열람 UI는 [빌더 재량], 최소는 미표시).

### 5.2 `race_comments` 테이블 (migration 020에 함께 또는 021)

| 컬럼 | 뜻 |
|---|---|
| `id` | PK |
| `race_date`, `meet`, `rc_no` | 경주 키 |
| `kind` | `'pre'`(경주 전) — ③에서 `'post'` 추가 예정 |
| `body` | 생성된 코멘트 본문 |
| `model` | 호출한 Claude 모델 id |
| `prompt_version` | 프롬프트 버전 문자열(말투를 고쳐 가며 비교하려고) |
| `model_version` | 이유를 만든 예측 모델 버전(`predictions.model_version`) |
| `input` | Claude에 넘긴 입력 스냅샷(JSONB). ③에서 "그때 무엇을 보고 썼나"를 재현하기 위함 |
| `usage` | 입력·출력 토큰 수 |
| `created_at` | 생성 시각 |

- RLS: anon 읽기, 쓰기는 service_role만(`combo_dividends`와 같은 방식).
- 경주당 최신 1건 조회 인덱스 `(race_date, meet, rc_no, kind, created_at desc)`.

### 5.3 프롬프트 원칙

- 입력: 경주 정보 + 출전마 전원(예측 순위, 확률, 23개 묶음 `text`/`dir`/`rel`, 주행심사 `ref`).
- 지시(필수):
  - **입력에 있는 사실만 쓴다.** 숫자를 바꾸거나 없는 근거를 만들지 않는다.
  - 주행심사는 반드시 **"모델은 보지 않은 참고 정보"**로 구분해 쓴다.
  - 1순위 말의 약점(1위를 못 할 이유)과, 하위권에서 눈여겨볼 말(강점이 뚜렷한 말·주행심사가 좋은 데뷔마 등)을 포함한다.
  - 판세(예상 페이스·전개) → 1·2·3순위 → 눈여겨볼 말 순서의 짧은 문단 몇 개. 한국어.
- 말투·길이는 확정하지 않는다. 기본값으로 시작하고 `prompt_version`을 올려 가며 고친다. [사용자]
- 모델 선택은 [빌더 재량]. 구현 시 `claude-api` 스킬로 최신 모델 id·SDK 사용법을 확인한다. 비용 대비 Sonnet급 권장 [Claude 판단].
- Edge 런타임이면 SDK 대신 `fetch`로 Messages API를 호출해도 된다 [빌더 재량]. 키는 Vercel 서버 환경변수 `ANTHROPIC_API_KEY`(번들 밖).

### 5.4 근거 칩 (AI 불필요, 항상 표시) [사용자 승인 — 시안 B]

- 위치: `RaceDetail.tsx`의 `HorseCard`(상위 3 + 펼친 4~N 전부).
- 말 카드당 **▲ 최대 3개**(`rel` 큰 순) + **▼ 최대 2개**(`rel` 작은 순) + **ⓘ 주행심사 참고 1개**(있을 때, 파란색 "참고(모델 밖)"). [Claude 판단, 사용자 이의 없음]
- 정렬은 `rel` 원값(로짓 단위)으로 하고 **묶음별 정규화는 하지 않는다**. 피처가 많은 묶음(조교 11개, 휴양 9개)의 `rel`이 크게 나오면, 그것이 모델이 실제로 그만큼 반영했다는 뜻이다. 다만 특정 묶음이 거의 모든 말에 칩으로 붙는다면 실측 후 다시 본다. [Claude 판단 — 빌더 점검 후 확정]
- 너무 작은 `rel`을 칩에서 걸러낼 최소 기준은 **처음엔 두지 않거나 아주 작게** 시작하고, 몇 경주를 실측해 정한다(직관으로 임계값 확정 금지). [Claude 판단]
- `reasons`가 null인 경주는 칩을 숨긴다(기존 화면 그대로).

## 6. 제약

- Vercel에는 `client/` + `api/`만 배포된다. 이유 계산은 sync(로컬·GitHub Actions)에서, 코멘트 생성은 Edge 함수에서.
- KRA API 호출은 이 작업에 추가되지 않는다(주행심사는 이미 DB에 있음).
- Supabase egress 제약 — §4.5.
- 이 프로젝트 관례: API·스키마 변경 시 [docs/api_spec.md](../../api_spec.md) 갱신, 파이프라인 구조 변경 시 [docs/data_flow.md](../../data_flow.md), UI는 [docs/status/06-ui.md](../../status/06-ui.md), 기능 마일스톤은 `docs/history/service-evolution.md`. 새 서버 환경변수(`ANTHROPIC_API_KEY`, `SUPABASE_SERVICE_ROLE_KEY` on Vercel)는 [docs/DEPLOYMENT.md](../../DEPLOYMENT.md)에.
- migration 적용과 Vercel 환경변수 설정은 **사용자가** 한다(공유 상태). 빌더는 SQL 파일과 설정 안내를 준비.

## 7. 검증

- 단위 테스트(vitest, TDD):
  - 묶음 매핑 완전성(§4.1 규칙) — v7 피처 108개 전부 소속.
  - 묶음 `contrib` 합 + 제외 피처 기여 + intercept = 기존 `total`(패리티). 순위 무변화.
  - `rel`의 출전마 합 = 0, `field_rank` 방향(좋은 쪽 1위), 결측 처리(데뷔마).
  - 포맷터: 대표값 → `text`.
  - 주행심사 as-of(경주일 이후 심사 무시), 직전 경주 이후 범위.
  - 칩 선택(최대 3/2/1, 정렬).
  - `api/comment.ts`: 본문 파싱, 암구호 401, reasons 없음 409, **입력에 결과 필드가 없음**.
  - 프롬프트 빌더: 주행심사가 "참고"로 구분되어 들어감.
- 통합 확인(사용자 실행): 다음 수요일 출마표 sync 후 `predictions.reasons`가 채워졌는지 SQL로 확인 → AI 예측 화면에서 칩 확인 → 한 경주 버튼으로 코멘트 생성.
- `npm run build`, `npm run test:run`, `client` 빌드 통과.

## 8. ③을 위해 지금 지켜야 할 것

- `predictions.reasons`는 결과 후 덮어쓰지 않는다(기존 규칙 유지 확인 테스트 권장).
- `race_comments.kind`·`input` 스냅샷 유지.
- 이유 스키마에 버전(`v`)을 둔다. 형식이 바뀌어도 과거 이유를 해석할 수 있게.

## 9. 빌더에게 맡긴 것

JSON 정확한 모양, 묶음 id·포맷터·대표값 세부, 동률 처리, 이력 열람 UI 여부, Claude 모델·호출 방식, 프롬프트 첫 문구, 칩 스타일(기존 디자인 토큰 사용), migration을 하나로 할지 둘로 할지.
