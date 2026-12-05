import { describe, it, expect } from 'vitest';
import { pickGateTestRef, type GateTestRow } from './gateTestRef.js';

const row = (test_date: number, trno = 1, over: Partial<GateTestRow> = {}): GateTestRow => ({
  hr_no: '0012345', test_date, meet: 1, trno, rank: 2, time_sec: 61.5, reason: '장기휴양(재)', verdict: '합격', ...over,
});
const size = () => 8;

describe('pickGateTestRef', () => {
  it('직전 경주 이후의 가장 최근 1건', () => {
    const r = pickGateTestRef([row(20261025), row(20261110), row(20261120)], 20261205, 20261101, size);
    expect(r?.test_date).toBe(20261120);
  });
  it('경주일 당일·이후 심사는 무시 (as-of)', () => {
    const r = pickGateTestRef([row(20261205), row(20261210), row(20261120)], 20261205, null, size);
    expect(r?.test_date).toBe(20261120);
    expect(pickGateTestRef([row(20261205)], 20261205, null, size)).toBeNull();
  });
  it('직전 경주가 없으면 경주일 이전 가장 최근', () => {
    const r = pickGateTestRef([row(20260101), row(20261001)], 20261205, null, size);
    expect(r?.test_date).toBe(20261001);
  });
  it('범위에 없으면 null', () => {
    expect(pickGateTestRef([row(20261025), row(20261101)], 20261205, 20261101, size)).toBeNull();
    expect(pickGateTestRef([], 20261205, null, size)).toBeNull();
  });
  it('같은 날 여러 건이면 trno 큰 것', () => {
    const r = pickGateTestRef([row(20261120, 1, { rank: 5 }), row(20261120, 3, { rank: 1 })], 20261205, null, size);
    expect(r?.rank).toBe(1);
  });
  it('field_n은 sessionSize 결과, 필드 매핑', () => {
    const r = pickGateTestRef([row(20261120, 2)], 20261205, null, (x) => (x.trno === 2 ? 11 : null));
    expect(r).toEqual({ test_date: 20261120, meet: 1, rank: 2, field_n: 11, time_sec: 61.5, reason: '장기휴양(재)', verdict: '합격' });
  });
});
