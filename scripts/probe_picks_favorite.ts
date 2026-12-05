// scripts/probe_picks_favorite.ts
/**
 * W-007 진단 — 강추·주목 표시마를 경주 전 인기 대용값으로 나눠, 인기 1위가 아닐 때의
 * 적중률 하락이 경주 전에도 가려지는지 본다. 사전등록: TODO.md W-007 (2026-12-05).
 * 로컬 DuckDB 미러만 사용(DB 0회). 모델·화면 무변경.
 *
 * 실행: npm run probe:picks-fav [-- --from 20240501 --to 20261231]
 */
import { readFileSync } from 'node:fs';
import { getLocalDb } from '../src/db/localDb.js';
import { collectRaces } from '../src/engine/eval/collect.js';
import { isLivePrediction } from '../src/utils/syncHealth.js';
import { classifyTier } from '../src/engine/eval/selectivePicks.js';
import {
  annotateRace, sliceProxies, judgeReproduced, type FavAnnotation, type PickRow, type SliceStat,
} from '../src/engine/eval/picksFavorite.js';
import type { HorseRecord } from '../src/engine/eval/types.js';

const args = process.argv.slice(2);
const arg = (k: string) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
const from = Number(arg('--from') ?? 20240501);
const to = Number(arg('--to') ?? 20991231);

const cfg = JSON.parse(readFileSync('client/src/config/selective_picks.json', 'utf8'));
const STRONG = cfg.tiers.strong.minProb as number;
const WATCH = cfg.tiers.watch.minProb as number;
const TARGETS = { strong: cfg.tiers.strong.targetHit as number, watch: cfg.tiers.watch.targetHit as number };

const feat = (h: HorseRecord, name: string): number | null => {
  const v = h.features.find((f) => f.name === name)?.value;
  return v == null || !Number.isFinite(v) ? null : v;
};
const pct = (v: number) => (Number.isFinite(v) ? `${(v * 100).toFixed(1)}%` : '  -  ').padStart(6);
const key = (d: number, m: number, r: number, name: string) => `${d}-${m}-${r}-${name}`;

interface Pred { race_date: number; meet: number; rc_no: number; hr_name: string; p_top3: number; actual_ord: number; created_at: string | null }

function printTable(title: string, stats: SliceStat[]): void {
  console.log(`\n── ${title} ──`);
  console.log('대용값       묶음          티어  |   건수 | 실제 인기1위 | 연승 적중 | 목표 대비');
  for (const s of stats) {
    const gap = s.placeRate - TARGETS[s.tier];
    console.log(
      `${s.proxy.padEnd(10)} ${s.bucket.padEnd(12)} ${(s.tier === 'strong' ? '강추' : '주목')}  | ${String(s.n).padStart(6)} | ` +
      `${pct(s.favRate).padStart(12)} | ${pct(s.placeRate).padStart(9)} | ${(gap >= 0 ? '+' : '') + (gap * 100).toFixed(1)}%p`,
    );
  }
}

