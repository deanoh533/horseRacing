/**
 * 이유 묶음별 대표값·문구 포맷터. 문구는 사람과 AI 코멘트가 함께 읽으므로 자연스러운 한국어로 쓴다.
 * - feats에 이름이 없음은 0이 아니라 결측이다. `__missing`=1이거나 유한수가 아니어도 결측.
 * - 문구에는 순위(N두 중 K위)를 넣지 않는다 — Task 3이 붙인다.
 * - 강약 판정은 여기서 하지 않는다(대표값은 보여주기용).
 */
import type { ScoreEngineInput } from '../index.js';
import type { ReasonGroupId } from './types.js';

export interface FormattedGroup {
  value: number | number[] | string | null;
  text: string;
  missing: boolean;
  /** 출전마 순위용 값. null이면 순위 안 매김 */
  sortKey: number | null;
}

/** 'high' = 클수록 좋음, 'low' = 작을수록 좋음, null = 순위를 매기지 않음 */
export const GROUP_BETTER: Record<ReasonGroupId, 'high' | 'low' | null> = {
  speed: 'high', rating: 'high', class_move: null, career: 'high',
  recent_form: 'low', time_improve: 'high', closing: 'high', style_pace: null,
  shape: 'low', distance: 'low', track: 'high', burden: null,
  jockey: 'high', chemistry: 'high', trainer: 'high', interval: null,
  gate: null, age_sex: null, season: 'high', popularity: 'high',
  training: 'high', medical: null, body_weight: null,
};

type Feats = ReadonlyMap<string, number>;

/** 유한한 값이고 `__missing`이 아니면 값, 아니면 null */
function get(f: Feats, name: string): number | null {
  const v = f.get(name);
  if (v === undefined || !Number.isFinite(v)) return null;
  if (f.get(`${name}__missing`) === 1) return null;
  return v;
}

/** 표본수류: 없으면 0 */
function count(f: Feats, name: string): number {
  return get(f, name) ?? 0;
}

const pct = (x: number): number => Math.round(x * 100);
const signed = (x: number, digits = 0): string => {
  const s = x.toFixed(digits);
  return x > 0 ? `+${s}` : s;
};

function miss(text: string): FormattedGroup {
  return { value: null, text, missing: true, sortKey: null };
}

function ok(value: FormattedGroup['value'], text: string, sortKey: number | null): FormattedGroup {
  return { value, text, missing: false, sortKey };
}

/** 마필 성별 코드: '암'=암말, '거'=거세마, 그 외('수')=수말 (buildFeatures sex_mare/sex_gelding 기준) */
function sexLabel(sex: string | undefined): string | null {
  if (!sex) return null;
  if (sex === '암') return '암말';
  if (sex === '거') return '거세마';
  return '수말';
}

const PACE_LABEL = { HOT: '빠른', NORMAL: '보통', SLOW: '느린' } as const;

function styleLabel(ratio: number, stddev: number | null): string {
  if (stddev !== null && stddev >= 0.35) return '자유';
  if (ratio <= 0.15) return '도주';
  if (ratio <= 0.35) return '선행';
  if (ratio <= 0.65) return '선입';
  return '추입';
}

