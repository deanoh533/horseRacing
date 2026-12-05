import { describe, it, expect, vi } from 'vitest';
import * as buildReasonsMod from './reasons/buildReasons.js';
import { attachCalibratedProbs, scoreRaceRows, computePace, LINEAR_MODEL_TYPES, pickJockeyCareer, type RaceInputRow } from './scorePredictor.js';
import { toShadowRows } from './shadowPredictor.js';
import { REASON_GROUPS } from './reasons/reasonGroups.js';
import type { CalibratedArtifact } from './eval/calibratedProbs.js';
import type { ActiveModelVersion } from './modelVersion.js';

function model(coefX: number): CalibratedArtifact {
  return { type: 'logistic', features: ['x'], means: [0], stds: [1], coef: { x: coefX }, intercept: 0 };
}

describe('attachCalibratedProbs', () => {
  it('calibration 없으면 p_win/p_top3 null', () => {
    const r = attachCalibratedProbs(model(1), [[0], [1]]);
    expect(r).toEqual([{ p_win: null, p_top3: null }, { p_win: null, p_top3: null }]);
  });

  it('calibration 있으면 (0,1) 범위 확률', () => {
    const base = model(1);
    const artifact: CalibratedArtifact = {
      ...base,
      calibration: {
        p1Model: model(2), platt1: { a: 1, b: 0 }, platt3: { a: 1, b: 0 },
        renormWin: false, fitMeta: { rows: 0, from: 0, to: 0, fitAt: '', baseModelId: 0 },
      },
    };
    const r = attachCalibratedProbs(artifact, [[0], [1], [2]]);
    expect(r).toHaveLength(3);
    for (const row of r) {
      expect(row.p_win!).toBeGreaterThan(0); expect(row.p_win!).toBeLessThan(1);
      expect(row.p_top3!).toBeGreaterThan(0); expect(row.p_top3!).toBeLessThan(1);
    }
  });
});

describe('scoreRaceRows', () => {
  // buildFeatures가 만드는 실제 피처명 중 하나를 쓰지 않아도 됨: 입력에 없는 피처는 raw=0으로 채점(패리티 규칙)
  const linear = (coef: number) => ({
    type: 'logistic' as const, features: ['f'], means: [0], stds: [1], coef: { f: coef }, intercept: 0.5,
  });
  const rows: RaceInputRow[] = [
    { hr_name: 'A', pthr_no: 1, ord: null, input: {} as never },
    { hr_name: 'B', pthr_no: 2, ord: 3, input: {} as never },
  ];

  it('선형 모델이면 intercept 기반 총점·순위·버전 도장을 만든다', () => {
    const v: ActiveModelVersion = { id: 42, label: 't', model_type: 'logistic', weights: {}, artifact: linear(1) };
    const out = scoreRaceRows(rows, v, 20260912, 1, 3);
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ race_date: 20260912, meet: 1, rc_no: 3, hr_name: 'A', model_version: 42, actual_ord: null });
    expect(out[1]!.actual_ord).toBe(3);
    expect(new Set(out.map((r) => r.predicted_rank))).toEqual(new Set([1, 2]));
    expect(out[0]!.p_top3).toBeNull(); // calibration 없음
  });

  it('pl-top3도 선형 채점 경로를 탄다', () => {
    expect(LINEAR_MODEL_TYPES.has('pl-top3')).toBe(true);
    const v: ActiveModelVersion = { id: 9, label: 'p', model_type: 'pl-top3', weights: {}, artifact: { ...linear(1), intercept: 0 } };
    const out = scoreRaceRows(rows, v, 20260912, 1, 3);
    expect(out.every((r) => typeof r.total_score === 'number')).toBe(true);
  });
});

// T-017: jockey_stats는 소속 본부(1·3)별 통산이라 개최지(meet)로 조회하면 영천(4)·원정 기수가 전부 비었다.
describe('pickJockeyCareer', () => {
  const row = (jcky_no: string, meet: number, qu: number, cnt = 100) => ({ jcky_no, meet, win_rate_t: qu / 3, qu_rate_t: qu, race_cnt_t: cnt });

  it('개최지 본부 행을 쓴다', () => {
    const m = pickJockeyCareer([row('A', 1, 30), row('A', 3, 20)], 1);
    expect(m.get('A')?.qu_rate_t).toBe(30);
  });

  it('영천(4)은 부경(3) 행을 쓴다', () => {
    const m = pickJockeyCareer([row('A', 1, 30), row('A', 3, 20)], 4);
    expect(m.get('A')?.qu_rate_t).toBe(20);
  });

  it('개최지 본부 행이 없으면(원정) 다른 본부 행을 쓴다', () => {
    const m = pickJockeyCareer([row('B', 3, 25)], 1);
    expect(m.get('B')?.qu_rate_t).toBe(25);
  });

  it('원정 행이 여럿이면 출주가 많은 행', () => {
    const m = pickJockeyCareer([row('C', 1, 10, 5), row('C', 3, 40, 500)], 4 as number);
    expect(m.get('C')?.qu_rate_t).toBe(40); // 영천→부경 행 우선
    const n = pickJockeyCareer([row('D', 1, 10, 5), row('D', 2, 40, 500)], 3);
    expect(n.get('D')?.qu_rate_t).toBe(40); // 부경 행 없음 → 출주 많은 행
  });

  it('행이 없는 기수는 맵에 없다', () => {
    expect(pickJockeyCareer([row('A', 1, 30)], 1).has('Z')).toBe(false);
  });
});

