import { describe, it, expect } from 'vitest';
import { selectChips, gateTestText } from './reasonChips';
import type { PredictionReasons, GroupReason } from './supabase';

const g = (rel: number, dir: 'up' | 'down' | 'flat'): GroupReason => ({
  contrib: rel, rel, dir, value: 0, missing: false, field_rank: 1, field_n: 8, text: `t${rel}`,
});
const gate = { test_date: 20261120, meet: 1, rank: 1, field_n: 9, time_sec: 63.4, reason: null, verdict: '합격' };
const R: PredictionReasons = {
  v: 1,
  groups: {
    a: g(0.3, 'up'), b: g(0.5, 'up'), c: g(0.2, 'up'), d: g(0.4, 'up'),
    e: g(-0.1, 'down'), f: g(-0.3, 'down'), h: g(-0.2, 'down'),
    z: g(0.01, 'flat'),
  },
  ref: { gate_test: gate },
  race: { pace_type: null, front_count: null },
} as unknown as PredictionReasons;

describe('selectChips', () => {
  it('▲ 최대 3개(rel 큰 순) → ▼ 최대 2개(rel 작은 순) → 참고 1개', () => {
    expect(selectChips(R).map((c) => c.kind)).toEqual(['up', 'up', 'up', 'down', 'down', 'ref']);
    expect(selectChips(R).map((c) => c.text).slice(0, 5)).toEqual(['t0.5', 't0.4', 't0.3', 't-0.3', 't-0.2']);
  });
  it('flat은 칩에서 빠진다', () => {
    expect(selectChips(R).some((c) => c.text === 't0.01')).toBe(false);
  });
  it('reasons null이면 빈 배열', () => {
    expect(selectChips(null)).toEqual([]);
    expect(selectChips(undefined)).toEqual([]);
  });
  it('참고 칩은 "참고(모델 밖)"으로 시작', () => {
    const ref = selectChips(R).find((c) => c.kind === 'ref')!;
    expect(ref.text.startsWith('참고(모델 밖)')).toBe(true);
  });
});

describe('gateTestText', () => {
  it('전체 필드', () => {
    expect(gateTestText(gate)).toBe('11/20 주행심사 9두 중 1위 · 63.4초 · 합격');
  });
  it('null 부분 생략', () => {
    expect(gateTestText({ ...gate, rank: null, field_n: null, time_sec: null })).toBe('11/20 주행심사 · 합격');
  });
});
