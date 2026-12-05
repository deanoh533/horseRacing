# 예측 이유 저장 + 클릭형 AI 코멘트 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 예측 때 출전마 전원의 "이유"(23개 묶음 × 실제값·출전마 순위·강약)를 `predictions.reasons`에 경주 전 고정 저장하고, AI 예측 화면에서 근거 칩을 항상 보여주며, 버튼을 누른 경주만 Claude로 판세 요약을 만들어 `race_comments`에 쌓는다.

**Architecture:** 이유 계산은 채점 순간(`scoreRaceRows`)에 순수 함수로 경주 단위 처리 — 기존 predictions 저장·고정 규칙을 그대로 상속한다. 코멘트는 Vercel Edge 함수 `api/comment.ts`가 Supabase REST(서비스 키)로 경주 전 정보만 읽어 Claude Messages API를 `fetch`로 호출하고 insert한다. 화면은 `RaceDetail.tsx`에 칩·요약 상자를 붙인다.

**Tech Stack:** TypeScript(NodeNext, `.js` 확장자 import), vitest, Supabase(Postgres+PostgREST), Vercel Edge, React+Vite+Tailwind+@tanstack/react-query.

**Spec:** `docs/superpowers/specs/2026-12-05-race-reasons-ai-comment-design.md` (실행자는 반드시 함께 읽을 것)

## Global Constraints