export function formatGroup(id: ReasonGroupId, feats: Feats, input: ScoreEngineInput): FormattedGroup {
  switch (id) {
    case 'speed': {
      const v = get(feats, 'speed_ability_raw');
      if (v === null) return miss('속도능력지수 기록 없음(첫 출전 등)');
      // 지수 = 기준 우승기록 ÷ 내 기록(최근 5전 평균). 0.97~1.0대라 소수로는 구분이 안 돼 % 차이로 보여준다
      const pct = Math.round((v - 1) * 1000) / 10;
      const desc = pct === 0 ? '과 비슷' : `보다 ${Math.abs(pct).toFixed(1)}% ${pct > 0 ? '빠름' : '느림'}`;
      return ok(v, `최근 5전 우승마 평균${desc}`, v);
    }
    case 'rating': {
      const v = get(feats, 'rating_abs');
      if (v === null || v === 0) return miss('레이팅 기록 없음');
      const d = get(feats, 'rating_minus_field_mean');
      const tail = d === null ? '' : ` (출전마 평균 ${signed(d)})`;
      return ok(v, `레이팅 ${Math.round(v)}${tail}`, v);
    }
    case 'class_move': {
      const v = get(feats, 'class_move');
      if (v === null) return miss('등급 이동 기록 없음(첫 출전 등)');
      const t = v < 0 ? '강급' : v > 0 ? '승급' : '같은 등급';
      return ok(v, t, null);
    }
    case 'career': {
      const v = get(feats, 'career_place_rate');
      const n = count(feats, 'career_n');
      if (v === null || n === 0) return miss('통산 성적 기록 없음(첫 출전)');
      return ok(v, `통산 ${n}전 복승률 ${pct(v)}%`, v);
    }
    case 'recent_form': {
      const v = get(feats, 'recent_ord_mean');
      if (v === null || count(feats, 'hist_n') === 0) return miss('최근 성적 기록 없음(첫 출전)');
      // ord5는 오래된→최근 순(buildEngineInput의 histAsc)
      const ords = input.ord5 ?? [];
      const t = ords.length > 0 ? `최근 ${ords.length}전 ${ords.join('·')}착` : `최근 평균 ${v.toFixed(1)}착`;
      return ok(ords.length > 0 ? [...ords] : null, t, v);
    }
    case 'time_improve': {
      const v = get(feats, 'sectional_total_improve');
      if (v === null) return miss('같은 거리 기록 비교 없음');
      const a = Math.abs(v).toFixed(1);
      const t = v > 0 ? `같은 거리 기록 ${a}초 단축` : v < 0 ? `같은 거리 기록 ${a}초 지연` : '같은 거리 기록 변화 없음';
      return ok(v, t, v);
    }
    case 'closing': {
      const v = get(feats, 'late_200m_speed_mean');
      if (v === null) return miss('막판 200m 기록 없음');
      return ok(v, `막판 200m 평균 ${v.toFixed(1)}m/s`, v);
    }
    case 'style_pace': {
      const r = get(feats, 'style_avg_ratio');
      if (r === null) return miss('주행 성향 기록 없음');
      const label = styleLabel(r, get(feats, 'style_stddev'));
      const base = label === '자유' ? '자유형' : `${label}형`;
      const pace = input.paceType ? ` · 오늘 ${PACE_LABEL[input.paceType]} 페이스 예상` : '';
      return ok(label, `${base}${pace}`, null);
    }
    case 'shape': {
      const g = get(feats, 'shape_pred_gap');
      if (g === null) return miss('예상 전개 계산 불가');
      const p = get(feats, 'shape_p_achieve');
      const head = g === 0 ? '예상 선두' : `예상 선두와 초반 ${g.toFixed(1)}초 차`;
      const tail = p === null || g === 0 ? '' : ` · 역전 가능성 ${pct(p)}%`;
      return ok(g, head + tail, g);
    }
    case 'distance': {
      const v = get(feats, 'dist_finish_ratio');
      if (v === null) return miss('이 거리 경험 없음');
      const n = count(feats, 'same_dist_n');
      const nTxt = n > 0 ? `${n}전 ` : '';
      return ok(v, `이 거리 ${nTxt}평균 상위 ${Math.max(1, pct(v))}%`, v);
    }
    case 'track': {
      const v = get(feats, 'track_improvement');
      if (v === null) return miss('이 주로 경험 없음');
      const a = Math.abs(v).toFixed(1);
      const t = v > 0 ? `이 주로에서 평균보다 ${a}착 좋음` : v < 0 ? `이 주로에서 평균보다 ${a}착 나쁨` : '이 주로에서 평균 수준';
      return ok(v, t, v);
    }
    case 'burden': {
      const v = get(feats, 'burden_over_avg');
      if (v === null) return miss('부담중량 이력 없음');
      const t = Math.abs(v) < 0.05 ? '과거 경주와 비슷한 부담' : `과거 경주 평균보다 부담 ${signed(v, 1)}kg`;
      return ok(v, t, null);
    }
    case 'jockey': {
      const v = get(feats, 'jockey_recent_win');
      const n = count(feats, 'jockey_recent_n');
      if (v === null || n === 0) return miss('기수 최근 성적 없음');
      return ok(v, `기수 최근 90일 승률 ${pct(v)}% (${n}전)`, v);
    }
    case 'chemistry': {
      const v = get(feats, 'chemistry_improvement');
      const n = count(feats, 'combo_n');
      if (v === null || n === 0) return miss('이 기수와 첫 호흡');
      const a = Math.abs(v).toFixed(1);
      const t = v > 0 ? `이 기수와 ${n}전, 평균보다 ${a}착 좋음` : v < 0 ? `이 기수와 ${n}전, 평균보다 ${a}착 나쁨` : `이 기수와 ${n}전, 평균 수준`;
      return ok(v, t, v);
    }
    case 'trainer': {
      const v = get(feats, 'trainer_top3');
      if (v === null) return miss('조교사 최근 성적 없음');
      return ok(v, `조교사 60일 top3율 ${pct(v)}%`, v);
    }
    case 'interval': {
      const v = get(feats, 'interval_days') ?? (Number.isFinite(input.intervalDays ?? NaN) ? (input.intervalDays as number) : null);
      if (v === null) return miss('첫 출전');
      return ok(v, `${v}일 만의 출전`, null);
    }
    case 'gate': {
      const n = input.stOrd;
      const total = input.totalHorses;
      if (n === undefined || !Number.isFinite(n)) return miss('출발번호 정보 없음');
      let t = `${n}번 출발`;
      if (total !== undefined && Number.isFinite(total) && total > 0) {
        const pos = total > 1 && n === total ? ' 가장 바깥' : n === 1 ? ' 가장 안쪽' : '';
        t += ` (${total}두 중${pos})`;
      }
      return ok(n, t, null);
    }
    case 'age_sex': {
      const age = input.age;
      const sex = sexLabel(input.sex);
      const hasAge = age !== undefined && Number.isFinite(age);
      if (!hasAge && sex === null) return miss('나이·성별 정보 없음');
      const t = [hasAge ? `${age}세` : null, sex].filter(Boolean).join(' ');
      return ok(hasAge ? (age as number) : null, t, null);
    }
    case 'season': {
      const v = get(feats, 'season_top3');
      const n = count(feats, 'season_n');
      if (v === null || n === 0) return miss('같은 계절 출전 기록 없음');
      return ok(v, `같은 계절 ${n}전 top3 ${pct(v)}%`, v);
    }
    case 'popularity': {
      const v = get(feats, 'recent_pop_top2');
      if (v === null) return miss('과거 인기 기록 없음');
      return ok(v, `최근 5전 중 인기 1~2위 ${pct(v)}%`, v);
    }
    case 'training': {
      const w = get(feats, 'train_count_per_week');
      if (w === null || get(feats, 'train_has_data') === 0) return miss('조교 기록 없음');
      const d = get(feats, 'train_days_since_last');
      const tail = d === null ? '' : ` · 마지막 조교 ${d}일 전`;
      return ok(w, `조교 주 ${w.toFixed(1)}회${tail}`, w);
    }
    case 'medical': {
      const bled = get(feats, 'med_bled_asof');
      const fat = get(feats, 'med_fatigue_asof');
      if (bled === null && fat === null) return miss('처치 기록 없음');
      const parts: string[] = [];
      const tags: string[] = [];
      if (fat === 1) {
        const d = get(feats, 'med_fatigue_days_since');
        parts.push(d === null ? '피로회복 처치 이력' : `${d}일 전 피로회복 처치`);
        tags.push('fatigue');
      }
      if (bled === 1) {
        const d = get(feats, 'med_bled_days_since');
        parts.push(d === null ? '출혈 이력' : `출혈 이력(${d}일 전)`);
        tags.push('bled');
      }
      if (parts.length === 0) return ok('none', '처치 기록 없음', null);
      return ok(tags.join('+'), parts.join(' / '), null);
    }
    case 'body_weight': {
      const v = get(feats, 'weight_diff_last');
      if (v === null || count(feats, 'weight_diff_n') === 0) return miss('직전 체중 변화 기록 없음');
      const t = v === 0 ? '직전 체중 변화 없음' : `직전 체중 변화 ${signed(v)}kg`;
      return ok(v, t, null);
    }
  }
}
