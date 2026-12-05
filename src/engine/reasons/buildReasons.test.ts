import { describe, it, expect } from 'vitest';
import { buildRaceReasons, type ReasonHorseInput } from './buildReasons.js';
import { featureContributions, type LinearModel } from '../logisticScorer.js';
import { featureToReasonGroup } from './reasonGroups.js';
import { REASON_GROUPS } from './reasonGroups.js';
import type { ScoreEngineInput } from '../index.js';

const model: LinearModel = {
  features: ['speed_ability_raw', 'rating_abs', 'rc_dist'],
  means: [80, 50, 1400],
  stds: [10, 10, 200],
  coef: { speed_ability_raw: 0.5, rating_abs: 0.2, rc_dist: 0.1 },
  intercept: 0.3,
} as LinearModel;

const E = {} as ScoreEngineInput;
const horse = (speed: number | null, rating = 50): ReasonHorseInput => ({
  features: [
    ...(speed === null ? [] : [{ name: 'speed_ability_raw', value: speed }]),
    { name: 'rating_abs', value: rating },
    { name: 'rc_dist', value: 1400 },
  ],
  input: E,
  gateTest: null,
});
const race = { pace_type: 'NORMAL' as const, front_count: 3 };

describe('buildRaceReasons', () => {
  it('패리티: 묶음 contrib 합 + 제외 피처 기여 + intercept = 총 logit', () => {
    const h = horse(90, 60);
    const [r] = buildRaceReasons(model, [h, horse(70), horse(80)], race);
    const { total, byFeature } = featureContributions(model, h.features);
    const groupSum = Object.values(r!.groups).reduce((a, g) => a + g.contrib, 0);
    let excluded = 0;
    for (const [n, c] of byFeature) if (featureToReasonGroup(n) === 'excluded') excluded += c;
    expect(groupSum + excluded + model.intercept).toBeCloseTo(total, 9);
  });
  it('기록 있는 말은 기록 있는 말끼리 비교: 기록 없는 말이 섞여도 하위 순위는 down', () => {
    // 속도 90·85·80 + 기록 없는 말 2두. 기록 없는 말은 모델이 크게 깎아 전체 평균이 내려간다
    const rs = buildRaceReasons(model, [horse(90), horse(85), horse(80), horse(null), horse(null)], race);
    expect(rs.map((r) => r.groups.speed.dir)).toEqual(['up', 'flat', 'down', 'down', 'down']);
    // 기록 있는 3두의 rel 합은 0
    expect(rs.slice(0, 3).reduce((a, r) => a + r.groups.speed.rel, 0)).toBeCloseTo(0, 9);
  });
  it('rel의 출전마 합은 0 (묶음마다)', () => {
    const rs = buildRaceReasons(model, [horse(90, 60), horse(70, 40), horse(80, 55)], race);
    for (const { id } of REASON_GROUPS) {
      expect(rs.reduce((a, r) => a + r.groups[id].rel, 0)).toBeCloseTo(0, 9);
    }
  });
  it('field_rank: better=high면 큰 값이 1위, 동률은 같은 순위', () => {
    const rs = buildRaceReasons(model, [horse(90), horse(90), horse(70)], race);
    expect(rs.map((r) => r.groups.speed.field_rank)).toEqual([1, 1, 3]);
    expect(rs[0]!.groups.speed.field_n).toBe(3);
  });
  it('결측 말은 순위·두수에서 빠진다', () => {
    const rs = buildRaceReasons(model, [horse(90), horse(70), horse(null)], race);
    expect(rs[0]!.groups.speed.field_n).toBe(2);
    expect(rs[2]!.groups.speed.field_rank).toBeNull();
    expect(rs[2]!.groups.speed.field_n).toBeNull();
    expect(rs[2]!.groups.speed.missing).toBe(true);
  });
  it('text에 순위가 붙는다', () => {
    const rs = buildRaceReasons(model, [horse(90), horse(70), horse(80)], race);
    expect(rs[0]!.groups.speed.text).toMatch(/\(3두 중 1위\)/);
  });
  it('전원 결측 경주', () => {
    const rs = buildRaceReasons(model, [horse(null), horse(null), horse(null)], race);
    for (const r of rs) {
      expect(Object.keys(r.groups)).toHaveLength(23);
      expect(r.groups.speed.field_rank).toBeNull();
      expect(r.groups.speed.missing).toBe(true);
    }
  });
  it('rel 전부 0이면 flat', () => {
    const rs = buildRaceReasons(model, [horse(80), horse(80), horse(80)], race);
    for (const r of rs) for (const { id } of REASON_GROUPS) expect(r.groups[id].dir).toBe('flat');
  });
  it('gate_test·race는 그대로 실린다', () => {
    const gt = { test_date: 20260101, meet: 1, rank: 1, field_n: 8, time_sec: 60, reason: null, verdict: 'x' };
    const h = { ...horse(80), gateTest: gt };
    const [r] = buildRaceReasons(model, [h], { pace_type: 'HOT', front_count: 4 });
    expect(r!.ref.gate_test).toEqual(gt);
    expect(r!.race.pace_type).toBe('HOT');
    expect(r!.v).toBe(1);
  });
});