- 작업 위치: 워크트리 `C:\Users\mjy76\Documents\projectFolder-race-reasons`, 브랜치 `feat/race-reasons`. 모든 명령은 이 폴더에서.
- 이유 묶음은 23개(§4.1). 21항목 어댑터 `src/engine/features/featureItemMap.ts`·`predictions.item_scores`는 건드리지 않는다.
- 이유 제외 피처: `rc_dist`, `field_rating_mean`, `field_rating_max`, `pace_hot`, `pace_slow`, `pedigree_dsa_mean`(+`__missing`).
- 강약 판정은 언제나 `rel = contrib − 출전마 contrib 평균`(로짓 단위, 묶음별 정규화 없음). 대표값은 보여주기용.
- 주행심사는 모델 밖 참고 정보 — `reasons.ref.gate_test`로만, 묶음에 섞지 않는다. 화면·프롬프트 표기 "참고(모델 밖)".
- 섀도 예측(`shadow_predictions`)·rho-legacy 경로에는 reasons를 만들지 않는다(null).
- 코멘트 입력에 결과·경주일 상태 필드 금지: `actual_ord`, `ord`, `track`(주로상태), `weather`, 구간 결과, 배당.
- 암구호: 헤더 `x-sync-key` = 서버 env `SYNC_SECRET`. 연타 방지 60초(429). 코멘트는 insert만(덮어쓰기 금지).
- 칩: 말 카드당 ▲ 최대 3 + ▼ 최대 2 + ⓘ 주행심사 1.
- 프롬프트 버전 문자열 시작값 `'pre-v1'`. 모델 id는 env `COMMENT_MODEL` 우선, 기본 `'claude-sonnet-5-5'` (구현 시 `claude-api` 스킬로 최신 id 확인).
- **배포 순서(필수):** migration 020 적용 → 그 뒤에 main 머지. 반대로 하면 GitHub Actions 출마표 sync가 `reasons` 컬럼 없음으로 insert 실패한다. migration 적용·Vercel env 설정은 사용자가 한다.
- 커밋 메시지 한국어 + scope, 끝에 `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- 매 커밋 전 `npm run test:run` 통과, 타입체크 통과.

## Review Focus

1. **전원 데뷔 경주**(모든 말이 기록 없음) → 이유가 만들어지고, 순위는 null, 문구는 "기록 없음" 류, 칩은 깨지지 않는다. → Task 3 테스트 `전원 결측 경주`.
2. **모든 말의 기여가 같음 / 출전 1두** → `rel=0`, `dir='flat'`, 칩 0개(▲▼ 없음). → Task 3 `rel 전부 0이면 flat`, Task 6 `flat은 칩에서 빠진다`.
3. **비유한 값(NaN·Infinity) 피처** → 대표값 null·missing 처리, JSON 저장 가능. → Task 2 `비유한 값은 결측`.
4. **Claude 호출 실패·타임아웃** → 502 + 메시지, `race_comments`에 아무것도 insert하지 않는다, 다시 누를 수 있다. → Task 5 `Claude 실패 시 insert 안 함`.
5. **일부 말만 reasons null**(나중에 추가된 행 등) → 코멘트 입력에는 그 말이 이유 없이 포함되고, 전원 null일 때만 409. → Task 5 `일부 null 허용, 전원 null 409`.

---

### Task 1: 이유 타입 + 피처→묶음 매핑

**Files:**
- Setup: 워크트리에 의존성 설치 `npm install` 그리고 `cd client && npm install` (최초 1회)
- Create: `src/engine/reasons/types.ts`
- Create: `src/engine/reasons/reasonGroups.ts`
- Create: `src/engine/reasons/v7Features.fixture.ts`
- Test: `src/engine/reasons/reasonGroups.test.ts`

**Interfaces:**
- Produces (`types.ts`, 의존성 없는 순수 타입 파일 — api에서도 `import type`으로 씀):
  ```ts
  export type ReasonGroupId =
    | 'speed' | 'rating' | 'class_move' | 'career' | 'recent_form' | 'time_improve'
    | 'closing' | 'style_pace' | 'shape' | 'distance' | 'track' | 'burden'
    | 'jockey' | 'chemistry' | 'trainer' | 'interval' | 'gate' | 'age_sex'
    | 'season' | 'popularity' | 'training' | 'medical' | 'body_weight';
  export interface GroupReason {
    contrib: number; rel: number; dir: 'up' | 'down' | 'flat';
    value: number | number[] | string | null; missing: boolean;
    field_rank: number | null; field_n: number | null; text: string;
  }
  export interface GateTestRef {
    test_date: number; meet: number; rank: number | null; field_n: number | null;
    time_sec: number | null; reason: string | null; verdict: string;
  }
  export interface RacePace { pace_type: 'HOT' | 'NORMAL' | 'SLOW'; front_count: number | null; }
  export interface PredictionReasons {
    v: 1;
    groups: Record<ReasonGroupId, GroupReason>;
    ref: { gate_test: GateTestRef | null };
    race: RacePace;
  }
  ```
- Produces (`reasonGroups.ts`):
  - `REASON_GROUPS: ReadonlyArray<{ id: ReasonGroupId; label: string }>` — 23개, 스펙 §4.1 순서·한글 이름 그대로(속도능력지수, 레이팅, 등급 이동, 통산 성적, 최근 착순, 기록 단축, 종반 능력, 주행 성향×페이스, 예상 전개, 거리 적성, 주로 적응, 부담중량, 기수, 기수-말 궁합, 조교사, 휴양 간격, 출발번호, 나이·성별, 계절 성적, 과거 인기, 조교, 의료, 마체중).
  - `EXCLUDED_REASON_FEATURES: ReadonlySet<string>` — Global Constraints의 6개 본체명.
  - `featureToReasonGroup(feature: string): ReasonGroupId | 'excluded' | null` — `__missing` 접미사는 본체와 같게. 정확한 이름 맵(스펙 §4.1 표의 "포함 피처")을 먼저 보고, 없으면 접두사 규칙: `train_`→`training`, `med_`→`medical`, `interval_b_`→`interval`, `/^x_(front|pace|stalker|closer)_/`→`style_pace`. 그래도 없으면 `null`. (`x_young_short`·`x_old_long`은 정확한 맵에서 `age_sex`.)
- Produces (`v7Features.fixture.ts`): `export const V7_FEATURES: readonly string[]` — 아래 108개 그대로.
  ```
  age body_weight body_weight_minus_field_mean burden_ord_mean burden_over_avg career_finish_ratio career_finish_ratio__missing career_n career_place_rate career_place_rate__missing chemistry_improvement class_move combo_n dist_finish_ratio dist_finish_ratio__missing early_pos_s1f_mean early_pos_s1f_ratio_mean early_to_finish_gain_mean earnings_asof_log earnings_asof_log__missing field_rating_max field_rating_mean gate_relative hist_n interval_b_14_20 interval_b_21_27 interval_b_28_35 interval_b_36_45 interval_b_46_60 interval_b_61_90 interval_b_90p interval_b_lt14 interval_days jockey_career_qu jockey_career_win jockey_recent_n jockey_recent_win late_200m_speed_mean late_finish_ratio_mean late_gain_mean late_pos_g1f_mean late_pos_g1f_ratio_mean med_bled_asof med_bled_days_since med_fatigue_asof med_fatigue_days_since pace_hot pace_slow pedigree_dsa_mean pedigree_dsa_mean__missing rating_abs rating_minus_field_mean rating_rel rc_dist recent_ord_last recent_ord_mean recent_ord_slope recent_ord_std recent_pop_top2 same_dist_n season_n season_top3 sectional_last_improve sectional_total_improve sex_gelding sex_mare shape_p_achieve shape_pred_gap speed_ability_raw speed_ability_raw__missing style_avg_ratio style_avg_ratio__missing style_stddev style_stddev__missing track_improvement train_count train_count_per_week train_days_since_last train_freq_slope train_has_data train_jockey_ridden_ratio train_last_rider_is_jockey train_run_cnt_mean train_term_last train_term_mean train_term_slope train_window_is_fallback trainer60_n trainer_recent_n trainer_recent_top2 trainer_top3 weight_diff_last weight_diff_n weight_diff_slope x_closer_hot x_closer_normal x_closer_slow x_front_hot x_front_normal x_front_slow x_old_long x_pace_hot x_pace_normal x_pace_slow x_stalker_hot x_stalker_normal x_stalker_slow x_young_short
  ```

- [ ] **Step 1: 실패하는 테스트 작성** — `reasonGroups.test.ts`
  ```ts
  it('v7 피처 108개 전부가 묶음 또는 제외 중 하나에 속한다', () => {
    expect(V7_FEATURES).toHaveLength(108);
    const unmapped = V7_FEATURES.filter((f) => featureToReasonGroup(f) === null);
    expect(unmapped).toEqual([]);
  });
  it('묶음은 23개이고 모든 묶음에 v7 피처가 하나 이상 있다', () => {
    expect(REASON_GROUPS).toHaveLength(23);
    const used = new Set(V7_FEATURES.map(featureToReasonGroup));
    for (const g of REASON_GROUPS) expect(used.has(g.id)).toBe(true);
  });
  it('__missing은 본체와 같은 묶음', () => {
    expect(featureToReasonGroup('speed_ability_raw__missing')).toBe('speed');
    expect(featureToReasonGroup('pedigree_dsa_mean__missing')).toBe('excluded');
  });
  it('제외·접두사·교차 규칙', () => {
    expect(featureToReasonGroup('rc_dist')).toBe('excluded');
    expect(featureToReasonGroup('pace_hot')).toBe('excluded');
    expect(featureToReasonGroup('train_term_slope')).toBe('training');
    expect(featureToReasonGroup('interval_b_90p')).toBe('interval');
    expect(featureToReasonGroup('x_stalker_slow')).toBe('style_pace');
    expect(featureToReasonGroup('x_old_long')).toBe('age_sex');
    expect(featureToReasonGroup('late_finish_ratio_mean')).toBe('career');
    expect(featureToReasonGroup('class_move')).toBe('class_move');
    expect(featureToReasonGroup('body_weight')).toBe('body_weight');
    expect(featureToReasonGroup('unknown_new_feature')).toBeNull();
  });
  ```
- [ ] **Step 2: 실패 확인** — `npm run test:run -- src/engine/reasons/reasonGroups.test.ts` → FAIL(모듈 없음)
- [ ] **Step 3: `types.ts`·`reasonGroups.ts`·`v7Features.fixture.ts` 구현** (위 Interfaces 그대로)
- [ ] **Step 4: 통과 확인** — 같은 명령 → PASS
- [ ] **Step 5: 커밋** — `feat(reasons): 이유 묶음 23개 타입·피처 매핑 (v7 108개 완전성 테스트)`

---

### Task 2: 묶음별 대표값·문구 포맷터

**Files:**
- Create: `src/engine/reasons/reasonFormat.ts`
- Test: `src/engine/reasons/reasonFormat.test.ts`

**Interfaces:**
- Consumes: `ReasonGroupId` (Task 1), `ScoreEngineInput` (`src/engine/index.js`)
- Produces:
  ```ts
  export interface FormattedGroup {
    value: number | number[] | string | null;
    text: string;          // 순위 문구 제외 (순위는 Task 3이 붙인다)
    missing: boolean;
    sortKey: number | null; // 출전마 순위용 값. null이면 순위 안 매김
  }
  export const GROUP_BETTER: Record<ReasonGroupId, 'high' | 'low' | null>;
  export function formatGroup(id: ReasonGroupId, feats: ReadonlyMap<string, number>, input: ScoreEngineInput): FormattedGroup;
  ```
- 규칙: `feats`에 이름이 **없음**은 0이 아니라 결측이다. `__missing`=1이면 결측. 값이 `Number.isFinite`가 아니면 결측. 결측이면 `sortKey=null`, `value=null`, `text`는 "기록 없음"류(묶음별: 예 `speed` → "속도능력지수 기록 없음(첫 출전 등)", `interval` → "첫 출전").
- 묶음별 정의(대표 피처 / `GROUP_BETTER` / 문구 예 — 숫자 자릿수는 빌더 재량):

  | id | sortKey 원천 | better | 문구 예 |
  |---|---|---|---|
  | speed | `speed_ability_raw` | high | 속도능력지수 85.2 |
  | rating | `rating_abs` (0이면 결측) | high | 레이팅 72 (출전마 평균 +8) ← `rating_minus_field_mean` |
  | class_move | — | null | 한 등급 강급 / 같은 등급 / 승급 (`class_move` 부호, 음수=강급) |
  | career | `career_place_rate` (`career_n`=0이면 결측) | high | 통산 18전 복승률 33% |
  | recent_form | `recent_ord_mean` (`hist_n`=0 결측), value=`input.ord5` 오래된→최근 순 | low | 최근 5전 5·4·2·1·1착 |
  | time_improve | `sectional_total_improve` | high | 같은 거리 기록 0.8초 단축 / 0.5초 지연 |
  | closing | `late_200m_speed_mean` | high | 막판 200m 평균 16.4m/s |
  | style_pace | — (value=성향 라벨) | null | 선행형 · 오늘 느린 페이스 예상 — `style_avg_ratio` ≤0.15 도주 / ≤0.35 선행 / ≤0.65 선입 / 그 외 추입, `style_stddev`≥0.35면 자유형; 페이스는 `input.paceType` |
  | shape | `shape_pred_gap` | low | 예상 선두와 초반 0.3초 차 · 역전 가능성 41% (`shape_p_achieve`) |
  | distance | `dist_finish_ratio` | low | 이 거리 4전 평균 상위 30% (`same_dist_n`) |
  | track | `track_improvement` | high | 이 주로에서 평균보다 1.2착 좋음 |
  | burden | — | null | 과거 경주 평균보다 부담 +1.5kg (`burden_over_avg`) |
  | jockey | `jockey_recent_win` | high | 기수 최근 90일 승률 21% (`jockey_recent_n`전) |
  | chemistry | `chemistry_improvement` (`combo_n`=0 결측) | high | 이 기수와 3전, 평균보다 1.5착 좋음 |
  | trainer | `trainer_top3` | high | 조교사 60일 top3율 35% |
  | interval | — | null | 98일 만의 출전 (`interval_days`) |
  | gate | — | null | 12번 출발 (12두 중 가장 바깥) — `input.stOrd`·`input.totalHorses` |
  | age_sex | — | null | 6세 암말 (`input.age`·`input.sex`) |
  | season | `season_top3` (`season_n`=0 결측) | high | 같은 계절 5전 top3 60% |
  | popularity | `recent_pop_top2` | high | 최근 5전 중 인기 1~2위 80% |
  | training | `train_count_per_week` (`train_has_data`=0 결측) | high | 조교 주 3.0회 · 마지막 조교 2일 전 |
  | medical | — | null | 45일 전 피로회복 처치 / 출혈 이력(120일 전) / 처치 기록 없음 |
  | body_weight | — | null | 직전 체중 변화 +6kg (`weight_diff_last`, `weight_diff_n`=0 결측). 당일 마체중은 쓰지 않는다 |

- [ ] **Step 1: 실패하는 테스트 작성** — 대표 사례만:
  ```ts
  const feats = (o: Record<string, number>) => new Map(Object.entries(o));
  it('speed: 값과 sortKey', () => {
    const r = formatGroup('speed', feats({ speed_ability_raw: 85.2 }), {} as ScoreEngineInput);
    expect(r).toMatchObject({ missing: false, sortKey: 85.2 });
    expect(r.text).toContain('85.2');
  });
  it('speed: __missing=1이면 결측', () => {
    const r = formatGroup('speed', feats({ speed_ability_raw: 0, speed_ability_raw__missing: 1 }), {} as ScoreEngineInput);
    expect(r).toMatchObject({ missing: true, sortKey: null, value: null });
  });
  it('recent_form: ord5를 오래된→최근으로 보여주고 평균 착순을 sortKey로', () => {
    const r = formatGroup('recent_form', feats({ recent_ord_mean: 2.6, hist_n: 5 }), { ord5: [1, 1, 2, 4, 5] } as ScoreEngineInput);
    expect(r.value).toEqual([5, 4, 2, 1, 1]);   // ord5가 최근→오래된 순이면 뒤집어 저장 (실제 순서를 buildEngineInput에서 확인하고 맞출 것)
    expect(r.sortKey).toBe(2.6);
    expect(GROUP_BETTER.recent_form).toBe('low');
  });
  it('피처가 없으면 0이 아니라 결측', () => {
    expect(formatGroup('closing', feats({}), {} as ScoreEngineInput).missing).toBe(true);
  });
  it('비유한 값은 결측', () => {
    const r = formatGroup('speed', feats({ speed_ability_raw: Number.NaN }), {} as ScoreEngineInput);
    expect(r.missing).toBe(true);
    expect(JSON.stringify(r)).not.toContain('NaN');
  });
  it('gate·age_sex·style_pace는 순위 없음', () => {
    expect(GROUP_BETTER.gate).toBeNull();
    const g = formatGroup('gate', feats({ gate_relative: 0 }), { stOrd: 12, totalHorses: 12 } as ScoreEngineInput);
    expect(g.text).toContain('12번');
  });
  it('interval 결측은 "첫 출전"', () => {
    expect(formatGroup('interval', feats({}), { intervalDays: null } as ScoreEngineInput).text).toContain('첫 출전');
  });
  it('23개 묶음 모두 빈 입력에서 예외 없이 문자열을 낸다', () => {
    for (const g of REASON_GROUPS) expect(typeof formatGroup(g.id, feats({}), {} as ScoreEngineInput).text).toBe('string');
  });
  ```
- [ ] **Step 2: 실패 확인** — `npm run test:run -- src/engine/reasons/reasonFormat.test.ts` → FAIL
- [ ] **Step 3: `formatGroup`·`GROUP_BETTER` 구현** — 표대로. `ord5` 순서는 `src/engine/scorePredictor.ts`의 `buildEngineInput`에서 확인(hist5는 최신 우선)하고 테스트 주석과 맞춘다.
- [ ] **Step 4: 통과 확인** → PASS
- [ ] **Step 5: 커밋** — `feat(reasons): 묶음별 대표값·문구 포맷터`

---

### Task 3: 경주 단위 이유 계산 (`buildRaceReasons`)

**Files:**
- Modify: `src/engine/logisticScorer.ts` — 피처별 기여 헬퍼 추출
- Create: `src/engine/reasons/buildReasons.ts`
- Test: `src/engine/reasons/buildReasons.test.ts`

**Interfaces:**
- Produces (`logisticScorer.ts`): `export function featureContributions(model: LinearModel, features: { name: string; value: number }[]): { total: number; byFeature: Map<string, number> }` — 기존 `itemContributions` 루프와 같은 계산(입력에 없는 피처 raw=0 패리티, intercept 포함 total). `itemContributions`는 이것을 쓰도록 바꾼다(동작 불변).
- Produces (`buildReasons.ts`):
  ```ts
  export interface ReasonHorseInput {
    features: { name: string; value: number }[];   // buildFeatures(input)
    input: ScoreEngineInput;
    gateTest: GateTestRef | null;
  }
  export function buildRaceReasons(model: LinearModel, horses: ReasonHorseInput[], race: RacePace): PredictionReasons[];
  ```
  - 말별 묶음 `contrib` = 그 묶음에 속한 피처 기여 합(`featureToReasonGroup`). `'excluded'`·`null` 피처는 묶음에 안 넣는다(`null`은 프로세스당 1회 `console.warn`).
  - `rel` = contrib − 같은 경주 전 말 contrib 평균. `dir` = `rel > 1e-9 ? 'up' : rel < -1e-9 ? 'down' : 'flat'`.
  - `field_rank`·`field_n`: `GROUP_BETTER`가 null이 아니고 `sortKey`가 있는 말끼리만. 동률은 같은 순위(1,1,3 방식). `field_n`=값 있는 두수. 본인이 결측이면 둘 다 null.
  - 최종 `text` = 포맷터 `text` + (순위 있으면 ` (${field_n}두 중 ${field_rank}위)`).
  - 23개 묶음 전부 채운다. `v: 1`, `ref.gate_test` = 입력 그대로, `race` = 인자 그대로.

- [ ] **Step 1: 실패하는 테스트 작성** — 작은 가짜 모델(`features`/`means`/`stds`/`coef`/`intercept`)과 3두 경주로:
  ```ts
  it('패리티: 묶음 contrib 합 + 제외 피처 기여 + intercept = 총 logit', () => { /* featureContributions total과 비교, toBeCloseTo(…, 9) */ });
  it('itemContributions 결과는 리팩터 전과 같다', () => { /* 기존 logisticScorer.test.ts가 그대로 통과 */ });
  it('rel의 출전마 합은 0 (묶음마다)', () => { /* Σ rel ≈ 0 */ });
  it('field_rank: better=high면 큰 값이 1위, 동률은 같은 순위', () => {
    // speed_ability_raw 90, 90, 70 → 1, 1, 3
  });
  it('결측 말은 순위·두수에서 빠진다', () => { /* 2두만 값 → field_n=2, 결측 말 field_rank=null */ });
  it('text에 순위가 붙는다', () => { expect(r[0].groups.speed.text).toMatch(/\(3두 중 1위\)/); });
  it('전원 결측 경주', () => { /* 모든 말 speed 결측 → 모두 field_rank null, missing true, 23개 묶음 존재 */ });
  it('rel 전부 0이면 flat', () => { /* 같은 피처값 3두 → 모든 묶음 dir='flat' */ });
  it('gate_test·race는 그대로 실린다', () => { /* ref.gate_test, race.pace_type */ });
  ```
- [ ] **Step 2: 실패 확인** — `npm run test:run -- src/engine/reasons/buildReasons.test.ts src/engine/logisticScorer.test.ts` → 새 테스트 FAIL
- [ ] **Step 3: `featureContributions` 추출 + `buildRaceReasons` 구현**
- [ ] **Step 4: 통과 확인** → PASS (logisticScorer 기존 테스트 포함)
- [ ] **Step 5: 커밋** — `feat(reasons): 경주 단위 이유 계산 — 출전마 대비 상대 기여·순위`

---

### Task 4: 주행심사 참고 + 페이스 + 예측 행에 reasons 싣기 + migration

**Files:**
- Create: `src/engine/reasons/gateTestRef.ts`
- Test: `src/engine/reasons/gateTestRef.test.ts`
- Modify: `src/engine/scorePredictor.ts` — `computePaceType`(≈641행)·`RaceInputRow`(≈62행)·`PredictionRow`(≈46행)·`gatherRaceInputs`(배치 G 다음)·`scoreRaceRows`(≈347행)
- Test: `src/engine/scorePredictor.test.ts`(있으면 확장, 없으면 생성) 또는 `src/engine/reasons/scoreRaceRowsReasons.test.ts`
- Create: `supabase/migrations/020_prediction_reasons.sql`

**Interfaces:**
- Produces (`gateTestRef.ts`):
  ```ts
  export interface GateTestRow { hr_no: string; test_date: number; meet: number; trno: number; rank: number | null; time_sec: number | null; reason: string | null; verdict: string; }
  export function pickGateTestRef(rows: GateTestRow[], rcDate: number, prevRaceDate: number | null, sessionSize: (r: GateTestRow) => number | null): GateTestRef | null;
  export async function fetchGateTestRefs(sb: ReadClient, horses: { hr_no: string | null; prevRaceDate: number | null }[], rcDate: number): Promise<Map<string, GateTestRef>>; // key hr_no
  ```
  - `pickGateTestRef`: `test_date < rcDate` 이고 (`prevRaceDate`가 null이거나 `test_date > prevRaceDate`)인 것 중 가장 최근 1건. 같은 날 여러 건이면 `trno` 큰 것.
  - `fetchGateTestRefs`: `gate_tests`에서 `hr_no in (…)`, `test_date < rcDate`, `test_date >= rcDate−365일`을 `order('hr_no').order('test_date',{ascending:false})`로 읽고, 고른 회차들의 두수(`field_n`)는 그 `(test_date, meet, trno)` 행 수를 두 번째 조회(`test_date in (…)`)로 센다. 1000행 페이지네이션은 기존 `gatherRaceInputs` 패턴을 따른다.
- Produces (`scorePredictor.ts`):
  - `export function computePace(styleMap: Map<string, { avg: number | null; std: number | null }>): RacePace` — 기존 `computePaceType` 규칙 그대로(`frontCount>=3` HOT, `<=1` SLOW) + `front_count`. 기존 호출부는 `.pace_type` 사용.
  - `RaceInputRow`에 `gateTest?: GateTestRef | null; pace?: RacePace` (선택 — 기존 테스트 픽스처 호환).
  - `PredictionRow`에 `reasons: PredictionReasons | null`.
  - `gatherRaceInputs`: `fetchGateTestRefs`를 try/catch로 호출(실패 시 1회 경고, 빈 맵), 각 행에 `gateTest`(hr_no로 조회, 없으면 null)와 `pace` 부착. `prevRaceDate`는 이미 계산되는 `histByHorse.get(hr_name)?.[0]?.race_date ?? null`.
  - `scoreRaceRows`: `LINEAR_MODEL_TYPES` + artifact일 때만 `buildRaceReasons(artifact, rows.map(r => ({ features: buildFeatures(r.input), input: r.input, gateTest: r.gateTest ?? null })), rows[0]?.pace ?? { pace_type: rows[0]?.input.paceType ?? 'NORMAL', front_count: null })` → 각 행 `reasons`. 아니면 `reasons: null`.
  - `src/engine/shadowPredictor.ts`는 필드를 명시 매핑하므로 수정 불필요 — 테스트로 확인.
- Migration `020_prediction_reasons.sql` (멱등):
  ```sql
  ALTER TABLE predictions ADD COLUMN IF NOT EXISTS reasons JSONB;

  CREATE TABLE IF NOT EXISTS race_comments (
    id             BIGSERIAL    PRIMARY KEY,
    race_date      INT          NOT NULL,
    meet           INT          NOT NULL,
    rc_no          INT          NOT NULL,
    kind           VARCHAR(10)  NOT NULL CHECK (kind IN ('pre', 'post')),
    body           TEXT         NOT NULL,
    model          VARCHAR(60)  NOT NULL,
    prompt_version VARCHAR(30)  NOT NULL,
    model_version  INT,
    input          JSONB        NOT NULL,
    usage          JSONB,
    created_at     TIMESTAMPTZ  NOT NULL DEFAULT now()
  );
  CREATE INDEX IF NOT EXISTS race_comments_race_idx
    ON race_comments (race_date, meet, rc_no, kind, created_at DESC);
  ALTER TABLE race_comments ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS "anon_read" ON race_comments;
  CREATE POLICY "anon_read" ON race_comments FOR SELECT TO anon USING (true);
  NOTIFY pgrst, 'reload schema';
  ```
  헤더 주석에 스펙 경로와 "적용 후에 main 머지" 경고.

- [ ] **Step 1: 실패하는 테스트 작성**
  ```ts
  // gateTestRef.test.ts
  it('직전 경주 이후의 가장 최근 1건', () => { /* prev=20261101, 심사 1025·1110·1120 → 1120 */ });
  it('경주일 당일·이후 심사는 무시 (as-of)', () => { /* rcDate=20261205, 심사 1205 → 제외 */ });
  it('직전 경주가 없으면 경주일 이전 가장 최근', () => {});
  it('범위에 없으면 null', () => { /* 모든 심사가 prev 이전 */ });
  it('field_n은 sessionSize 결과', () => {});
  // scoreRaceRows reasons
  it('선형 모델이면 모든 행에 reasons(v=1, 23묶음)', () => {});
  it('rho-legacy면 reasons null', () => {});
  it('computePace: 앞선 말 3두 HOT·front_count 3', () => {});
  it('섀도 예측 행에는 reasons 키가 없다', () => { /* predictShadows 매핑 결과 Object.keys에 reasons 없음 — 순수 매핑 함수로 분리돼 있지 않으면 scoreRaceRows 결과를 같은 매핑으로 통과시켜 확인 */ });
  ```
- [ ] **Step 2: 실패 확인** — `npm run test:run -- src/engine/reasons src/engine/scorePredictor` → FAIL
- [ ] **Step 3: 구현** (위 Interfaces) + migration 파일 작성
- [ ] **Step 4: 전체 확인** — `npm run test:run` 전부 PASS, `npm run build` 에러 0
- [ ] **Step 5: 커밋** — `feat(reasons): 예측 저장 시 이유·주행심사 참고·페이스를 predictions.reasons에 (migration 020)`

---

### Task 5: Edge 함수 `api/comment.ts`

**Files:**
- Create: `api/_lib/comment/input.ts` — 본문 파싱 + 코멘트 입력 화이트리스트
- Create: `api/_lib/comment/prompt.ts` — 프롬프트 빌더
- Create: `api/_lib/comment/handler.ts` — 의존성 주입 핸들러
- Create: `api/comment.ts` — 실제 env·fetch를 꽂는 얇은 진입점 (`export const config = { runtime: 'edge' }`)
- Test: `api/_lib/comment/input.test.ts`, `api/_lib/comment/prompt.test.ts`, `api/_lib/comment/handler.test.ts`

(`_`로 시작하는 폴더는 Vercel이 라우트로 만들지 않는다.)

**Interfaces:**
- Consumes: `import type { PredictionReasons, ReasonGroupId } from '../../../src/engine/reasons/types.js'` (타입 전용 import만 — 번들에 src 코드가 들어가지 않게). 묶음 한글 이름은 `reasons.groups[id].text`에 이미 있으므로 라벨 맵이 필요하면 `api/_lib/comment/prompt.ts`에 23개 상수로 둔다.
- Produces (`input.ts`):
  ```ts
  export type RaceKey = { race_date: number; meet: number; rc_no: number };
  export function parseCommentBody(raw: unknown): { ok: true; key: RaceKey } | { ok: false; error: string };
  export interface RaceRow { rc_name: string | null; rc_dist: number | null; track_type: string | null; age_cond: string | null; prize_cond: string | null; [k: string]: unknown }
  export interface PredRow { hr_name: string; predicted_rank: number; p_win: number | null; p_top3: number | null; model_version: number | null; reasons: PredictionReasons | null; [k: string]: unknown }
  export interface CommentInput {
    race: RaceKey & { rc_name: string | null; rc_dist: number | null; track_type: string | null; age_cond: string | null; prize_cond: string | null; field_n: number; pace: { pace_type: string; front_count: number | null } | null };
    horses: Array<{ hr_name: string; predicted_rank: number; p_win: number | null; p_top3: number | null;
      reasons: Array<{ group: ReasonGroupId; dir: 'up' | 'down' | 'flat'; rel: number; text: string }> | null;
      gate_test: string | null }>;
  }
  export function buildCommentInput(key: RaceKey, race: RaceRow, preds: PredRow[]): CommentInput;
  ```
  - `parseCommentBody`: 세 값 모두 정수, `race_date`는 8자리, `meet ∈ {1,3,4}`.
  - `buildCommentInput`: **필드를 하나씩 골라 담는다**(스프레드 금지). 말은 `predicted_rank` 오름차순, `reasons`는 `rel` 내림차순 23개 전부. `gate_test` 문자열 예: `"11/20 주행심사 9두 중 1위 · 63.4초 · 합격(주행미합(신))"`. `pace`는 reasons가 있는 첫 행의 `reasons.race`.
- Produces (`prompt.ts`):
  ```ts
  export const PROMPT_VERSION = 'pre-v1';
  export function buildPrompt(input: CommentInput): { system: string; user: string };
  ```
  - `system`에 스펙 §5.3 지시 전부(한국어): 입력 사실만·숫자 변경 금지·주행심사는 "모델은 보지 않은 참고 정보"·1순위 약점 포함·하위권 눈여겨볼 말·판세→1·2·3순위→눈여겨볼 말 순서의 짧은 문단·경주 결과를 모른다는 전제.
  - `user`에 `JSON.stringify(input)`.
- Produces (`handler.ts`):
  ```ts
  export interface CommentDeps {
    env: { SYNC_SECRET?: string; ANTHROPIC_API_KEY?: string; SUPABASE_URL?: string; SUPABASE_SERVICE_ROLE_KEY?: string; COMMENT_MODEL?: string };
    fetch: typeof fetch;
    now: () => Date;
  }
  export async function handleComment(req: Request, deps: CommentDeps): Promise<Response>;
  ```
  순서: POST 아니면 405 → env 누락 500 → `x-sync-key` 불일치 401 → 본문 400 → Supabase REST로 `predictions`(`select=hr_name,predicted_rank,p_win,p_top3,model_version,reasons`, 경주 키 eq) + `races`(`select=rc_name,rc_dist,track_type,age_cond,prize_cond`) 읽기 → 예측 0행 또는 reasons 전원 null이면 409 `"이 경주는 이유 데이터가 없어요"` → 최신 `race_comments`(`kind=eq.pre`, `order=created_at.desc`, `limit=1`)가 60초 안이면 429 → `buildPrompt` → `POST https://api.anthropic.com/v1/messages`(헤더 `x-api-key`, `anthropic-version: 2023-06-01`, 본문 `{ model, max_tokens: 1500, system, messages: [{ role: 'user', content: user }] }`) → 실패(비 2xx·예외)면 502, **insert 안 함** → `race_comments` insert(`Prefer: return=representation`, `kind:'pre'`, `body`, `model`, `prompt_version`, `model_version`=첫 예측행 값, `input`, `usage`) → 200 `{ ok: true, comment: <행> }`.
  Supabase REST 헤더: `apikey`와 `Authorization: Bearer <service key>`, URL `${SUPABASE_URL}/rest/v1/<table>?<query>`.

