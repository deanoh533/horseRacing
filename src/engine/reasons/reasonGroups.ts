/**
 * v7 피처 → 이유 묶음 23개 매핑 (단일 출처). 스펙 §4.1.
 * featureItemMap.ts(레거시 21항목)와 별개 — 건드리지 않는다.
 * 매핑에 없는 피처는 null → reasonGroups.test.ts 완전성 테스트가 실패해 모델 교체를 알린다.
 */
import type { ReasonGroupId } from './types.js';

export const REASON_GROUPS: ReadonlyArray<{ id: ReasonGroupId; label: string }> = [
  { id: 'speed', label: '속도능력지수' },
  { id: 'rating', label: '레이팅' },
  { id: 'class_move', label: '등급 이동' },
  { id: 'career', label: '통산 성적' },
  { id: 'recent_form', label: '최근 착순' },
  { id: 'time_improve', label: '기록 단축' },
  { id: 'closing', label: '종반 능력' },
  { id: 'style_pace', label: '주행 성향×페이스' },
  { id: 'shape', label: '예상 전개' },
  { id: 'distance', label: '거리 적성' },
  { id: 'track', label: '주로 적응' },
  { id: 'burden', label: '부담중량' },
  { id: 'jockey', label: '기수' },
  { id: 'chemistry', label: '기수-말 궁합' },
  { id: 'trainer', label: '조교사' },
  { id: 'interval', label: '휴양 간격' },
  { id: 'gate', label: '출발번호' },
  { id: 'age_sex', label: '나이·성별' },
  { id: 'season', label: '계절 성적' },
  { id: 'popularity', label: '과거 인기' },
  { id: 'training', label: '조교' },
  { id: 'medical', label: '의료' },
  { id: 'body_weight', label: '마체중' },
];

/** 이유에서 제외하는 피처 본체명 (경주 공통 5 + 혈통 1). `__missing`은 본체와 동일 취급. */
export const EXCLUDED_REASON_FEATURES: ReadonlySet<string> = new Set([
  'rc_dist',
  'field_rating_mean',
  'field_rating_max',
  'pace_hot',
  'pace_slow',
  'pedigree_dsa_mean',
]);

const GROUP_FEATURES: Record<ReasonGroupId, readonly string[]> = {
  speed: ['speed_ability_raw'],
  rating: ['rating_abs', 'rating_rel', 'rating_minus_field_mean'],
  class_move: ['class_move'],
  career: [
    'career_finish_ratio', 'career_place_rate', 'career_n',
    'earnings_asof_log', 'late_finish_ratio_mean',
  ],
  recent_form: [
    'recent_ord_mean', 'recent_ord_slope', 'recent_ord_std', 'recent_ord_last', 'hist_n',
  ],
  time_improve: ['sectional_total_improve', 'sectional_last_improve'],
  closing: [
    'late_200m_speed_mean', 'late_pos_g1f_mean', 'late_pos_g1f_ratio_mean',
    'late_gain_mean', 'early_to_finish_gain_mean',
  ],
  style_pace: [
    'style_avg_ratio', 'style_stddev', 'early_pos_s1f_mean', 'early_pos_s1f_ratio_mean',
  ],
  shape: ['shape_pred_gap', 'shape_p_achieve'],
  distance: ['dist_finish_ratio', 'same_dist_n'],
  track: ['track_improvement'],
  burden: ['burden_over_avg', 'burden_ord_mean'],
  jockey: ['jockey_career_qu', 'jockey_career_win', 'jockey_recent_win', 'jockey_recent_n'],
  chemistry: ['chemistry_improvement', 'combo_n'],
  trainer: ['trainer_top3', 'trainer60_n', 'trainer_recent_top2', 'trainer_recent_n'],
  interval: ['interval_days'],
  gate: ['gate_relative'],
  age_sex: ['age', 'sex_mare', 'sex_gelding', 'x_young_short', 'x_old_long'],
  season: ['season_top3', 'season_n'],
  popularity: ['recent_pop_top2'],
  training: [],
  medical: ['med_bled_asof', 'med_bled_days_since', 'med_fatigue_asof', 'med_fatigue_days_since'],
  body_weight: [
    'weight_diff_last', 'weight_diff_slope', 'weight_diff_n',
    'body_weight', 'body_weight_minus_field_mean',
  ],
};

const EXACT_MAP: ReadonlyMap<string, ReasonGroupId> = new Map(
  (Object.entries(GROUP_FEATURES) as [ReasonGroupId, readonly string[]][]).flatMap(
    ([id, feats]) => feats.map((f) => [f, id] as const),
  ),
);

const MISSING_SUFFIX = '__missing';
const STYLE_PACE_CROSS = /^x_(front|pace|stalker|closer)_/;

/** 피처 → 묶음 id | 'excluded' | null(미매핑). 정확한 이름 우선, 그다음 접두사 규칙. */
export function featureToReasonGroup(feature: string): ReasonGroupId | 'excluded' | null {
  const base = feature.endsWith(MISSING_SUFFIX)
    ? feature.slice(0, -MISSING_SUFFIX.length)
    : feature;
  if (EXCLUDED_REASON_FEATURES.has(base)) return 'excluded';
  const exact = EXACT_MAP.get(base);
  if (exact) return exact;
  if (base.startsWith('train_')) return 'training';
  if (base.startsWith('med_')) return 'medical';
  if (base.startsWith('interval_b_')) return 'interval';
  if (STYLE_PACE_CROSS.test(base)) return 'style_pace';
  return null;
}
