/**
 * 경주 단위 이유 계산. 말별 묶음 기여(contrib)·출전마 대비 상대 기여(rel)·값 순위를 만든다.
 * 강약 판정은 rel(로짓 단위)로만 한다. 주행심사는 모델 밖 참고 정보라 ref로만 싣는다.
 */
import type { ScoreEngineInput } from '../index.js';
import { featureContributions, type LinearModel } from '../logisticScorer.js';
import { featureToReasonGroup, REASON_GROUPS } from './reasonGroups.js';
import { formatGroup, GROUP_BETTER, type FormattedGroup } from './reasonFormat.js';
import type { GateTestRef, GroupReason, PredictionReasons, RacePace, ReasonGroupId } from './types.js';

export interface ReasonHorseInput {
  features: { name: string; value: number }[]; // buildFeatures(input)
  input: ScoreEngineInput;
  gateTest: GateTestRef | null;
}

const EPS = 1e-9;
let warnedUnmapped = false;

export function buildRaceReasons(model: LinearModel, horses: ReasonHorseInput[], race: RacePace): PredictionReasons[] {
  const ids = REASON_GROUPS.map((g) => g.id);
  const n = horses.length;

  // 말별 묶음 contrib·포맷
  const contribs: Record<ReasonGroupId, number>[] = [];
  const fmts: Record<ReasonGroupId, FormattedGroup>[] = [];
  for (const h of horses) {
    const { byFeature } = featureContributions(model, h.features);
    const c = Object.fromEntries(ids.map((id) => [id, 0])) as Record<ReasonGroupId, number>;
    for (const [name, v] of byFeature) {
      const g = featureToReasonGroup(name);
      if (g === null) {
        if (!warnedUnmapped) { warnedUnmapped = true; console.warn(`[reasons] 묶음 매핑 없는 피처: ${name}`); }
        continue;
      }
      if (g === 'excluded') continue;
      c[g] += v;
    }
    contribs.push(c);
    const feats = new Map(h.features.map((f) => [f.name, f.value]));
    fmts.push(Object.fromEntries(ids.map((id) => [id, formatGroup(id, feats, h.input)])) as Record<ReasonGroupId, FormattedGroup>);
  }

  // 묶음별 평균·순위
  const mean = {} as Record<ReasonGroupId, number>;
  const meanHave = {} as Record<ReasonGroupId, number>; // 기록 있는 말끼리 평균
  const rank = {} as Record<ReasonGroupId, { rank: (number | null)[]; n: number }>;
  for (const id of ids) {
    mean[id] = n === 0 ? 0 : contribs.reduce((a, c) => a + c[id], 0) / n;
    const have = contribs.filter((_, i) => !fmts[i]![id].missing);
    meanHave[id] = have.length === 0 ? mean[id] : have.reduce((a, c) => a + c[id], 0) / have.length;
    const better = GROUP_BETTER[id];
    const keys = fmts.map((f) => (better === null ? null : f[id].sortKey));
    const valid = keys.filter((k): k is number => k !== null);
    rank[id] = {
      n: valid.length,
      rank: keys.map((k) => {
        if (k === null) return null;
        const ahead = valid.filter((o) => (better === 'high' ? o > k : o < k)).length;
        return ahead + 1;
      }),
    };
  }

  return horses.map((h, i) => {
    const groups = {} as Record<ReasonGroupId, GroupReason>;
    for (const id of ids) {
      const f = fmts[i]![id];
      // 기록 있는 말은 기록 있는 말끼리 비교한다. 기록 없는 말을 모델이 크게 깎아 전체 평균이 내려가면
      // "7두 중 6위인데 강점"처럼 순위와 반대로 보이기 때문(2026-12-05 사용자 결정). 기록 없는 말은 전체와 비교.
      const rel = contribs[i]![id] - (f.missing ? mean[id] : meanHave[id]);
      const r = rank[id].rank[i] ?? null;
      const fieldN = r === null ? null : rank[id].n;
      groups[id] = {
        contrib: contribs[i]![id],
        rel,
        dir: rel > EPS ? 'up' : rel < -EPS ? 'down' : 'flat',
        value: f.value,
        missing: f.missing,
        field_rank: r,
        field_n: fieldN,
        text: r === null ? f.text : `${f.text} (${fieldN}두 중 ${r}위)`,
      };
    }
    return { v: 1, groups, ref: { gate_test: h.gateTest }, race };
  });
}