- [ ] **Step 1: 실패하는 테스트 작성**
  ```ts
  // input.test.ts
  it('parseCommentBody: 정상·자릿수·meet 검사', () => {});
  it('결과 필드는 입력에 없다', () => {
    const preds = [{ hr_name: 'A', predicted_rank: 1, p_win: 0.3, p_top3: 0.7, model_version: 7, reasons: R, actual_ord: 1, ord: 1 }];
    const race = { rc_name: 'x', rc_dist: 1200, track_type: '모래', age_cond: null, prize_cond: null, track: '불량', weather: '비' };
    const s = JSON.stringify(buildCommentInput(KEY, race, preds));
    for (const k of ['actual_ord', '"ord"', 'track"', 'weather', '불량']) expect(s).not.toContain(k);
  });
  it('일부 null 허용: reasons null인 말은 reasons:null로 포함', () => {});
  it('말은 예측 순위순, 이유는 rel 내림차순', () => {});
  // prompt.test.ts
  it('주행심사는 참고 정보로 구분하라는 지시가 system에 있다', () => { expect(buildPrompt(I).system).toContain('참고'); });
  it('PROMPT_VERSION은 pre-v1', () => {});
  // handler.test.ts — deps.fetch를 URL별 가짜 응답으로
  it('암구호 불일치 401', () => {});
  it('전원 null 409', () => {});
  it('60초 안 재요청 429', () => {});
  it('Claude 실패 시 insert 안 함 (502)', () => { /* fetch 호출 목록에 race_comments POST가 없음 */ });
  it('성공 시 kind=pre·prompt_version·model·input을 insert하고 200', () => {});
  it('Claude 호출 본문에 결과 필드 없음', () => { /* messages[0].content에 actual_ord 없음 */ });
  ```
