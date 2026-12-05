import { describe, it, expect } from 'vitest';
import { buildPrompt, PROMPT_VERSION } from './prompt';
import type { CommentInput } from './input';

const I: CommentInput = {
  race: { race_date: 20261206, meet: 1, rc_no: 3, rc_name: 'x', rc_dist: 1200, track_type: '모래', age_cond: null, prize_cond: null, field_n: 1, pace: null },
  horses: [{ hr_name: 'A', predicted_rank: 1, p_win: 0.3, p_top3: 0.7, reasons: null, gate_test: null }],
};

describe('buildPrompt', () => {
  it('주행심사는 참고 정보로 구분하라는 지시가 system에 있다', () => {
    const s = buildPrompt(I).system;
    expect(s).toContain('참고');
    expect(s).toContain('모델은 보지 않은 참고 정보');
  });
  it('user는 입력 JSON', () => {
    expect(buildPrompt(I).user).toBe(JSON.stringify(I));
  });
  it('PROMPT_VERSION은 pre-v1', () => {
    expect(PROMPT_VERSION).toBe('pre-v1');
  });
});
