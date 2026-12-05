import { describe, it, expect } from 'vitest';
import { formatGroup, GROUP_BETTER } from './reasonFormat.js';
import { REASON_GROUPS } from './reasonGroups.js';
import type { ScoreEngineInput } from '../index.js';

const feats = (o: Record<string, number>) => new Map(Object.entries(o));
const E = {} as ScoreEngineInput;

describe('formatGroup', () => {
  it('speed: 우승마 평균 대비 % 문구, 값·sortKey는 원값', () => {
    const r = formatGroup('speed', feats({ speed_ability_raw: 0.9942 }), E);
    expect(r).toMatchObject({ missing: false, sortKey: 0.9942, value: 0.9942 });
    expect(r.text).toBe('최근 5전 우승마 평균보다 0.6% 느림');
  });
  it('speed: 1보다 크면 빠름, 거의 같으면 비슷', () => {
    expect(formatGroup('speed', feats({ speed_ability_raw: 1.012 }), E).text).toBe('최근 5전 우승마 평균보다 1.2% 빠름');
    expect(formatGroup('speed', feats({ speed_ability_raw: 1.0003 }), E).text).toBe('최근 5전 우승마 평균과 비슷');
  });
  it('speed: __missing=1이면 결측', () => {
    const r = formatGroup('speed', feats({ speed_ability_raw: 0, speed_ability_raw__missing: 1 }), E);
    expect(r).toMatchObject({ missing: true, sortKey: null, value: null });
  });
  it('recent_form: ord5(오래된→최근)를 그대로 보여주고 평균 착순을 sortKey로', () => {
    // buildEngineInput의 ord5는 histAsc(오래된→최근) 순서다
    const r = formatGroup('recent_form', feats({ recent_ord_mean: 2.6, hist_n: 5 }), { ord5: [5, 4, 2, 1, 1] } as ScoreEngineInput);
    expect(r.value).toEqual([5, 4, 2, 1, 1]);
    expect(r.text).toContain('5·4·2·1·1착');
    expect(r.sortKey).toBe(2.6);
    expect(GROUP_BETTER.recent_form).toBe('low');
  });
  it('피처가 없으면 0이 아니라 결측', () => {
    expect(formatGroup('closing', feats({}), E).missing).toBe(true);
  });
  it('비유한 값은 결측', () => {
    const r = formatGroup('speed', feats({ speed_ability_raw: Number.NaN }), E);
    expect(r.missing).toBe(true);
    expect(JSON.stringify(r)).not.toContain('NaN');
  });
  it('gate·age_sex·style_pace는 순위 없음', () => {
    expect(GROUP_BETTER.gate).toBeNull();
    expect(GROUP_BETTER.age_sex).toBeNull();
    expect(GROUP_BETTER.style_pace).toBeNull();
    const g = formatGroup('gate', feats({ gate_relative: 0 }), { stOrd: 12, totalHorses: 12 } as ScoreEngineInput);
    expect(g.text).toContain('12번');
    expect(g.sortKey).toBeNull();
  });
  it('interval 결측은 "첫 출전"', () => {
    expect(formatGroup('interval', feats({}), { intervalDays: null } as ScoreEngineInput).text).toContain('첫 출전');
  });
  it('rating: 0이면 결측, 평균 대비 표기', () => {
    expect(formatGroup('rating', feats({ rating_abs: 0 }), E).missing).toBe(true);
    const r = formatGroup('rating', feats({ rating_abs: 72, rating_minus_field_mean: 8 }), E);
    expect(r.text).toContain('72');
    expect(r.text).toContain('+8');
  });
  it('class_move 부호', () => {
    expect(formatGroup('class_move', feats({ class_move: -1 }), E).text).toContain('강급');
    expect(formatGroup('class_move', feats({ class_move: 1 }), E).text).toContain('승급');
    expect(formatGroup('class_move', feats({ class_move: 0 }), E).text).toContain('같은 등급');
  });
  it('style_pace: 라벨과 페이스', () => {
    const r = formatGroup('style_pace', feats({ style_avg_ratio: 0.2, style_stddev: 0.1 }), { paceType: 'SLOW' } as ScoreEngineInput);
    expect(r.value).toBe('선행');
    expect(r.text).toContain('선행형');
    expect(r.text).toContain('느린');
    const f = formatGroup('style_pace', feats({ style_avg_ratio: 0.2, style_stddev: 0.4 }), E);
    expect(f.value).toBe('자유');
  });
  it('age_sex: 성별 코드를 한글로', () => {
    expect(formatGroup('age_sex', feats({}), { age: 6, sex: '암' } as ScoreEngineInput).text).toBe('6세 암말');
    expect(formatGroup('age_sex', feats({}), { age: 5, sex: '거' } as ScoreEngineInput).text).toBe('5세 거세마');
    expect(formatGroup('age_sex', feats({}), { age: 4, sex: '수' } as ScoreEngineInput).text).toBe('4세 수말');
  });
  it('interval: 일수', () => {
    expect(formatGroup('interval', feats({ interval_days: 98 }), E).text).toContain('98일');
  });
  it('medical: 처치 없음/피로/출혈', () => {
    expect(formatGroup('medical', feats({}), E).missing).toBe(true);
    expect(formatGroup('medical', feats({ med_bled_asof: 0, med_fatigue_asof: 0 }), E).text).toContain('처치 기록 없음');
    expect(formatGroup('medical', feats({ med_bled_asof: 0, med_fatigue_asof: 1, med_fatigue_days_since: 45 }), E).text).toContain('45일 전 피로회복');
    expect(formatGroup('medical', feats({ med_bled_asof: 1, med_bled_days_since: 120, med_fatigue_asof: 0 }), E).text).toContain('출혈');
  });
  it('training: 조교 없음은 결측', () => {
    expect(formatGroup('training', feats({ train_has_data: 0, train_count_per_week: 0 }), E).missing).toBe(true);
    const r = formatGroup('training', feats({ train_has_data: 1, train_count_per_week: 3, train_days_since_last: 2 }), E);
    expect(r.text).toContain('주 3.0회');
    expect(r.text).toContain('2일 전');
  });
  it('career·chemistry·season 표본 0은 결측', () => {
    expect(formatGroup('career', feats({ career_place_rate: 0, career_n: 0 }), E).missing).toBe(true);
    expect(formatGroup('chemistry', feats({ chemistry_improvement: 0, combo_n: 0 }), E).missing).toBe(true);
    expect(formatGroup('season', feats({ season_top3: 0, season_n: 0 }), E).missing).toBe(true);
    expect(formatGroup('career', feats({ career_place_rate: 0.33, career_n: 18 }), E).text).toContain('18전');
  });
  it('23개 묶음 모두 빈 입력에서 예외 없이 문자열을 낸다', () => {
    expect(REASON_GROUPS).toHaveLength(23);
    for (const g of REASON_GROUPS) {
      const r = formatGroup(g.id, feats({}), E);
      expect(typeof r.text).toBe('string');
      expect(r.text.length).toBeGreaterThan(0);
      expect(Object.keys(GROUP_BETTER)).toContain(g.id);
    }
  });
});