- [ ] **Step 2: 실패 확인** — `npm run test:run -- api/_lib/comment` → FAIL
- [ ] **Step 3: 구현** — `input.ts`·`prompt.ts`·`handler.ts`·`api/comment.ts`(`handleComment(req, { env: process.env, fetch, now: () => new Date() })`)
- [ ] **Step 4: 확인** — `npm run test:run -- api` PASS, `npx tsc -p api/tsconfig.json` 에러 0
- [ ] **Step 5: 커밋** — `feat(comment): 클릭형 AI 코멘트 Edge 함수 — 경주 전 정보만·암구호·연타 방지`

---

### Task 6: 화면 — 근거 칩 + AI 요약 상자 + egress 방어

**Files:**
- Modify: `client/src/lib/supabase.ts` — 타입 추가(`Prediction` 아래)
- Create: `client/src/lib/reasonChips.ts`
- Test: `client/src/lib/reasonChips.test.ts`
- Modify: `client/src/lib/queries.ts` — `useRaceComment`, `useCreateRaceComment` 추가, `useWeeklyPicks`(≈248행) select 명시
- Create: `client/src/components/ReasonChips.tsx`
- Create: `client/src/components/AiSummaryBox.tsx`
- Modify: `client/src/pages/RaceDetail.tsx` — 자리표시 상자(≈87~96행) 교체, `HorseCard`(≈184행~) 헤더 아래 칩

