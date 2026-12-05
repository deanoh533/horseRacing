/**
 * 주행심사 참고(모델 밖) — 말별로 "직전 경주 이후 가장 최근 심사 1건"을 고른다.
 * as-of: 경주일 당일·이후 심사는 제외(누수 방지). spec: 2026-12-05 race-reasons-ai-comment.
 */
import type { ReadClient } from '../../db/localDb.js';
import type { GateTestRef } from './types.js';

export interface GateTestRow {
  hr_no: string; test_date: number; meet: number; trno: number;
  rank: number | null; time_sec: number | null; reason: string | null; verdict: string;
}

function pickRow(rows: GateTestRow[], rcDate: number, prevRaceDate: number | null): GateTestRow | null {
  let best: GateTestRow | null = null;
  for (const r of rows) {
    if (r.test_date >= rcDate) continue;
    if (prevRaceDate != null && r.test_date <= prevRaceDate) continue;
    if (!best || r.test_date > best.test_date || (r.test_date === best.test_date && r.trno > best.trno)) best = r;
  }
  return best;
}

function toRef(best: GateTestRow, sessionSize: (r: GateTestRow) => number | null): GateTestRef {
  return {
    test_date: best.test_date, meet: best.meet, rank: best.rank,
    field_n: sessionSize(best), time_sec: best.time_sec, reason: best.reason, verdict: best.verdict,
  };
}

export function pickGateTestRef(
  rows: GateTestRow[], rcDate: number, prevRaceDate: number | null,
  sessionSize: (r: GateTestRow) => number | null,
): GateTestRef | null {
  const best = pickRow(rows, rcDate, prevRaceDate);
  return best ? toRef(best, sessionSize) : null;
}

function minusDays(d: number, days: number): number {
  const dt = new Date(Math.floor(d / 10000), Math.floor((d % 10000) / 100) - 1, d % 100);
  dt.setDate(dt.getDate() - days);
  return dt.getFullYear() * 10000 + (dt.getMonth() + 1) * 100 + dt.getDate();
}

function num(v: unknown): number | null {
  if (v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/** key = hr_no. 말이 없거나 심사가 없으면 맵에 없다. */
export async function fetchGateTestRefs(
  sb: ReadClient,
  horses: { hr_no: string | null; prevRaceDate: number | null }[],
  rcDate: number,
): Promise<Map<string, GateTestRef>> {
  const out = new Map<string, GateTestRef>();
  const hrNos = [...new Set(horses.map((h) => h.hr_no).filter((x): x is string => x != null))];
  if (hrNos.length === 0) return out;

  const floor = minusDays(rcDate, 365);
  const byHorse = new Map<string, GateTestRow[]>();
  for (let off = 0; ; off += 1000) {
    const { data, error } = await sb.from('gate_tests')
      .select('hr_no, test_date, meet, trno, rank, time_sec, reason, verdict')
      .in('hr_no', hrNos).lt('test_date', rcDate).gte('test_date', floor)
      .order('hr_no').order('test_date', { ascending: false })
      .range(off, off + 999);
    if (error) throw error;
    if (!data || data.length === 0) break;
    for (const r of data as Record<string, unknown>[]) {
      const row: GateTestRow = {
        hr_no: r.hr_no as string, test_date: Number(r.test_date), meet: Number(r.meet), trno: Number(r.trno),
        rank: num(r.rank), time_sec: num(r.time_sec), reason: (r.reason as string | null) ?? null, verdict: r.verdict as string,
      };
      const a = byHorse.get(row.hr_no); if (a) a.push(row); else byHorse.set(row.hr_no, [row]);
    }
    if (data.length < 1000) break;
  }
  if (byHorse.size === 0) return out;

  // 1차: 두수 없이 후보 선택 → 고른 회차 날짜들만 두수 조회
  const prevByNo = new Map(horses.filter((h) => h.hr_no != null).map((h) => [h.hr_no as string, h.prevRaceDate]));
  const picked = new Map<string, GateTestRow>();
  const dates = new Set<number>();
  for (const [no, rows] of byHorse) {
    const row = pickRow(rows, rcDate, prevByNo.get(no) ?? null);
    if (!row) continue;
    picked.set(no, row);
    dates.add(row.test_date);
  }
  if (picked.size === 0) return out;

  const sizes = new Map<string, number>();
  for (let off = 0; ; off += 1000) {
    const { data, error } = await sb.from('gate_tests')
      .select('test_date, meet, trno, hr_no')
      .in('test_date', [...dates])
      .order('test_date').order('meet').order('trno').order('hr_no')
      .range(off, off + 999);
    if (error) throw error;
    if (!data || data.length === 0) break;
    for (const r of data as { test_date: number; meet: number; trno: number }[]) {
      const k = `${r.test_date}-${r.meet}-${r.trno}`; sizes.set(k, (sizes.get(k) ?? 0) + 1);
    }
    if (data.length < 1000) break;
  }
  for (const [no, row] of picked) {
    out.set(no, toRef(row, (r) => sizes.get(`${r.test_date}-${r.meet}-${r.trno}`) ?? null));
  }
  return out;
}
