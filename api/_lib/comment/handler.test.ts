import { describe, it, expect } from 'vitest';
import { handleComment, type CommentDeps } from './handler';

const NOW = new Date('2026-12-05T10:00:00Z');
const gate = { test_date: 20261120, meet: 1, rank: 1, field_n: 9, time_sec: 63.4, reason: null, verdict: '합격' };
const reasons = {
  v: 1,
  groups: { speed: { contrib: 1, rel: 1, dir: 'up', value: 85, missing: false, field_rank: 1, field_n: 8, text: '속도 85' } },
  ref: { gate_test: gate },
  race: { pace_type: 'HOT', front_count: 3 },
};
const PRED = [
  { hr_name: 'A', predicted_rank: 1, p_win: 0.3, p_top3: 0.7, model_version: 7, reasons, actual_ord: 1 },
  { hr_name: 'B', predicted_rank: 2, p_win: 0.2, p_top3: 0.6, model_version: 7, reasons },
];
const RACE = [{ rc_name: 'x', rc_dist: 1200, track_type: '모래', age_cond: null, prize_cond: null, track: '불량', weather: '비' }];

interface Opts { preds?: unknown[]; latest?: unknown[]; claudeStatus?: number; claudeThrow?: boolean; stopReason?: string }
function setup(o: Opts = {}) {
  const calls: { url: string; method: string; body: string | null; headers: Record<string, string> }[] = [];
  const fakeFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    calls.push({ url, method, body: (init?.body as string) ?? null, headers: (init?.headers ?? {}) as Record<string, string> });
    const j = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json' } });
    if (url.includes('/rest/v1/predictions')) return j(o.preds ?? PRED);
    if (url.includes('/rest/v1/races')) return j(RACE);
    if (url.includes('/rest/v1/race_comments') && method === 'GET') return j(o.latest ?? []);
    if (url.includes('/rest/v1/race_comments') && method === 'POST') {
      return j([{ id: 1, ...JSON.parse(init!.body as string) }], 201);
    }
    if (url.startsWith('https://api.anthropic.com/v1/messages')) {
      if (o.claudeThrow) throw new Error('network');
      if ((o.claudeStatus ?? 200) !== 200) return j({ error: 'x' }, o.claudeStatus);
      return j({ content: [{ type: 'text', text: '코멘트 본문' }], stop_reason: o.stopReason ?? 'end_turn', usage: { input_tokens: 10, output_tokens: 5 } });
    }
    return j({}, 404);
  }) as typeof fetch;
  const deps: CommentDeps = {
    env: { SYNC_SECRET: 's', ANTHROPIC_API_KEY: 'k', SUPABASE_URL: 'https://sb.test', SUPABASE_SERVICE_ROLE_KEY: 'svc' },
    fetch: fakeFetch,
    now: () => NOW,
  };
  return { deps, calls };
}
function req(key = 's', body: unknown = { race_date: 20261206, meet: 1, rc_no: 3 }, method = 'POST') {
  return new Request('https://x.test/api/comment', {
    method,
    headers: { 'x-sync-key': key, 'content-type': 'application/json' },
    body: method === 'POST' ? JSON.stringify(body) : undefined,
  });
}

describe('handleComment 환경변수 정리', () => {
  it('Vercel에 붙여넣은 값의 앞뒤 공백·URL 끝 슬래시를 정리해 Supabase를 부른다', async () => {
    const { deps, calls } = setup();
    deps.env = { SYNC_SECRET: 's', ANTHROPIC_API_KEY: ' k\n', SUPABASE_URL: 'https://sb.test/ ', SUPABASE_SERVICE_ROLE_KEY: ' svc\n' };
    const res = await handleComment(req(), deps);
    expect(res.status).toBe(200);
    const sb = calls.find((c) => c.url.includes('/rest/v1/predictions'))!;
    expect(sb.url.startsWith('https://sb.test/rest/v1/')).toBe(true);
    expect(sb.headers.apikey).toBe('svc');
    expect(calls.find((c) => c.url.startsWith('https://api.anthropic.com'))!.headers['x-api-key']).toBe('k');
  });
});

describe('handleComment stop_reason', () => {
  it('max_tokens 잘림이면 502·저장 안 함', async () => {
    const { deps, calls } = setup({ stopReason: 'max_tokens' });
    const res = await handleComment(req(), deps);
    expect(res.status).toBe(502);
    expect(((await res.json()) as { error: string }).error).toBe('코멘트가 길어 잘렸어요. 다시 시도해 주세요');
    expect(calls.some((c) => c.url.includes('race_comments') && c.method === 'POST')).toBe(false);
  });
  it('refusal이면 502·저장 안 함', async () => {
    const { deps, calls } = setup({ stopReason: 'refusal' });
    const res = await handleComment(req(), deps);
    expect(res.status).toBe(502);
    expect(((await res.json()) as { error: string }).error).toBe('모델이 코멘트 작성을 거절했어요');
    expect(calls.some((c) => c.url.includes('race_comments') && c.method === 'POST')).toBe(false);
  });
});