**Interfaces:**
- Produces (`supabase.ts`): `GroupReason`, `GateTestRef`, `RacePace`, `PredictionReasons` (Task 1과 같은 모양, `ReasonGroupId`는 `string`으로), `Prediction.reasons?: PredictionReasons | null`,
  `RaceComment { id: number; race_date: number; meet: number; rc_no: number; kind: 'pre' | 'post'; body: string; model: string; prompt_version: string; created_at: string }`.
- Produces (`reasonChips.ts`):
  ```ts
  export interface ReasonChip { kind: 'up' | 'down' | 'ref'; text: string }
  export function selectChips(reasons: PredictionReasons | null | undefined): ReasonChip[];
  export function gateTestText(g: GateTestRef): string; // "11/20 주행심사 9두 중 1위 · 63.4초 · 합격"
  ```
  `dir='up'` 중 `rel` 큰 순 최대 3 → `dir='down'` 중 `rel` 작은 순 최대 2 → `ref.gate_test` 있으면 `'ref'` 1개(`참고(모델 밖): ` 접두). `flat` 제외. null이면 `[]`.
- Produces (`queries.ts`):
  - `useRaceComment(rcDate: number, meet: number, rcNo: number)` → `RaceComment | null` (queryKey `['race-comment', rcDate, meet, rcNo]`, `race_comments`에서 `kind='pre'`, `created_at` desc, limit 1).
  - `useCreateRaceComment()` → mutation `(key: { race_date: number; meet: number; rc_no: number }) => RaceComment`; `fetch('/api/comment', { method:'POST', headers: { 'content-type':'application/json', 'x-sync-key': localStorage.getItem('kra_sync_key') ?? '' }, body })`; 성공 시 `['race-comment', …]` invalidate. 에러 문구: 401 "암구호가 맞지 않아요(설정탭 확인)", 409 서버 메시지, 429 "방금 만들었어요. 잠시 후 다시 시도해 주세요", 그 외 "코멘트 생성 실패 (상태코드)".
  - `useWeeklyPicks`: `.select('race_date, meet, rc_no, hr_name, total_score, predicted_rank, item_scores, actual_ord, p_win, p_top3')` (reasons 제외). `usePredictionsByRace`는 그대로 `*`.
