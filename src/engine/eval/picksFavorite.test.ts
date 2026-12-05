import { describe, it, expect } from 'vitest';
import {
  annotateRace, popBucket, sliceProxies, judgeReproduced,
  type FavHorse, type PickRow, type FavAnnotation, type SliceStat,
} from './picksFavorite.js';

const h = (pthrNo: number, winOdds: number | null, recentPopTop2: number | null, ratingRel: number | null): FavHorse =>
  ({ pthrNo, winOdds, recentPopTop2, ratingRel });

describe('popBucket', () => {
  it('기록 없음 / 0 / 중간 / 0.6+ 로 나눈다', () => {
    expect(popBucket(null)).toBe('기록 없음');
    expect(popBucket(0)).toBe('0');
    expect(popBucket(0.2)).toBe('중간');
    expect(popBucket(1 / 3)).toBe('중간');
    expect(popBucket(0.59)).toBe('중간');
    expect(popBucket(0.6)).toBe('0.6+');
    expect(popBucket(1)).toBe('0.6+');
  });
});

describe('annotateRace', () => {
  it('최종 인기 1위 = 유효 배당 최저(동점 포함), 배당 없으면 null', () => {
    const a = annotateRace([h(1, 2.1, null, null), h(2, 2.1, null, null), h(3, 5, null, null), h(4, null, null, null)]);
    expect(a.get(1)!.isFinalFav).toBe(true);
    expect(a.get(2)!.isFinalFav).toBe(true);
    expect(a.get(3)!.isFinalFav).toBe(false);
    expect(a.get(4)!.isFinalFav).toBeNull();
  });

  it('배당 0 이하는 무효로 본다', () => {
    const a = annotateRace([h(1, 0, null, null), h(2, 3, null, null)]);
    expect(a.get(1)!.isFinalFav).toBeNull();
    expect(a.get(2)!.isFinalFav).toBe(true);
  });

  it('레이팅 1위 = rating_rel 1, 값 없으면 null', () => {
    const a = annotateRace([h(1, 2, null, 1), h(2, 3, null, 0.5), h(3, 4, null, null)]);
    expect(a.get(1)!.ratingTop).toBe(true);
    expect(a.get(2)!.ratingTop).toBe(false);
    expect(a.get(3)!.ratingTop).toBeNull();
  });

  it('예상 인기 1위 = 최근 인기 비율이 경주 최댓값이고 0 초과(동점 포함), 기록 없으면 null', () => {
    const a = annotateRace([h(1, 2, 0.6, null), h(2, 3, 0.6, null), h(3, 4, 0.2, null), h(4, 5, null, null)]);
    expect(a.get(1)!.expectedFav).toBe(true);
    expect(a.get(2)!.expectedFav).toBe(true);
    expect(a.get(3)!.expectedFav).toBe(false);
    expect(a.get(4)!.expectedFav).toBeNull();
  });

  it('최근 인기 최댓값이 0이면 아무도 예상 인기 1위가 아니다', () => {
    const a = annotateRace([h(1, 2, 0, null), h(2, 3, 0, null)]);
    expect(a.get(1)!.expectedFav).toBe(false);
    expect(a.get(2)!.expectedFav).toBe(false);
  });

  it('popBucket을 함께 채운다', () => {
    const a = annotateRace([h(1, 2, 0.8, null), h(2, 3, null, null)]);
    expect(a.get(1)!.popBucket).toBe('0.6+');
    expect(a.get(2)!.popBucket).toBe('기록 없음');
  });
});

const ann = (o: Partial<FavAnnotation>): FavAnnotation =>
  ({ isFinalFav: false, ratingTop: false, expectedFav: false, popBucket: '0', ...o });
const row = (tier: 'strong' | 'watch', placeHit: boolean, o: Partial<FavAnnotation>): PickRow =>
  ({ tier, placeHit, ann: ann(o) });

describe('sliceProxies', () => {
  it('대용값·묶음·티어별로 건수·인기1위 비율·연승 적중률을 낸다', () => {
    const rows = [
      row('watch', true, { popBucket: '0.6+', isFinalFav: true }),
      row('watch', false, { popBucket: '0.6+', isFinalFav: false }),
      row('watch', true, { popBucket: '0', isFinalFav: null }),
      row('strong', true, { popBucket: '0' }),
    ];
    const s = sliceProxies(rows);
    const w06 = s.find((x) => x.proxy === '최근인기' && x.bucket === '0.6+' && x.tier === 'watch')!;
    expect(w06.n).toBe(2);
    expect(w06.placeRate).toBeCloseTo(0.5);
    expect(w06.favRate).toBeCloseTo(0.5);
    const w0 = s.find((x) => x.proxy === '최근인기' && x.bucket === '0' && x.tier === 'watch')!;
    expect(w0.n).toBe(1);
    expect(w0.favRate).toBeNaN(); // 인기 판정 가능한 행이 없음
    expect(s.find((x) => x.proxy === '최근인기' && x.bucket === '0' && x.tier === 'strong')!.n).toBe(1);
  });

  it('레이팅1위·예상인기1위는 예/아니오/없음 묶음을 쓴다', () => {
    const rows = [
      row('watch', true, { ratingTop: true, expectedFav: null }),
      row('watch', true, { ratingTop: null, expectedFav: false }),
    ];
    const s = sliceProxies(rows);
    expect(s.find((x) => x.proxy === '레이팅1위' && x.bucket === '예')!.n).toBe(1);
    expect(s.find((x) => x.proxy === '레이팅1위' && x.bucket === '레이팅 없음')!.n).toBe(1);
    expect(s.find((x) => x.proxy === '예상인기1위' && x.bucket === '판단 불가')!.n).toBe(1);
    expect(s.find((x) => x.proxy === '예상인기1위' && x.bucket === '아니오')!.n).toBe(1);
  });
});

describe('judgeReproduced', () => {
  const targets = { strong: 0.72, watch: 0.67 };
  const stat = (o: Partial<SliceStat>): SliceStat =>
    ({ proxy: '최근인기', bucket: '0', tier: 'watch', n: 100, favRate: 0.1, placeRate: 0.56, notFav: true, ...o });

  it('인기 아닐 것 묶음이 n≥100이고 목표보다 10%p 이상 낮으면 재현', () => {
    expect(judgeReproduced([stat({ placeRate: 0.57 })], targets)).toHaveLength(1); // 0.67-0.57 = 0.10
    expect(judgeReproduced([stat({ placeRate: 0.58 })], targets)).toHaveLength(0);
  });

  it('n<100이면 재현으로 치지 않는다', () => {
    expect(judgeReproduced([stat({ n: 99, placeRate: 0.3 })], targets)).toHaveLength(0);
  });

  it('인기 쪽 묶음(notFav=false)은 판정 대상이 아니다', () => {
    expect(judgeReproduced([stat({ notFav: false, placeRate: 0.3 })], targets)).toHaveLength(0);
  });

  it('강추는 강추 목표로 본다', () => {
    expect(judgeReproduced([stat({ tier: 'strong', placeRate: 0.62 })], targets)).toHaveLength(1);
    expect(judgeReproduced([stat({ tier: 'strong', placeRate: 0.63 })], targets)).toHaveLength(0);
  });
});