describe('handleComment', () => {
  it('중복 예측 행은 최신 1행만 Claude 입력·insert에 쓴다', async () => {
    const old = { ...PRED[0], predicted_rank: 4, model_version: 5, created_at: '2026-12-01T00:00:00Z' };
    const fresh = { ...PRED[0], created_at: '2026-12-03T00:00:00Z' };
    const { deps, calls } = setup({ preds: [old, fresh, { ...PRED[1], created_at: '2026-12-03T00:00:00Z' }] });
    expect((await handleComment(req(), deps)).status).toBe(200);
    const c = calls.find((x) => x.url.includes('anthropic'))!;
    const input = JSON.parse(JSON.parse(c.body!).messages[0].content);
    expect(input.race.field_n).toBe(2);
    expect(input.horses.map((h: { hr_name: string; predicted_rank: number }) => [h.hr_name, h.predicted_rank])).toEqual([['A', 1], ['B', 2]]);
    const ins = calls.find((x) => x.url.includes('race_comments') && x.method === 'POST')!;
    expect(JSON.parse(ins.body!).model_version).toBe(7);
    expect(calls.find((x) => x.url.includes('rest/v1/predictions'))!.url).toContain('created_at');
  });
  it('POST 아니면 405', async () => {
    const { deps } = setup();
    expect((await handleComment(req('s', null, 'GET'), deps)).status).toBe(405);
  });
  it('env 누락 500', async () => {
    const { deps } = setup();
    deps.env.ANTHROPIC_API_KEY = undefined;
    expect((await handleComment(req(), deps)).status).toBe(500);
  });
  it('암구호 불일치 401', async () => {
    const { deps, calls } = setup();
    expect((await handleComment(req('bad'), deps)).status).toBe(401);
    expect(calls).toHaveLength(0);
  });
  it('본문 이상 400', async () => {
    const { deps } = setup();
    expect((await handleComment(req('s', { race_date: 1, meet: 1, rc_no: 1 }), deps)).status).toBe(400);
  });
  it('전원 null 409', async () => {
    const { deps } = setup({ preds: [{ ...PRED[0], reasons: null }] });
    const res = await handleComment(req(), deps);
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: string }).error).toBe('이 경주는 이유 데이터가 없어요');
  });
  it('예측 0행 409', async () => {
    const { deps } = setup({ preds: [] });
    expect((await handleComment(req(), deps)).status).toBe(409);
  });
  it('60초 안 재요청 429', async () => {
    const { deps, calls } = setup({ latest: [{ created_at: new Date(NOW.getTime() - 30_000).toISOString() }] });
    expect((await handleComment(req(), deps)).status).toBe(429);
    expect(calls.some((c) => c.url.includes('anthropic'))).toBe(false);
  });
  it('60초 지난 코멘트는 통과', async () => {
    const { deps } = setup({ latest: [{ created_at: new Date(NOW.getTime() - 61_000).toISOString() }] });
    expect((await handleComment(req(), deps)).status).toBe(200);
  });
  it('Claude 실패 시 insert 안 함 (502)', async () => {
    for (const o of [{ claudeStatus: 500 }, { claudeThrow: true }]) {
      const { deps, calls } = setup(o);
      expect((await handleComment(req(), deps)).status).toBe(502);
      expect(calls.some((c) => c.url.includes('race_comments') && c.method === 'POST')).toBe(false);
    }
  });
  it('성공 시 kind=pre·prompt_version·model·input을 insert하고 200', async () => {
    const { deps, calls } = setup();
    const res = await handleComment(req(), deps);
    expect(res.status).toBe(200);
    const ins = calls.find((c) => c.url.includes('race_comments') && c.method === 'POST')!;
    expect(ins.headers.Prefer).toBe('return=representation');
    expect(ins.headers.apikey).toBe('svc');
    expect(ins.headers.Authorization).toBe('Bearer svc');
    const row = JSON.parse(ins.body!);
    expect(row).toMatchObject({
      race_date: 20261206, meet: 1, rc_no: 3, kind: 'pre', body: '코멘트 본문',
      model: 'claude-sonnet-5-5', prompt_version: 'pre-v1', model_version: 7,
      usage: { input_tokens: 10, output_tokens: 5 },
    });
    expect(row.input.horses).toHaveLength(2);
    const out = (await res.json()) as { ok: boolean; comment: { id: number } };
    expect(out.ok).toBe(true);
    expect(out.comment.id).toBe(1);
  });
  it('COMMENT_MODEL env가 우선', async () => {
    const { deps, calls } = setup();
    deps.env.COMMENT_MODEL = 'm-x';
    await handleComment(req(), deps);
    const c = calls.find((x) => x.url.includes('anthropic'))!;
    expect(JSON.parse(c.body!).model).toBe('m-x');
    expect(c.headers['x-api-key']).toBe('k');
    expect(c.headers['anthropic-version']).toBe('2023-06-01');
  });
  it('Claude 호출 본문에 결과 필드 없음', async () => {
    const { deps, calls } = setup();
    await handleComment(req(), deps);
    const body = JSON.parse(calls.find((x) => x.url.includes('anthropic'))!.body!);
    const content: string = body.messages[0].content;
    expect(body.max_tokens).toBe(4000);
    expect(body.output_config).toEqual({ effort: 'low' });
    expect(body.thinking).toBeUndefined();
    const parsed = JSON.parse(content);
    expect(Object.keys(parsed.race)).not.toContain('track');
    expect(Object.keys(parsed.race)).not.toContain('weather');
    for (const h of parsed.horses) for (const k of ['actual_ord', 'ord', 'created_at']) expect(Object.keys(h)).not.toContain(k);
    for (const v of ['불량', '"비"']) expect(content).not.toContain(v);
  });
});