- 컴포넌트:
  - `ReasonChips({ reasons })` — `selectChips` 결과를 줄 단위로. 색: up=`var(--color-success)`, down=`var(--color-accent-pink)`, ref=`var(--color-accent-cyan)`. 비면 아무것도 렌더하지 않음.
  - `AiSummaryBox({ rcDate, meet, rcNo, hasReasons })` — 상태: 로딩 / 코멘트 있음(본문 `whitespace-pre-wrap` + "경주 전 기준 · {created_at 로컬 시각} 생성" + 암구호 있으면 [다시 만들기]) / 코멘트 없음 & `!hasReasons` → "이 경주는 이유 데이터가 없어요" / 코멘트 없음 & 암구호 없음 → "설정탭에서 암구호를 입력하면 만들 수 있어요" / 코멘트 없음 & 암구호 있음 → [AI 코멘트 만들기]. 요청 중 버튼 비활성 "만드는 중…". 에러 문구 표시. 기존 상자의 `Bot` 아이콘·핑크 제목 스타일 유지.
  - `RaceDetail`: `hasReasons = predictions.some(p => p.reasons)`; `HorseCard`에 `<ReasonChips reasons={prediction?.reasons} />`.

- [ ] **Step 1: 실패하는 테스트 작성** — `reasonChips.test.ts`
  ```ts
  it('▲ 최대 3개(rel 큰 순) → ▼ 최대 2개(rel 작은 순) → 참고 1개', () => {
    // 픽스처 R: 각 묶음 text = `t${rel}`. up rel 0.5,0.4,0.3,0.2 / down -0.1,-0.3,-0.2 / gate_test 있음
    expect(selectChips(R).map((c) => c.kind)).toEqual(['up', 'up', 'up', 'down', 'down', 'ref']);
    expect(selectChips(R).map((c) => c.text).slice(0, 5)).toEqual(['t0.5', 't0.4', 't0.3', 't-0.3', 't-0.2']);
  });
  it('flat은 칩에서 빠진다', () => {});
  it('reasons null이면 빈 배열', () => { expect(selectChips(null)).toEqual([]); });
  it('참고 칩은 "참고(모델 밖)"으로 시작', () => {});
  ```