async function main(): Promise<void> {
  const db = await getLocalDb();

  const { data, error } = await db.from('predictions')
    .select('race_date, meet, rc_no, hr_name, p_top3, actual_ord, created_at')
    .gte('race_date', from).lte('race_date', to)
    .not('actual_ord', 'is', null).not('p_top3', 'is', null).gte('p_top3', WATCH);
  if (error) throw error;
  // predictions엔 과거 중복 행(같은 경주·말 2~5행)이 있다 — 경주·말당 가장 최근 생성 1행만 남긴다
  const latest = new Map<string, Pred>();
  for (const p of (data ?? []) as Pred[]) {
    const k = key(p.race_date, p.meet, p.rc_no, p.hr_name);
    const cur = latest.get(k);
    if (!cur || String(p.created_at ?? '') > String(cur.created_at ?? '')) latest.set(k, p);
  }
  const preds = [...latest.values()];
  const dup = (data ?? []).length - preds.length;
  if (dup) console.log(`⚠️ 중복 행 ${dup}건 제거 (경주·말당 최신 1행)`);
  console.log(`표시마(p_top3 ≥ ${WATCH}) ${preds.length}건 · ${from}~${to} · 강추 ≥ ${STRONG} · 목표 강추 ${pct(TARGETS.strong)} 주목 ${pct(TARGETS.watch)}`);
  // 주목 목표는 "문턱 이상 전체(강추 포함)" 기준이라 주목 단독 묶음엔 엄격하다(단독 실측 ~63%). config.targetBasis 참고.
  console.log('ℹ️ 주목 목표는 강추+주목 합계 기준 — 주목 단독 묶음의 "목표 대비"는 엄격하게 나온다 (단독 실측 ~63%)');
  if (!preds.length) return;

  const minDate = Math.min(...preds.map((p) => p.race_date));
  const maxDate = Math.max(...preds.map((p) => p.race_date));
  console.log(`경주 수집 중 (${minDate}~${maxDate}) …`);
  const races = await collectRaces(db, minDate, maxDate);

  const annMap = new Map<string, FavAnnotation>();
  for (const race of races) {
    const a = annotateRace(race.horses.map((h) => ({
      pthrNo: h.pthrNo, winOdds: h.winOdds,
      recentPopTop2: feat(h, 'recent_pop_top2'), ratingRel: feat(h, 'rating_rel'),
    })));
    // predictions는 말 이름(hr_name)으로 식별 — 출전번호 → 이름으로 옮겨 담는다
    for (const h of race.horses) {
      const v = a.get(h.pthrNo);
      if (v) annMap.set(key(race.raceDate, race.meet, race.rcNo, h.hrName), v);
    }
  }

  const all: PickRow[] = [];
  const live: PickRow[] = [];
  let unmatched = 0;
  for (const p of preds) {
    const ann = annMap.get(key(p.race_date, p.meet, p.rc_no, p.hr_name));
    const tier = classifyTier(p.p_top3, STRONG, WATCH);
    if (!ann || !tier) { unmatched++; continue; }
    const row: PickRow = { tier, placeHit: p.actual_ord >= 1 && p.actual_ord <= 3, ann };
    all.push(row);
    if (isLivePrediction(p.created_at, p.race_date)) live.push(row);
  }
  console.log(`연결 ${all.length}건 (경주 미수집 등 제외 ${unmatched}) · 라이브 ${live.length}건`);

  // 기준점: 처음 발견 때와 같은 "최종 인기 1위 일치/아님" (사후 라벨)
  for (const tier of ['strong', 'watch'] as const) {
    const t = all.filter((r) => r.tier === tier && r.ann.isFinalFav != null);
    const fav = t.filter((r) => r.ann.isFinalFav), non = t.filter((r) => !r.ann.isFinalFav);
    const rate = (x: PickRow[]) => (x.length ? x.filter((r) => r.placeHit).length / x.length : NaN);
    console.log(`  [사후 기준점] ${tier === 'strong' ? '강추' : '주목'}: 인기1위 ${pct(rate(fav))} (n=${fav.length}) · 인기1위 아님 ${pct(rate(non))} (n=${non.length})`);
  }

  const stats = sliceProxies(all);
  printTable('전체 (대부분 in-sample — 묶음 간 차이로만 해석)', stats);
  printTable('라이브만 (참고, 표본 작음)', sliceProxies(live));

  const hits = judgeReproduced(stats, TARGETS);
  console.log('\n── 사전등록 판정 (전체 기준: "인기 아닐 것" 묶음 n≥100 & 목표 −10%p 이상) ──');
  if (!hits.length) console.log('  재현 안 됨 — 경주 전 대용값으로 가려지는 미달 묶음 없음');
  for (const s of hits) {
    console.log(`  재현됨: ${s.proxy} = ${s.bucket} · ${s.tier === 'strong' ? '강추' : '주목'} · n=${s.n} · 연승 ${pct(s.placeRate)} (목표 ${pct(TARGETS[s.tier])})`);
  }
}

main().catch((e) => { console.error('💥', e); process.exit(1); });
