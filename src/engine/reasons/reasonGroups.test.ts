import { describe, it, expect } from 'vitest';
import { REASON_GROUPS, featureToReasonGroup } from './reasonGroups.js';
import { V7_FEATURES } from './v7Features.fixture.js';

describe('reasonGroups', () => {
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
});