- [ ] **Step 2: 실패 확인** — `npm run test:run -- client/src/lib/reasonChips.test.ts` → FAIL
- [ ] **Step 3: 구현** — 타입·`reasonChips.ts`·queries·컴포넌트·RaceDetail 연결
- [ ] **Step 4: 확인** — `npm run test:run` 전부 PASS, `cd client && npm run build` 성공
- [ ] **Step 5: 커밋** — `feat(ui): AI 예측 화면 근거 칩·AI 요약 상자 + 주간 조회에서 reasons 제외`

---

### Task 7: 문서 + 배포 안내

**Files:**
- Modify: `docs/api_spec.md` — `predictions.reasons` 스키마, `race_comments` 테이블, `POST /api/comment`(헤더·본문·응답 코드 200/400/401/405/409/429/500/502), 새 React Query 훅 2개, Claude 호출(모델 env·prompt_version)
- Modify: `docs/data_flow.md` — 채점 단계에 이유 계산·주행심사 참고 조회 추가
- Modify: `docs/DEPLOYMENT.md` — Vercel env `ANTHROPIC_API_KEY`·`SUPABASE_URL`·`SUPABASE_SERVICE_ROLE_KEY`·(선택)`COMMENT_MODEL`, **배포 순서: migration 020 → main 머지**
- Modify: `docs/status/06-ui.md` — AI 예측 화면 칩·요약 상자
- Modify: `docs/history/service-evolution.md` — 마일스톤 한 줄
- Modify: `TODO.md` — 새 항목: ③ 결과 후 코멘트 설계(이유 검증 + 복기), 칩 최소 기준 실측(몇 주 후), 이유별 적중 통계

- [ ] **Step 1: 문서 갱신** (위 목록)
- [ ] **Step 2: 확인** — `npm run test:run` PASS, `npm run build` 에러 0, `cd client && npm run build` 성공
- [ ] **Step 3: 커밋** — `docs: 예측 이유·AI 코멘트 — api_spec·data_flow·배포 순서·TODO(③ 후속)`

---

## 실행 후 사용자 확인 절차 (계획 밖, 안내용)

1. Supabase SQL Editor에서 `020_prediction_reasons.sql` 실행.
2. Vercel 환경변수 설정 후 재배포.
3. main 머지 → 다음 수요일 출마표 sync 후 SQL로 `select reasons is not null, count(*) from predictions where race_date >= <다음 금요일> group by 1` 확인.
4. AI 예측 화면에서 칩 확인 → 한 경주 [AI 코멘트 만들기].
