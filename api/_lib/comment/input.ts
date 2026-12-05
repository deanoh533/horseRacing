/**
 * 코멘트 입력 — 본문 파싱 + 화이트리스트 조립.
 * 결과·경주일 상태 필드(actual_ord, ord, track, weather, 구간 결과, 배당)는 절대 넘기지 않는다:
 * 필드를 하나씩 골라 담고 스프레드를 쓰지 않는다.
 */
import type { PredictionReasons, ReasonGroupId } from '../../../src/engine/reasons/types.js';

export type RaceKey = { race_date: number; meet: number; rc_no: number };

export function parseCommentBody(raw: unknown): { ok: true; key: RaceKey } | { ok: false; error: string } {
  if (typeof raw !== 'object' || raw === null) return { ok: false, error: '잘못된 요청 본문' };
  const b = raw as { race_date?: unknown; meet?: unknown; rc_no?: unknown };
  const { race_date, meet, rc_no } = b;
  if (!Number.isInteger(race_date) || !Number.isInteger(meet) || !Number.isInteger(rc_no)) {
    return { ok: false, error: 'race_date·meet·rc_no는 정수여야 해요' };
  }
  if (String(race_date).length !== 8) return { ok: false, error: 'race_date는 8자리(YYYYMMDD)' };
  if (meet !== 1 && meet !== 3 && meet !== 4) return { ok: false, error: 'meet는 1·3·4 중 하나' };
  return { ok: true, key: { race_date: race_date as number, meet: meet as number, rc_no: rc_no as number } };
}

export interface RaceRow {
  rc_name: string | null;
  rc_dist: number | null;
  track_type: string | null;
  age_cond: string | null;
  prize_cond: string | null;
  [k: string]: unknown;
}

export interface PredRow {
  hr_name: string;
  predicted_rank: number;
  p_win: number | null;
  p_top3: number | null;
  model_version: number | null;
  reasons: PredictionReasons | null;
  created_at?: string | null;
  [k: string]: unknown;
}

export interface CommentInput {
  race: RaceKey & {
    rc_name: string | null;
    rc_dist: number | null;
    track_type: string | null;
    age_cond: string | null;
    prize_cond: string | null;
    field_n: number;
    pace: { pace_type: string; front_count: number | null } | null;
  };
  horses: Array<{
    hr_name: string;
    predicted_rank: number;
    p_win: number | null;
    p_top3: number | null;
    reasons: Array<{ group: ReasonGroupId; dir: 'up' | 'down' | 'flat'; rel: number; text: string }> | null;
    gate_test: string | null;
  }>;
}

function gateText(g: NonNullable<PredictionReasons['ref']['gate_test']>): string {
  const s = String(g.test_date);
  const parts = [`${s.slice(4, 6)}/${s.slice(6, 8)} 주행심사`];
  if (g.rank != null && g.field_n != null) parts[0] += ` ${g.field_n}두 중 ${g.rank}위`;
  if (g.time_sec != null) parts.push(`${g.time_sec}초`);
  parts.push(g.reason ? `${g.verdict}(${g.reason})` : g.verdict);
  return parts.join(' · ');
}

/** predictions에 UNIQUE가 없어 같은 경주·말 행이 여럿일 수 있다 — 말(hr_name)당 created_at 최신 1행만 */
export function latestPerHorse<T extends { hr_name: string; created_at?: string | null }>(preds: T[]): T[] {
  const best = new Map<string, T>();
  for (const p of preds) {
    const cur = best.get(p.hr_name);
    if (!cur || (p.created_at ?? '') > (cur.created_at ?? '')) best.set(p.hr_name, p);
  }
  return [...best.values()];
}

export function buildCommentInput(key: RaceKey, race: RaceRow, preds: PredRow[]): CommentInput {
  const sorted = latestPerHorse(preds).sort((a, b) => a.predicted_rank - b.predicted_rank);
  const firstWith = sorted.find((p) => p.reasons);
  const pace = firstWith?.reasons
    ? { pace_type: firstWith.reasons.race.pace_type, front_count: firstWith.reasons.race.front_count }
    : null;
  return {
    race: {
      race_date: key.race_date,
      meet: key.meet,
      rc_no: key.rc_no,
      rc_name: race.rc_name,
      rc_dist: race.rc_dist,
      track_type: race.track_type,
      age_cond: race.age_cond,
      prize_cond: race.prize_cond,
      field_n: sorted.length,
      pace,
    },
    horses: sorted.map((p) => {
      const r = p.reasons;
      const gt = r?.ref.gate_test ?? null;
      return {
        hr_name: p.hr_name,
        predicted_rank: p.predicted_rank,
        p_win: p.p_win,
        p_top3: p.p_top3,
        reasons: r
          ? (Object.entries(r.groups) as [ReasonGroupId, PredictionReasons['groups'][ReasonGroupId]][])
              .map(([group, g]) => ({ group, dir: g.dir, rel: g.rel, text: g.text }))
              .sort((a, b) => b.rel - a.rel)
          : null,
        gate_test: gt ? gateText(gt) : null,
      };
    }),
  };
}
