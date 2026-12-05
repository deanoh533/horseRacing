import { describe, it, expect } from 'vitest';
import { parseCommentBody, buildCommentInput, latestPerHorse, type PredRow, type RaceRow } from './input';
import type { PredictionReasons, ReasonGroupId } from '../../../src/engine/reasons/types.js';

const KEY = { race_date: 20261206, meet: 1, rc_no: 3 };

function mkReasons(over: Partial<Record<ReasonGroupId, number>> = {}, gate = false): PredictionReasons {
  const ids: ReasonGroupId[] = ['speed', 'rating', 'class_move', 'career', 'track'];
  const groups = {} as PredictionReasons['groups'];
  ids.forEach((id, i) => {
    const rel = over[id] ?? i - 1;
    groups[id] = { contrib: rel, rel, dir: rel > 0 ? 'up' : rel < 0 ? 'down' : 'flat', value: 1, missing: false, field_rank: 1, field_n: 8, text: `${id} 텍스트` };
  });
  return {
    v: 1,
    groups,
    ref: {
      gate_test: gate
        ? { test_date: 20261120, meet: 1, rank: 1, field_n: 9, time_sec: 63.4, reason: '주행미합(신)', verdict: '합격' }
        : null,
    },
    race: { pace_type: 'HOT', front_count: 3 },
  };
}
const R = mkReasons({}, true);
const race: RaceRow = { rc_name: 'x', rc_dist: 1200, track_type: '모래', age_cond: null, prize_cond: null, track: '불량', weather: '비' };

describe('parseCommentBody', () => {
  it('정상', () => {
    expect(parseCommentBody({ race_date: 20261206, meet: 1, rc_no: 3 })).toEqual({ ok: true, key: KEY });
  });
  it('8자리 아님·meet 범위 밖·비정수·객체 아님은 거절', () => {
    expect(parseCommentBody({ race_date: 2026120, meet: 1, rc_no: 3 }).ok).toBe(false);
    expect(parseCommentBody({ race_date: 20261206, meet: 2, rc_no: 3 }).ok).toBe(false);
    expect(parseCommentBody({ race_date: 20261206, meet: 4, rc_no: 3 }).ok).toBe(true);
    expect(parseCommentBody({ race_date: 20261206, meet: 1, rc_no: 3.5 }).ok).toBe(false);
    expect(parseCommentBody({ race_date: '20261206', meet: 1, rc_no: 3 }).ok).toBe(false);
    expect(parseCommentBody(null).ok).toBe(false);
  });
});

describe('buildCommentInput', () => {
  it('결과 필드는 입력에 없다 (구조 검사, track 묶음 포함해도 오탐 없음)', () => {
    const preds = [{ hr_name: 'A', predicted_rank: 1, p_win: 0.3, p_top3: 0.7, model_version: 7, reasons: R, actual_ord: 1, ord: 1, created_at: '2026-12-01' }];
    const out = buildCommentInput(KEY, race, preds);
    for (const k of ['track', 'weather', 'actual_ord', 'ord', 'created_at']) expect(Object.keys(out.race)).not.toContain(k);
    for (const h of out.horses) for (const k of ['actual_ord', 'ord', 'created_at']) expect(Object.keys(h)).not.toContain(k);
    expect(out.horses[0].reasons!.some((r) => r.group === 'track')).toBe(true);
    const s = JSON.stringify(out);
    for (const v of ['불량', '"비"']) expect(s).not.toContain(v);
  });
  it('같은 말 중복 행은 created_at 최신 1행만', () => {
    const mk = (rank: number, at: string): PredRow => ({ hr_name: 'A', predicted_rank: rank, p_win: 0.1, p_top3: 0.5, model_version: 7, reasons: R, created_at: at });
    const preds = [mk(5, '2026-12-01T00:00:00Z'), mk(1, '2026-12-03T00:00:00Z'), { ...mk(2, '2026-12-02T00:00:00Z'), hr_name: 'B' }];
    expect(latestPerHorse(preds)).toHaveLength(2);
    const out = buildCommentInput(KEY, race, preds);
    expect(out.race.field_n).toBe(2);
    expect(out.horses.filter((h) => h.hr_name === 'A')).toEqual([expect.objectContaining({ predicted_rank: 1 })]);
  });
  it('일부 null 허용: reasons null인 말은 reasons:null로 포함', () => {
    const preds: PredRow[] = [
      { hr_name: 'A', predicted_rank: 1, p_win: 0.3, p_top3: 0.7, model_version: 7, reasons: R },
      { hr_name: 'B', predicted_rank: 2, p_win: null, p_top3: null, model_version: 7, reasons: null },
    ];
    const out = buildCommentInput(KEY, race, preds);
    expect(out.race.field_n).toBe(2);
    expect(out.horses[1]).toMatchObject({ hr_name: 'B', reasons: null, gate_test: null });
    expect(out.race.pace).toEqual({ pace_type: 'HOT', front_count: 3 });
  });
  it('말은 예측 순위순, 이유는 rel 내림차순, 주행심사 문자열', () => {
    const preds: PredRow[] = [
      { hr_name: 'B', predicted_rank: 2, p_win: 0.1, p_top3: 0.5, model_version: 7, reasons: mkReasons() },
      { hr_name: 'A', predicted_rank: 1, p_win: 0.3, p_top3: 0.7, model_version: 7, reasons: R },
    ];
    const out = buildCommentInput(KEY, race, preds);
    expect(out.horses.map((h) => h.hr_name)).toEqual(['A', 'B']);
    const rels = out.horses[0].reasons!.map((r) => r.rel);
    expect(rels).toEqual([...rels].sort((a, b) => b - a));
    expect(Object.keys(out.horses[0].reasons![0]).sort()).toEqual(['dir', 'group', 'rel', 'text']);
    expect(out.horses[0].gate_test).toBe('11/20 주행심사 9두 중 1위 · 63.4초 · 합격(주행미합(신))');
  });
});