describe('scoreRaceRows reasons', () => {
  const rows: RaceInputRow[] = [
    { hr_name: 'A', pthr_no: 1, ord: null, input: {} as never },
    { hr_name: 'B', pthr_no: 2, ord: null, input: { paceType: 'HOT' } as never, gateTest: { test_date: 20261120, meet: 1, rank: 1, field_n: 8, time_sec: 60, reason: null, verdict: '합격' } },
  ];
  const art = { type: 'logistic' as const, features: ['speed_ability_raw'], means: [0], stds: [1], coef: { speed_ability_raw: 0.5 }, intercept: 0 };
  it('선형 모델이면 모든 행에 reasons(v=1, 23묶음)', () => {
    const v: ActiveModelVersion = { id: 1, label: 't', model_type: 'logistic', weights: {}, artifact: art };
    const out = scoreRaceRows(rows, v, 20261205, 1, 1);
    expect(REASON_GROUPS).toHaveLength(23);
    for (const p of out) {
      expect(p.reasons?.v).toBe(1);
      expect(Object.keys(p.reasons!.groups)).toHaveLength(23);
    }
    expect(out[0]!.reasons!.ref.gate_test).toBeNull();
    expect(out[1]!.reasons!.ref.gate_test?.test_date).toBe(20261120);
    expect(out[0]!.reasons!.race).toEqual({ pace_type: 'NORMAL', front_count: null });
  });
  it('rho-legacy면 reasons null', () => {
    const v: ActiveModelVersion = { id: null, label: 'x', model_type: 'rho-legacy', weights: {}, artifact: null };
    expect(scoreRaceRows(rows, v, 20261205, 1, 1).every((p) => p.reasons === null)).toBe(true);
  });
  it('withReasons:false면 reasons null', () => {
    const v: ActiveModelVersion = { id: 1, label: 't', model_type: 'logistic', weights: {}, artifact: art };
    expect(scoreRaceRows(rows, v, 20261205, 1, 1, { withReasons: false }).every((p) => p.reasons === null)).toBe(true);
  });
  it('buildRaceReasons가 던져도 행은 반환되고 reasons null(경고 1회)', () => {
    const spy = vi.spyOn(buildReasonsMod, 'buildRaceReasons').mockImplementation(() => { throw new Error('boom'); });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const v: ActiveModelVersion = { id: 1, label: 't', model_type: 'logistic', weights: {}, artifact: art };
      const out = scoreRaceRows(rows, v, 20261205, 1, 1);
      expect(out).toHaveLength(2);
      expect(out.every((p) => p.reasons === null && p.predicted_rank >= 1)).toBe(true);
      scoreRaceRows(rows, v, 20261205, 1, 1);
      expect(warn).toHaveBeenCalledTimes(1);
    } finally { spy.mockRestore(); warn.mockRestore(); }
  });
  it('computePace: 앞선 말 3두 HOT·front_count 3', () => {
    const m = new Map<string, { avg: number | null; std: number | null }>([
      ['a', { avg: 0.1, std: 0.1 }], ['b', { avg: 0.2, std: 0.1 }], ['c', { avg: 0.3, std: 0.2 }],
      ['d', { avg: 0.2, std: 0.5 }], ['e', { avg: 0.8, std: 0.1 }], ['f', { avg: null, std: null }],
    ]);
    expect(computePace(m)).toEqual({ pace_type: 'HOT', front_count: 3 });
    expect(computePace(new Map([['a', { avg: 0.1, std: 0.1 }]])).pace_type).toBe('SLOW');
  });
  it('섀도 예측 행에는 reasons 키가 없다', () => {
    const v: ActiveModelVersion = { id: 5, label: 't', model_type: 'logistic', weights: {}, artifact: art };
    const preds = scoreRaceRows(rows, v, 20261205, 1, 1);
    expect(preds[0]!.reasons).not.toBeNull();
    for (const s of toShadowRows(preds, 5)) expect(Object.keys(s)).not.toContain('reasons');
  });
});
