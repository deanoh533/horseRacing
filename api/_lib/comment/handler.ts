/**
 * 클릭형 AI 코멘트 핸들러. 모든 I/O는 deps로 주입(테스트는 가짜 fetch).
 * 스펙: docs/superpowers/specs/2026-12-05-race-reasons-ai-comment-design.md §5
 */
import { buildCommentInput, latestPerHorse, parseCommentBody, type PredRow, type RaceRow, type RaceKey } from './input';
import { buildPrompt, PROMPT_VERSION } from './prompt';

export interface CommentDeps {
  env: {
    SYNC_SECRET?: string;
    ANTHROPIC_API_KEY?: string;
    SUPABASE_URL?: string;
    SUPABASE_SERVICE_ROLE_KEY?: string;
    COMMENT_MODEL?: string;
  };
  fetch: typeof fetch;
  now: () => Date;
}

const DEFAULT_MODEL = 'claude-sonnet-5-5';
const RATE_LIMIT_MS = 60_000;

function json(obj: unknown, status: number): Response {
  return new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json' } });
}

export async function handleComment(req: Request, deps: CommentDeps): Promise<Response> {
  if (req.method !== 'POST') return json({ error: 'POST만 허용' }, 405);

  // Vercel 대시보드에 붙여넣은 값엔 앞뒤 공백·줄바꿈·URL 끝 슬래시가 섞이기 쉽다 → 정리해서 쓴다
  const clean = (v: string | undefined) => (v ?? '').trim();
  const SYNC_SECRET = clean(deps.env.SYNC_SECRET);
  const ANTHROPIC_API_KEY = clean(deps.env.ANTHROPIC_API_KEY);
  const SUPABASE_URL = clean(deps.env.SUPABASE_URL).replace(/\/+$/, '');
  const SUPABASE_SERVICE_ROLE_KEY = clean(deps.env.SUPABASE_SERVICE_ROLE_KEY);
  if (!SYNC_SECRET || !ANTHROPIC_API_KEY || !SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    return json({ error: '서버 환경변수 미설정(SYNC_SECRET/ANTHROPIC_API_KEY/SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY)' }, 500);
  }
  if (req.headers.get('x-sync-key') !== SYNC_SECRET) return json({ error: '인증 실패(암구호 불일치)' }, 401);

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return json({ error: '본문 JSON 파싱 실패' }, 400);
  }
  const parsed = parseCommentBody(raw);
  if (!parsed.ok) return json({ error: parsed.error }, 400);
  const key: RaceKey = parsed.key;

  const sbHeaders = { apikey: SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}` };
  const sb = (table: string, query: string, init?: RequestInit) =>
    deps.fetch(`${SUPABASE_URL}/rest/v1/${table}?${query}`, { ...init, headers: { ...sbHeaders, ...(init?.headers as Record<string, string> | undefined) } });
  const raceFilter = `race_date=eq.${key.race_date}&meet=eq.${key.meet}&rc_no=eq.${key.rc_no}`;

  let preds: PredRow[];
  let race: RaceRow | undefined;
  let latest: { created_at: string }[];
  try {
    const [pr, rr] = await Promise.all([
      sb('predictions', `select=hr_name,predicted_rank,p_win,p_top3,model_version,reasons,created_at&${raceFilter}`),
      sb('races', `select=rc_name,rc_dist,track_type,age_cond,prize_cond&${raceFilter}`),
    ]);
    if (pr.status === 401 || rr.status === 401) {
      return json({ error: 'Supabase가 키를 거부했어요(401) — Vercel의 SUPABASE_SERVICE_ROLE_KEY·SUPABASE_URL이 같은 프로젝트 값인지 확인' }, 502);
    }
    if (!pr.ok || !rr.ok) return json({ error: `데이터 조회 실패(predictions ${pr.status}/races ${rr.status})` }, 502);
    preds = latestPerHorse((await pr.json()) as PredRow[]);
    race = ((await rr.json()) as RaceRow[])[0];

    if (preds.length === 0 || preds.every((p) => !p.reasons)) {
      return json({ error: '이 경주는 이유 데이터가 없어요' }, 409);
    }

    const lr = await sb('race_comments', `select=created_at&${raceFilter}&kind=eq.pre&order=created_at.desc&limit=1`);
    if (!lr.ok) return json({ error: `코멘트 이력 조회 실패(${lr.status})` }, 502);
    latest = (await lr.json()) as { created_at: string }[];
  } catch {
    return json({ error: '데이터 조회 중 오류' }, 502);
  }

  if (latest[0] && deps.now().getTime() - new Date(latest[0].created_at).getTime() < RATE_LIMIT_MS) {
    return json({ error: '방금 만든 코멘트가 있어요. 1분 뒤에 다시 시도해 주세요' }, 429);
  }

  const emptyRace: RaceRow = { rc_name: null, rc_dist: null, track_type: null, age_cond: null, prize_cond: null };
  const input = buildCommentInput(key, race ?? emptyRace, preds);
  const { system, user } = buildPrompt(input);
  const model = deps.env.COMMENT_MODEL ?? DEFAULT_MODEL;

  let text: string;
  let usage: unknown;
  try {
    const res = await deps.fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'x-api-key': ANTHROPIC_API_KEY,
        'anthropic-version': '2023-06-01',
        'content-type': 'application/json',
      },
      // Sonnet 5.5는 thinking 생략 시 adaptive(high)로 돌아 생각 토큰이 max_tokens를 먹는다 → effort low.
      // (thinking:{type:'disabled'}는 이 모델에서 400)
      body: JSON.stringify({ model, max_tokens: 4000, output_config: { effort: 'low' }, system, messages: [{ role: 'user', content: user }] }),
    });
    if (!res.ok) return json({ error: `Claude 응답 ${res.status}` }, 502);
    const data = (await res.json()) as { content?: { type: string; text?: string }[]; usage?: unknown; stop_reason?: string };
    if (data.stop_reason === 'max_tokens') return json({ error: '코멘트가 길어 잘렸어요. 다시 시도해 주세요' }, 502);
    if (data.stop_reason === 'refusal') return json({ error: '모델이 코멘트 작성을 거절했어요' }, 502);
    text = (data.content ?? []).filter((c) => c.type === 'text').map((c) => c.text ?? '').join('').trim();
    usage = data.usage ?? null;
    if (!text) return json({ error: 'Claude가 빈 응답을 보냈어요' }, 502);
  } catch {
    return json({ error: 'Claude 호출 실패' }, 502);
  }

  const row = {
    race_date: key.race_date,
    meet: key.meet,
    rc_no: key.rc_no,
    kind: 'pre',
    body: text,
    model,
    prompt_version: PROMPT_VERSION,
    model_version: preds.find((p) => p.model_version != null)?.model_version ?? null,
    input,
    usage,
  };
  try {
    const ins = await sb('race_comments', 'select=*', {
      method: 'POST',
      headers: { 'content-type': 'application/json', Prefer: 'return=representation' },
      body: JSON.stringify(row),
    });
    if (!ins.ok) return json({ error: `코멘트 저장 실패(${ins.status})` }, 502);
    const saved = (await ins.json()) as unknown[];
    return json({ ok: true, comment: saved[0] ?? row }, 200);
  } catch {
    return json({ error: '코멘트 저장 중 오류' }, 502);
  }
}
