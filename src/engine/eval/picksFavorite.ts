// src/engine/eval/picksFavorite.ts
/**
 * W-007 진단 — 선별 표시마(강추·주목)를 "경주 전에 알 수 있는 인기 대용값"으로 나눠
 * 인기 1위가 아닐 때의 적중률 하락이 경주 전에도 보이는지 본다. I/O 없음.
 *
 * 최종 인기 1위(win_odds 최저)는 결과 API에서만 오므로 **검증용 라벨**로만 쓴다.
 * 사전등록: TODO.md W-007 (2026-12-05).
 */
export type PopBucket = '기록 없음' | '0' | '중간' | '0.6+';

export interface FavHorse {
  pthrNo: number;
  winOdds: number | null;       // 사후 확정 단승 배당 — 검증 라벨용
  recentPopTop2: number | null; // 최근 5전 인기 1~2위 비율(경주 전)
  ratingRel: number | null;     // 경주 내 레이팅 상대 위치, 1 = 최고(경주 전)
}

export interface FavAnnotation {
  isFinalFav: boolean | null;   // 최종 인기 1위(동점 포함). 유효 배당 없으면 null
  ratingTop: boolean | null;    // 레이팅 1위. 레이팅 없으면 null
  expectedFav: boolean | null;  // 최근 인기 비율이 경주 최댓값(>0, 동점 포함). 기록 없으면 null
  popBucket: PopBucket;
}

export function popBucket(v: number | null): PopBucket {
  if (v == null || !Number.isFinite(v)) return '기록 없음';
  if (v <= 0) return '0';
  return v < 0.6 ? '중간' : '0.6+';
}

export function annotateRace(horses: FavHorse[]): Map<number, FavAnnotation> {
  const validOdds = horses.filter((x) => x.winOdds != null && x.winOdds > 0).map((x) => x.winOdds as number);
  const minOdds = validOdds.length ? Math.min(...validOdds) : null;
  const pops = horses.filter((x) => x.recentPopTop2 != null).map((x) => x.recentPopTop2 as number);
  const maxPop = pops.length ? Math.max(...pops) : null;

  const out = new Map<number, FavAnnotation>();
  for (const x of horses) {
    const oddsOk = x.winOdds != null && x.winOdds > 0;
    out.set(x.pthrNo, {
      isFinalFav: minOdds == null || !oddsOk ? null : x.winOdds === minOdds,
      ratingTop: x.ratingRel == null ? null : x.ratingRel >= 1 - 1e-9,
      expectedFav: x.recentPopTop2 == null ? null : maxPop != null && maxPop > 0 && x.recentPopTop2 === maxPop,
      popBucket: popBucket(x.recentPopTop2),
    });
  }
  return out;
}

export interface PickRow {
  tier: 'strong' | 'watch';
  placeHit: boolean; // 3착 안(연승)
  ann: FavAnnotation;
}

export interface SliceStat {
  proxy: '최근인기' | '레이팅1위' | '예상인기1위';
  bucket: string;
  tier: 'strong' | 'watch';
  n: number;
  favRate: number;   // 인기 판정 가능한 행 중 실제 최종 인기 1위 비율 (없으면 NaN)
  placeRate: number; // 연승 적중률
  notFav: boolean;   // "인기 아닐 것" 쪽 묶음인가(판정 대상)
}

const yn = (v: boolean | null, none: string): string => (v == null ? none : v ? '예' : '아니오');

/** 대용값별 묶음 규칙. 맨 위(인기 쪽) 묶음만 notFav=false. */
const PROXIES: { proxy: SliceStat['proxy']; order: string[]; top: string; key: (a: FavAnnotation) => string }[] = [
  { proxy: '최근인기', order: ['0.6+', '중간', '0', '기록 없음'], top: '0.6+', key: (a) => a.popBucket },
  { proxy: '레이팅1위', order: ['예', '아니오', '레이팅 없음'], top: '예', key: (a) => yn(a.ratingTop, '레이팅 없음') },
  { proxy: '예상인기1위', order: ['예', '아니오', '판단 불가'], top: '예', key: (a) => yn(a.expectedFav, '판단 불가') },
];

export function sliceProxies(rows: PickRow[]): SliceStat[] {
  const out: SliceStat[] = [];
  for (const p of PROXIES) {
    for (const tier of ['strong', 'watch'] as const) {
      for (const bucket of p.order) {
        const sel = rows.filter((r) => r.tier === tier && p.key(r.ann) === bucket);
        if (!sel.length) continue;
        const judged = sel.filter((r) => r.ann.isFinalFav != null);
        out.push({
          proxy: p.proxy, bucket, tier, n: sel.length,
          favRate: judged.length ? judged.filter((r) => r.ann.isFinalFav).length / judged.length : NaN,
          placeRate: sel.filter((r) => r.placeHit).length / sel.length,
          notFav: bucket !== p.top,
        });
      }
    }
  }
  return out;
}

/** 사전등록 판정: 인기 아닐 것 묶음 중 n ≥ minN 이고 목표 − placeRate ≥ gap 인 것. */
export function judgeReproduced(
  stats: SliceStat[],
  targets: { strong: number; watch: number },
  minN = 100,
  gap = 0.10,
): SliceStat[] {
  return stats.filter((s) => s.notFav && s.n >= minN && targets[s.tier] - s.placeRate >= gap - 1e-9);
}
