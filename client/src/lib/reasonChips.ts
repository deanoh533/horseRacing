/**
 * 이유 칩 선택 — 말 카드당 ▲ 최대 3 + ▼ 최대 2 + 참고(주행심사) 1.
 * 강약은 rel(출전마 평균 대비)로만 판단한다. flat은 제외.
 */
import type { GateTestRef, PredictionReasons } from './supabase';

export interface ReasonChip {
  kind: 'up' | 'down' | 'ref';
  text: string;
}

/** "11/20 주행심사 9두 중 1위 · 63.4초 · 합격" — null 부분은 생략. */
export function gateTestText(g: GateTestRef): string {
  const s = String(g.test_date);
  const head = `${Number(s.slice(4, 6))}/${Number(s.slice(6, 8))} 주행심사`;
  const rankPart =
    g.rank != null && g.field_n != null ? ` ${g.field_n}두 중 ${g.rank}위` : g.rank != null ? ` ${g.rank}위` : '';
  const parts = [head + rankPart];
  if (g.time_sec != null) parts.push(`${g.time_sec}초`);
  parts.push(g.verdict);
  return parts.join(' · ');
}

export function selectChips(reasons: PredictionReasons | null | undefined): ReasonChip[] {
  if (!reasons) return [];
  const all = Object.values(reasons.groups ?? {});
  const ups = all.filter((x) => x.dir === 'up').sort((a, b) => b.rel - a.rel).slice(0, 3);
  const downs = all.filter((x) => x.dir === 'down').sort((a, b) => a.rel - b.rel).slice(0, 2);
  const chips: ReasonChip[] = [
    ...ups.map((x) => ({ kind: 'up' as const, text: x.text })),
    ...downs.map((x) => ({ kind: 'down' as const, text: x.text })),
  ];
  const gt = reasons.ref?.gate_test;
  if (gt) chips.push({ kind: 'ref', text: `참고(모델 밖): ${gateTestText(gt)}` });
  return chips;
}
