/**
 * React Query 훅 - Supabase 데이터 페칭
 */
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  supabase,
  getTodayRaceDate,
  type Race,
  type RaceEntry,
  type Prediction,
  type TrainingLog,
  type JockeyStat,
  type HorseSectionalAbility,
  type HorseRunningStyleByDistance,
  type RaceSectionalStats,
  type Horse,
  type GradeDistStat,
  type ComboDividend,
  type RaceComment,
} from './supabase';
import { pickConfig } from './selectivePicks';
import { meetGroup, jockeyStatsMeet } from './meets';
import { weekRange } from './week';
import { dedupeRows, type LabRow } from './labMetrics';

/**
 * 특정 날짜의 모든 경주 (서울 + 부산경남)
 */
export function useRacesByDate(rcDate: number) {
  return useQuery({
    queryKey: ['races', rcDate],
    queryFn: async (): Promise<Race[]> => {
      const { data, error } = await supabase
        .from('races')
        .select('*')
        .eq('race_date', rcDate)
        .order('meet')
        .order('rc_no');

      if (error) throw error;
      return data ?? [];
    },
    staleTime: 5 * 60 * 1000, // 5분
  });
}

/**
 * 특정 경주의 출전마들 (race_entries 기반 — 사전/사후 통합)
 */
export function useHorsesByRace(rcDate: number, meet: number, rcNo: number) {
  return useQuery({
    queryKey: ['horses', rcDate, meet, rcNo],
    queryFn: async (): Promise<RaceEntry[]> => {
      const { data, error } = await supabase
        .from('race_entries')
        .select('*')
        .eq('race_date', rcDate)
        .eq('meet', meet)
        .eq('rc_no', rcNo)
        .order('pthr_no');

      if (error) throw error;
      return data ?? [];
    },
    enabled: !!rcDate && !!meet && !!rcNo,
    staleTime: 5 * 60 * 1000,
  });
}

/**
 * 한 말의 과거 5경주 이력 (결과 있는 것만)
 */
export function useHorseHistory(hrName: string, beforeDate: number, limit = 5) {
  return useQuery({
    queryKey: ['horse-history', hrName, beforeDate, limit],
    queryFn: async (): Promise<RaceEntry[]> => {
      const { data, error } = await supabase
        .from('race_entries')
        .select('*')
        .eq('hr_name', hrName)
        .lt('race_date', beforeDate)
        .not('ord', 'is', null)
        .order('race_date', { ascending: false })
        .limit(limit);

      if (error) throw error;
      return data ?? [];
    },
    enabled: !!hrName,
    staleTime: 60 * 60 * 1000,
  });
}

/**
 * 가장 최근 가중치 (weight_history)
 */
export function useLatestWeights() {
  return useQuery({
    queryKey: ['weights', 'latest'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('weight_history')
        .select('*')
        .order('applied_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (error) throw error;
      return data;
    },
    staleTime: 60 * 60 * 1000,
  });
}

/**
 * 현재 활성 모델 버전 (라이브 예측이 실제로 쓰는 가중치)
 */
export function useActiveModelVersion() {
  return useQuery({
    queryKey: ['active-model-version'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('model_versions')
        .select('id, label, weights, source')
        .eq('is_active', true)
        .maybeSingle();
      if (error) throw error;
      return data as {
        id: number;
        label: string;
        weights: Record<string, number>;
        source: string;
      } | null;
    },
    staleTime: 60 * 60 * 1000,
  });
}

export interface ModelVersion {
  id: number;
  label: string;
  weights: Record<string, number>;
  source: string;
  is_active: boolean;
  notes: string | null;
  created_at: string;
}

/**
 * 모든 모델 버전 (버전 비교 화면용)
 */
export function useModelVersions() {
  return useQuery({
    queryKey: ['model-versions'],
    queryFn: async (): Promise<ModelVersion[]> => {
      const { data, error } = await supabase
        .from('model_versions')
        .select('id, label, weights, source, is_active, notes, created_at')
        .order('id');
      if (error) throw error;
      return (data ?? []) as ModelVersion[];
    },
    staleTime: 60 * 60 * 1000,
  });
}

/**
 * 사용자 설정 (인사이트 지표 등)
 */
export function useUserSettings() {
  return useQuery({
    queryKey: ['user-settings'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('user_settings')
        .select('*')
        .eq('id', 1)
        .single();

      if (error) throw error;
      return data;
    },
    staleTime: 10 * 60 * 1000,
  });
}

/**
 * 특정 경주의 예측 결과 (Score Engine 사전 계산)
 */
export function usePredictionsByRace(rcDate: number, meet: number, rcNo: number) {
  return useQuery({
    queryKey: ['predictions', rcDate, meet, rcNo],
    queryFn: async (): Promise<Prediction[]> => {
      const { data, error } = await supabase
        .from('predictions')
        .select('*')
        .eq('race_date', rcDate)
        .eq('meet', meet)
        .eq('rc_no', rcNo)
        .order('predicted_rank');

      if (error) throw error;
      return data ?? [];
    },
    enabled: !!rcDate && !!meet && !!rcNo,
    staleTime: 10 * 60 * 1000,
  });
}

/**
 * 특정 날짜의 모든 경주 예측 (대시보드 미리보기용 - 부분 컬럼).
 * 예측 상위 5위까지 — 대시보드가 PC에서 TOP5, 모바일에서 TOP3를 보여준다.
 */
export type PredictionPreview = Pick<
  Prediction,
  'race_date' | 'meet' | 'rc_no' | 'hr_name' | 'total_score' | 'predicted_rank' | 'actual_ord'
>;

export function usePredictionsByDate(rcDate: number) {
  return useQuery({
    queryKey: ['predictions-by-date', rcDate],
    queryFn: async (): Promise<PredictionPreview[]> => {
      const { data, error } = await supabase
        .from('predictions')
        .select('race_date, meet, rc_no, hr_name, total_score, predicted_rank, actual_ord')
        .eq('race_date', rcDate)
        .lte('predicted_rank', 5)
        .order('meet')
        .order('rc_no')
        .order('predicted_rank');

      if (error) throw error;
      return data ?? [];
    },
    enabled: !!rcDate,
    staleTime: 10 * 60 * 1000,
  });
}

/**
 * 이번 주(월~일) 강추 후보 — 주간 강추 화면용.
 * 스펙: docs/superpowers/specs/2026-07-17-weekly-picks-design.md §3
 */
export function useWeeklyPicks(anchorDate: number = getTodayRaceDate()) {
  const { from, to } = weekRange(anchorDate);
  return useQuery({
    queryKey: ['weekly-picks', from],
    queryFn: async (): Promise<Prediction[]> => {
      const { data, error } = await supabase
        .from('predictions')
        // reasons(말당 수 KB)는 주간 목록에 불필요 — egress 방어로 제외
        .select('race_date, meet, rc_no, hr_name, total_score, predicted_rank, item_scores, actual_ord, p_win, p_top3')
        .gte('race_date', from)
        .lte('race_date', to)
        .not('p_top3', 'is', null)
        .order('race_date')
        .order('meet')
        .order('rc_no');
      if (error) throw error;
      return (data ?? []) as Prediction[];
    },
    staleTime: 10 * 60 * 1000,
  });
}

// ============================================
// 통계 페이지용 hooks
// ============================================

/**
 * 월별 적중 집계. **이름이 아니라 규칙으로** 정의한다 — 영어 경마 용어(place=2착 안,
 * show=3착 안)를 한국어로 직역해 "연승=1~2위 / 복승=1~3위"라고 부르던 것이 KRA 정의와
 * 달랐다(TODO D-001). KRA 기준은 연승 = 1순위 3착 안, 복승 = 두 마리가 실제 1·2착.
 * 규칙은 `/lab`(labMetrics.raceHits)과 같게 맞춘다 — 두 화면이 같은 말을 써야 한다.
 */
type MonthlyHitRate = {
  month: string; // 'YYYY-MM'
  total: number; // 유효 경주 수
  win: number;   // 단승 — 1순위가 1착
  in2: number;   // 1순위가 2착 안 (대응하는 KRA 베팅 용어 없음 — 중립 표기)
  in3: number;   // 연승 — 1순위가 3착 안
  quinella: number; // 복승 — 1·2순위 두 마리 모두 2착 안 (순서 무관)
};

/**
 * 월별 적중률 추이
 *  - 모든 predictions 1위 vs actual_ord 비교 후 월 단위 group
 *  - period로 최근 N개월만 필터 (전체: null)
 */
export function useMonthlyHitRate(monthsBack: number | null = 12) {
  return useQuery({
    queryKey: ['monthly-hit-rate', monthsBack],
    queryFn: async (): Promise<MonthlyHitRate[]> => {
      // predictions 페이지네이션 fetch (1000 row limit 우회)
      const rows: { race_date: number; meet: number; rc_no: number; predicted_rank: number; actual_ord: number | null }[] = [];
      const PAGE = 1000;
      for (let off = 0; ; off += PAGE) {
        const { data, error } = await supabase
          .from('predictions')
          .select('race_date, meet, rc_no, predicted_rank, actual_ord')
          .order('race_date')
          .order('meet')
          .order('rc_no')
          .range(off, off + PAGE - 1);
        if (error) throw error;
        if (!data || data.length === 0) break;
        rows.push(...data);
        if (data.length < PAGE) break;
      }

      // race 단위 group
      const byRace = new Map<string, typeof rows>();
      for (const r of rows) {
        const k = `${r.race_date}-${r.meet}-${r.rc_no}`;
        if (!byRace.has(k)) byRace.set(k, []);
        byRace.get(k)!.push(r);
      }

      // 월 단위 적중률
      const byMonth = new Map<string, MonthlyHitRate>();
      for (const horses of byRace.values()) {
        const first = horses[0]!;
        const month = monthOf(first.race_date);
        const pred1 = horses.find((h) => h.predicted_rank === 1);
        if (!pred1 || pred1.actual_ord === null) continue;
        const pred2 = horses.find((h) => h.predicted_rank === 2);

        const m = byMonth.get(month) ?? { month, total: 0, win: 0, in2: 0, in3: 0, quinella: 0 };
        m.total++;
        if (pred1.actual_ord === 1) m.win++;
        if (pred1.actual_ord <= 2) m.in2++;
        if (pred1.actual_ord <= 3) m.in3++;
        // 복승: 예측 1·2순위가 실제 1·2착을 차지(순서 무관). 2순위 예측이 없거나
        // 착순이 없는 경주(취소·제외)는 적중이 아니다 — labMetrics.raceHits와 같은 규칙.
        if (pred2 && pred2.actual_ord != null && pred1.actual_ord <= 2 && pred2.actual_ord <= 2) {
          m.quinella++;
        }
        byMonth.set(month, m);
      }

      const sorted = [...byMonth.values()].sort((a, b) => a.month.localeCompare(b.month));
      if (monthsBack === null) return sorted;
      return sorted.slice(-monthsBack);
    },
    staleTime: 10 * 60 * 1000,
  });
}

export type SelectiveTierStat = {
  tier: 'strong' | 'watch';
  picks: number; placeHitRate: number; winHitRate: number; coverage: number;
};
export type SelectivePickAccuracy = {
  tiers: SelectiveTierStat[];
  baselinePlace: number; totalRaces: number;
};

/**
 * 선별 적중률 상시 추적 — 사후(actual_ord 존재) 예측을 config 임계값으로 티어 분류,
 * 티어별 연승/단승 적중률·커버리지 + 전체 베이스라인. classifyPick과 같은 config 사용.
 */
export function useSelectivePickAccuracy(monthsBack: number | null = 12) {
  return useQuery({
    queryKey: ['selective-pick-accuracy', monthsBack],
    queryFn: async (): Promise<SelectivePickAccuracy> => {
      const since = monthsBack != null ? dateMonthsAgo(monthsBack) : 0;
      const rows: { race_date: number; meet: number; rc_no: number; p_top3: number | null; actual_ord: number | null }[] = [];
      const PAGE = 1000;
      for (let off = 0; ; off += PAGE) {
        let qb = supabase
          .from('predictions')
          .select('race_date, meet, rc_no, p_top3, actual_ord')
          .not('actual_ord', 'is', null)
          .not('p_top3', 'is', null)
          .order('race_date').range(off, off + PAGE - 1);
        if (since) qb = qb.gte('race_date', since);
        const { data, error } = await qb;
        if (error) throw error;
        if (!data || data.length === 0) break;
        rows.push(...data);
        if (data.length < PAGE) break;
      }

      const sMin = pickConfig.tiers.strong.minProb;
      const wMin = pickConfig.tiers.watch.minProb;
      const key = (r: typeof rows[number]) => `${r.race_date}-${r.meet}-${r.rc_no}`;
      const allRaces = new Set(rows.map(key));
      const place = (r: typeof rows[number]) => r.actual_ord! >= 1 && r.actual_ord! <= 3;
      const win = (r: typeof rows[number]) => r.actual_ord === 1;
      const rate = (sel: typeof rows, p: (r: typeof rows[number]) => boolean) => (sel.length ? sel.filter(p).length / sel.length : 0);
      const isStrong = (r: typeof rows[number]) => sMin > 0 && r.p_top3! >= sMin;
      const strongSel = rows.filter(isStrong);
      const watchSel = rows.filter((r) => wMin > 0 && r.p_top3! >= wMin && !isStrong(r));
      const stat = (sel: typeof rows, tier: 'strong' | 'watch'): SelectiveTierStat => ({
        tier, picks: sel.length, placeHitRate: rate(sel, place), winHitRate: rate(sel, win),
        coverage: allRaces.size ? new Set(sel.map(key)).size / allRaces.size : 0,
      });
      return {
        tiers: [stat(strongSel, 'strong'), stat(watchSel, 'watch')],
        baselinePlace: rate(rows, place), totalRaces: allRaces.size,
      };
    },
    staleTime: 10 * 60 * 1000,
  });
}

/**
 * 가중치 학습 이력 (weight_history 시계열)
 */
export type WeightHistoryRow = {
  id: number;
  period_start: string; // YYYY-MM-DD
  period_end: string;
  race_count: number;
  weights: Record<string, number>;
  correlations: Record<string, number>;
  applied_at: string;
};

export function useWeightHistory(limit = 5) {
  return useQuery({
    queryKey: ['weight-history', limit],
    queryFn: async (): Promise<WeightHistoryRow[]> => {
      const { data, error } = await supabase
        .from('weight_history')
        .select('id, period_start, period_end, race_count, weights, correlations, applied_at')
        .order('applied_at', { ascending: false })
        .limit(limit);
      if (error) throw error;
      return (data ?? []) as WeightHistoryRow[];
    },
    staleTime: 30 * 60 * 1000,
  });
}

/**
 * 17개 항목 상관계수 (최근 학습 결과)
 *  - weight_history 가장 최근 row의 correlations 사용
 */
export function useLatestCorrelations() {
  return useQuery({
    queryKey: ['latest-correlations'],
    queryFn: async (): Promise<Record<string, number> | null> => {
      const { data, error } = await supabase
        .from('weight_history')
        .select('correlations')
        .order('applied_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw error;
      return (data?.correlations ?? null) as Record<string, number> | null;
    },
    staleTime: 30 * 60 * 1000,
  });
}

/**
 * 최근 경주별 적중 여부 (아카이브)
 */
export type ArchiveRow = {
  race_date: number;
  meet: number;
  rc_no: number;
  hit: boolean | null; // null = actual_ord 없음
  predicted_hr: string;
  actual_ord: number | null;
  total_score: number;
};

export function useRecentArchives(limit = 30) {
  return useQuery({
    queryKey: ['recent-archives', limit],
    queryFn: async (): Promise<ArchiveRow[]> => {
      // 최근 N race 가져오기 (predicted_rank=1만, 최신 경주순)
      const { data, error } = await supabase
        .from('predictions')
        .select('race_date, meet, rc_no, hr_name, actual_ord, total_score')
        .eq('predicted_rank', 1)
        .order('race_date', { ascending: false })
        .order('meet')
        .order('rc_no', { ascending: false })
        .limit(limit);
      if (error) throw error;
      return (data ?? []).map((r) => ({
        race_date: r.race_date,
        meet: r.meet,
        rc_no: r.rc_no,
        predicted_hr: r.hr_name,
        actual_ord: r.actual_ord,
        total_score: r.total_score,
        hit: r.actual_ord === null ? null : r.actual_ord === 1,
      }));
    },
    staleTime: 10 * 60 * 1000,
  });
}


/**
 * 특정 말의 최근 N일치 훈련 기록
 *
 * @param hrNo   말 번호 (예: "0050860")
 * @param daysBack 최근 며칠치 (기본 30)
 */
export function useHorseTraining(hrNo: string, daysBack = 30) {
  return useQuery({
    queryKey: ['horse-training', hrNo, daysBack],
    queryFn: async (): Promise<TrainingLog[]> => {
      const cutoff = getDateNDaysAgo(daysBack);
      const { data, error } = await supabase
        .from('training_logs')
        .select('*')
        .eq('hr_no', hrNo)
        .gte('train_date', cutoff)
        .order('train_date', { ascending: false })
        .order('part', { ascending: false });

      if (error) throw error;
      return data ?? [];
    },
    enabled: !!hrNo,
    staleTime: 30 * 60 * 1000, // 30분 캐시
  });
}

/**
 * 한 경주 출전마 전체의 최근 조교 기록 (예상지 일괄 조회용)
 * - hr_name 기준 조회 (사전 엔트리에 hr_no가 없을 수 있음)
 * - 말별 최신 기록 우선 (train_date desc, part desc)
 */
export function useTrainingBatchByNames(hrNames: string[], meet: number, daysBack = 30) {
  return useQuery({
    queryKey: ['training-batch-names', meet, hrNames.slice().sort().join(',')],
    queryFn: async (): Promise<Map<string, TrainingLog[]>> => {
      if (hrNames.length === 0) return new Map();
      const cutoff = getDateNDaysAgo(daysBack);
      const { data, error } = await supabase
        .from('training_logs')
        .select('*')
        .in('hr_name', hrNames)
        .eq('meet', meet)
        .gte('train_date', cutoff)
        .order('train_date', { ascending: false })
        .order('part', { ascending: false });
      if (error) throw error;
      const map = new Map<string, TrainingLog[]>();
      for (const r of data ?? []) {
        if (!r.hr_name) continue;
        const arr = map.get(r.hr_name) ?? [];
        arr.push(r);
        map.set(r.hr_name, arr);
      }
      return map;
    },
    enabled: hrNames.length > 0 && meet > 0,
    staleTime: 30 * 60 * 1000,
  });
}

/**
 * 기수 통산 성적 조회 (meet별로 여러 row 가능)
 *
 * @param jckyNo 기수 번호 (예: "051174")
 * @param meet 1=서울, 3=부산경남. 생략 시 양쪽 모두
 */
export function useJockeyStats(jckyNo: string, meet?: number) {
  return useQuery({
    queryKey: ['jockey-stats', jckyNo, meet],
    queryFn: async (): Promise<JockeyStat[]> => {
      let q = supabase.from('jockey_stats').select('*').eq('jcky_no', jckyNo);
      if (meet != null) q = q.eq('meet', meet);
      const { data, error } = await q;
      if (error) throw error;
      return data ?? [];
    },
    enabled: !!jckyNo,
    staleTime: 24 * 60 * 60 * 1000, // 기수 성적은 하루 캐시
  });
}

// ============================================
// 구간기록 분석 view (007 마이그레이션)
// ============================================

/**
 * 마별 통산 구간 능력치 조회 (horse_sectional_ability view)
 *  - best_last_600m: 막판 추격력 (작을수록 빠름)
 *  - best_s1f:       출발 가속력 (작을수록 빠름)
 *  - surge_score:    양수=추격형, 음수=선행형
 *  - avg_ord:        평균 착순 (참고)
 */
export function useHorseSectionalAbility(hrName: string) {
  return useQuery({
    queryKey: ['horse-sectional-ability', hrName],
    queryFn: async (): Promise<HorseSectionalAbility | null> => {
      const { data, error } = await supabase
        .from('horse_sectional_ability')
        .select('*')
        .eq('hr_name', hrName)
        .maybeSingle();
      if (error) throw error;
      return data ?? null;
    },
    enabled: !!hrName,
    staleTime: 60 * 60 * 1000, // 1시간 캐시
  });
}

/**
 * 한 경주 출전마 전체의 구간 능력치 (펼침 영역에서 출전마 비교용)
 */
export function useHorseSectionalAbilityByNames(hrNames: string[]) {
  return useQuery({
    queryKey: ['horse-sectional-ability-batch', hrNames.slice().sort().join(',')],
    queryFn: async (): Promise<HorseSectionalAbility[]> => {
      if (hrNames.length === 0) return [];
      const { data, error } = await supabase
        .from('horse_sectional_ability')
        .select('*')
        .in('hr_name', hrNames);
      if (error) throw error;
      return data ?? [];
    },
    enabled: hrNames.length > 0,
    staleTime: 60 * 60 * 1000,
  });
}

/**
 * 날짜 범위 출전마 명단 (주간 강추 페이스 배지용).
 * 픽 0건이면 from/to null → 쿼리 스킵.
 * 1000행 페이지네이션 fetch (공휴일 등 바쁜 주 경주 누락 방어).
 */
export function useRaceEntryNamesByRange(from: number | null, to: number | null) {
  return useQuery({
    queryKey: ['race-entry-names-range', from, to],
    queryFn: async (): Promise<Array<{ race_date: number; meet: number; rc_no: number; hr_name: string; pthr_no: number }>> => {
      const rows: Array<{ race_date: number; meet: number; rc_no: number; hr_name: string; pthr_no: number }> = [];
      const PAGE = 1000;
      for (let off = 0; ; off += PAGE) {
        const { data, error } = await supabase
          .from('race_entries')
          .select('race_date, meet, rc_no, hr_name, pthr_no')
          .gte('race_date', from!)
          .lte('race_date', to!)
          .order('race_date')
          .order('meet')
          .order('rc_no')
          .order('hr_name')
          .range(off, off + PAGE - 1);
        if (error) throw error;
        if (!data || data.length === 0) break;
        rows.push(...data);
        if (data.length < PAGE) break;
      }
      return rows;
    },
    enabled: from != null && to != null,
    staleTime: 10 * 60 * 1000,
  });
}

/**
 * 이번 주(월~일) 경주별 초반 페이스 실측 — 지난 경주 배지의 실측 표시용.
 * race_sectional_stats에서 avg_s1f·rc_dist만. 지난 경주 없으면 from/to=null로 스킵.
 */
export function useRaceSectionalStatsByRange(from: number | null, to: number | null) {
  return useQuery({
    queryKey: ['race-sectional-range', from, to],
    queryFn: async (): Promise<Array<{ race_date: number; meet: number; rc_no: number; rc_dist: number | null; avg_s1f: number | null }>> => {
      const rows: Array<{ race_date: number; meet: number; rc_no: number; rc_dist: number | null; avg_s1f: number | null }> = [];
      const PAGE = 1000;
      for (let off = 0; ; off += PAGE) {
        const { data, error } = await supabase
          .from('race_sectional_stats')
          .select('race_date, meet, rc_no, rc_dist, avg_s1f')
          .gte('race_date', from!)
          .lte('race_date', to!)
          .order('race_date')
          .order('meet')
          .order('rc_no')
          .range(off, off + PAGE - 1);
        if (error) throw error;
        if (!data || data.length === 0) break;
        rows.push(...data);
        if (data.length < PAGE) break;
      }
      return rows;
    },
    enabled: from != null && to != null,
    staleTime: 10 * 60 * 1000,
  });
}

/**
 * 거리 카테고리별 마별 주행 성향 (horse_running_style_by_distance view)
 *  - 한 말이 short/middle/long 거리에서 다른 ratio 보일 수 있음
 *  - 펼침 영역 "거리별 성향" 표시용
 */
export function useHorseRunningStyleByDistance(hrName: string) {
  return useQuery({
    queryKey: ['horse-running-style-by-distance', hrName],
    queryFn: async (): Promise<HorseRunningStyleByDistance[]> => {
      const { data, error } = await supabase
        .from('horse_running_style_by_distance')
        .select('*')
        .eq('hr_name', hrName);
      if (error) throw error;
      return (data ?? []) as HorseRunningStyleByDistance[];
    },
    enabled: !!hrName,
    staleTime: 60 * 60 * 1000,
  });
}

/**
 * 경주별 페이스 표준 통계 (race_sectional_stats view)
 *  - "그 경주가 빠른 페이스였는지" 판단
 *  - best_last_600m=그 경주의 막판 600m 최단 / avg=평균
 */
export function useRaceSectionalStats(rcDate: number, meet: number, rcNo: number) {
  return useQuery({
    queryKey: ['race-sectional-stats', rcDate, meet, rcNo],
    queryFn: async (): Promise<RaceSectionalStats | null> => {
      const { data, error } = await supabase
        .from('race_sectional_stats')
        .select('*')
        .eq('race_date', rcDate)
        .eq('meet', meet)
        .eq('rc_no', rcNo)
        .maybeSingle();
      if (error) throw error;
      return data ?? null;
    },
    enabled: !!rcDate && !!meet && !!rcNo,
    staleTime: 10 * 60 * 1000,
  });
}

/**
 * 말의 혈통·메타 정보 (horses 테이블)
 */
export function useHorseInfo(hrNo: string) {
  return useQuery({
    queryKey: ['horse-info', hrNo],
    queryFn: async (): Promise<Horse | null> => {
      const { data, error } = await supabase
        .from('horses')
        .select('*')
        .eq('hr_no', hrNo)
        .maybeSingle();
      if (error) throw error;
      return data ?? null;
    },
    enabled: !!hrNo,
    staleTime: 24 * 60 * 60 * 1000, // 정적 정보는 하루 캐시
  });
}

/**
 * N일 전 날짜를 YYYYMMDD 숫자로 반환
 */
function getDateNDaysAgo(days: number): number {
  const d = new Date();
  d.setDate(d.getDate() - days);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return parseInt(`${y}${m}${day}`, 10);
}

function monthOf(rcDate: number): string {
  const y = Math.floor(rcDate / 10000);
  const m = Math.floor((rcDate % 10000) / 100);
  return `${y}-${String(m).padStart(2, '0')}`;
}

function dateMonthsAgo(monthsBack: number): number {
  const d = new Date();
  d.setMonth(d.getMonth() - monthsBack);
  return d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate();
}

// ============================================
// 예상지 전용 배치 훅
// ============================================

/**
 * 조교사 통산 성적 배치 조회 (race_entries 직접 집계, 최근 2년)
 * trainer_stats 테이블 없음 — race_entries에서 on-demand 집계
 */
export function useTrainerStatsBatch(trainerNames: string[]) {
  return useQuery({
    queryKey: ['trainer-stats-batch', trainerNames.slice().sort().join(',')],
    queryFn: async (): Promise<Map<string, { total: number; wins: number }>> => {
      if (trainerNames.length === 0) return new Map();
      const cutoff = getDateNDaysAgo(730);
      const { data, error } = await supabase
        .from('race_entries')
        .select('trar_nm, ord')
        .in('trar_nm', trainerNames)
        .gte('race_date', cutoff)
        .not('ord', 'is', null);
      if (error) throw error;
      const map = new Map<string, { total: number; wins: number }>();
      for (const r of data ?? []) {
        if (!r.trar_nm) continue;
        const s = map.get(r.trar_nm) ?? { total: 0, wins: 0 };
        s.total++;
        if (r.ord === 1) s.wins++;
        map.set(r.trar_nm, s);
      }
      return map;
    },
    enabled: trainerNames.length > 0,
    staleTime: 24 * 60 * 60 * 1000,
  });
}

/**
 * 기수 통산 성적 배치 조회 (jockey_stats 테이블, 59명 커버)
 * 커버 외 기수는 Map에 없음 — UI에서 조건부 표시
 */
export function useJockeyStatsBatch(jckyNos: string[], meet: number) {
  return useQuery({
    queryKey: ['jockey-stats-batch', meet, jckyNos.slice().sort().join(',')],
    queryFn: async (): Promise<Map<string, JockeyStat>> => {
      if (jckyNos.length === 0) return new Map();
      const { data, error } = await supabase
        .from('jockey_stats')
        .select('*')
        .in('jcky_no', jckyNos)
        // 기수 통산은 KRA가 **소속 본부**로 집계한다 — 영천(4)은 개최지일 뿐
        // 소속이 아니라서 그 코드의 행이 없다. 부경(3) 행을 본다.
        .eq('meet', jockeyStatsMeet(meet));
      if (error) throw error;
      const map = new Map<string, JockeyStat>();
      (data ?? []).forEach((s) => map.set(s.jcky_no, s));
      return map;
    },
    enabled: jckyNos.length > 0 && !!meet,
    staleTime: 24 * 60 * 60 * 1000,
  });
}

/**
 * 기수 최근 N일 성적 (race_entries 집계)
 * - JockeyPanel에서 "최근 3개월 폼" 표시에 사용
 * - meet 기준 필터: 서울/부경 분리
 */
export function useJockeyRecentForm(
  jckyNo: string,
  meet: number,
  daysBack = 90
) {
  return useQuery({
    queryKey: ['jockey-recent-form', jckyNo, meet, daysBack],
    queryFn: async (): Promise<{ total: number; wins: number; places: number; shows: number } | null> => {
      const cutoff = getDateNDaysAgo(daysBack);
      const { data, error } = await supabase
        .from('race_entries')
        .select('ord')
        .eq('jcky_no', jckyNo)
        .in('meet', meetGroup(meet))
        .gte('race_date', cutoff)
        .not('ord', 'is', null);
      if (error) throw error;
      const items = data ?? [];
      if (items.length === 0) return null;
      return {
        total: items.length,
        wins: items.filter((r) => r.ord === 1).length,
        places: items.filter((r) => r.ord != null && r.ord <= 2).length,
        shows: items.filter((r) => r.ord != null && r.ord <= 3).length,
      };
    },
    enabled: !!jckyNo && !!meet,
    staleTime: 24 * 60 * 60 * 1000,
  });
}

/**
 * 기수 최근 N일 성적 배치 (PredictionSheet 등 다건 조회 화면용) — useJockeyRecentForm 참고
 */
export function useJockeyRecentFormBatch(jckyNos: string[], meet: number, daysBack = 90) {
  return useQuery({
    queryKey: ['jockey-recent-form-batch', meet, jckyNos.slice().sort().join(','), daysBack],
    queryFn: async (): Promise<Map<string, { total: number; wins: number; places: number; shows: number }>> => {
      const map = new Map<string, { total: number; wins: number; places: number; shows: number }>();
      if (jckyNos.length === 0) return map;
      const cutoff = getDateNDaysAgo(daysBack);
      const { data, error } = await supabase
        .from('race_entries')
        .select('jcky_no, ord')
        .in('jcky_no', jckyNos)
        .eq('meet', meet)
        .gte('race_date', cutoff)
        .not('ord', 'is', null);
      if (error) throw error;
      (data ?? []).forEach((r) => {
        if (!r.jcky_no) return;
        const cur = map.get(r.jcky_no) ?? { total: 0, wins: 0, places: 0, shows: 0 };
        cur.total += 1;
        if (r.ord === 1) cur.wins += 1;
        if (r.ord != null && r.ord <= 2) cur.places += 1;
        if (r.ord != null && r.ord <= 3) cur.shows += 1;
        map.set(r.jcky_no, cur);
      });
      return map;
    },
    enabled: jckyNos.length > 0 && !!meet,
    staleTime: 24 * 60 * 60 * 1000,
  });
}

// ============================================
// 통계 (race_entries 기반)
// ============================================

/**
 * 수득상금 구간별 단승 적중률
 *  - race_entries (hr_name, erng_sump) JOIN predictions (hr_name)
 *  - 구간: 0 / 1~100만 / 100~1000만 / 1000만~1억 / 1억+
 */
export type EarningsBucket = {
  label: string;
  range: string;
  count: number; // 예측 1위 row 수
  hits: number;  // 그중 실제 1위
  rate: number;  // %
};

export function useEarningsHitRate() {
  return useQuery({
    queryKey: ['earnings-hit-rate'],
    queryFn: async (): Promise<EarningsBucket[]> => {
      // race_entries에서 erng_sump 조회 (race_cards 불필요)
      type EntryRow = { race_date: number; meet: number; rc_no: number; hr_name: string; erng_sump: number | null };
      const entries: EntryRow[] = [];
      for (let off = 0; ; off += 1000) {
        const { data, error } = await supabase
          .from('race_entries')
          .select('race_date, meet, rc_no, hr_name, erng_sump')
          .order('race_date')
          .order('meet')
          .order('rc_no')
          .order('hr_name')
          .range(off, off + 999);
        if (error) throw error;
        if (!data || data.length === 0) break;
        entries.push(...data);
        if (data.length < 1000) break;
      }

      // 예측 1위 row 가져오기
      type PredRow = { race_date: number; meet: number; rc_no: number; hr_name: string; actual_ord: number | null };
      const preds: PredRow[] = [];
      for (let off = 0; ; off += 1000) {
        const { data, error } = await supabase
          .from('predictions')
          .select('race_date, meet, rc_no, hr_name, actual_ord')
          .eq('predicted_rank', 1)
          .order('race_date')
          .order('meet')
          .order('rc_no')
          .range(off, off + 999);
        if (error) throw error;
        if (!data || data.length === 0) break;
        preds.push(...data);
        if (data.length < 1000) break;
      }

      const entryKey = (r: { race_date: number; meet: number; rc_no: number; hr_name: string }) =>
        `${r.race_date}-${r.meet}-${r.rc_no}-${r.hr_name}`;
      const entryMap = new Map<string, EntryRow>();
      entries.forEach((e) => entryMap.set(entryKey(e), e));

      const buckets: EarningsBucket[] = [
        { label: '미입상', range: '0원', count: 0, hits: 0, rate: 0 },
        { label: '입문급', range: '1~100만', count: 0, hits: 0, rate: 0 },
        { label: '중수', range: '100~1000만', count: 0, hits: 0, rate: 0 },
        { label: '상수', range: '1000만~1억', count: 0, hits: 0, rate: 0 },
        { label: '최상위', range: '1억+', count: 0, hits: 0, rate: 0 },
      ];

      for (const p of preds) {
        if (p.actual_ord === null) continue;
        const entry = entryMap.get(entryKey(p));
        if (!entry || entry.erng_sump === null) continue;
        const e = entry.erng_sump;
        let idx: number;
        if (e === 0) idx = 0;
        else if (e < 1_000_000) idx = 1;
        else if (e < 10_000_000) idx = 2;
        else if (e < 100_000_000) idx = 3;
        else idx = 4;
        buckets[idx]!.count++;
        if (p.actual_ord === 1) buckets[idx]!.hits++;
      }

      buckets.forEach((b) => {
        b.rate = b.count > 0 ? (b.hits / b.count) * 100 : 0;
      });
      return buckets;
    },
    staleTime: 30 * 60 * 1000,
  });
}

/**
 * race_entries 데이터 커버리지 (디버그/모니터링용)
 */
export function useRaceCardsCoverage() {
  return useQuery({
    queryKey: ['race-entries-coverage'],
    queryFn: async () => {
      const { count: entryCount } = await supabase
        .from('race_entries')
        .select('*', { count: 'exact', head: true });
      const { data: dateRange } = await supabase
        .from('race_entries')
        .select('race_date')
        .order('race_date', { ascending: false })
        .limit(1);
      const { data: dateRangeStart } = await supabase
        .from('race_entries')
        .select('race_date')
        .order('race_date', { ascending: true })
        .limit(1);
      const { count: injuredCount } = await supabase
        .from('race_entries')
        .select('*', { count: 'exact', head: true })
        .not('latst_trea1_txt', 'is', null);
      return {
        totalRows: entryCount ?? 0,
        injuredRows: injuredCount ?? 0,
        latestDate: dateRange?.[0]?.race_date ?? null,
        earliestDate: dateRangeStart?.[0]?.race_date ?? null,
      };
    },
    staleTime: 30 * 60 * 1000,
  });
}

/**
 * 조교사 단건 성적 조회 (최근 2년, race_entries 집계)
 */
export function useTrainerStats(trainerName: string) {
  return useQuery({
    queryKey: ['trainer-stats', trainerName],
    queryFn: async (): Promise<{ total: number; wins: number; places: number; shows: number } | null> => {
      if (!trainerName) return null;
      const cutoff = getDateNDaysAgo(730);
      const { data, error } = await supabase
        .from('race_entries')
        .select('ord')
        .eq('trar_nm', trainerName)
        .gte('race_date', cutoff)
        .not('ord', 'is', null);
      if (error) throw error;
      const items = data ?? [];
      return {
        total: items.length,
        wins: items.filter((r) => r.ord === 1).length,
        places: items.filter((r) => r.ord != null && r.ord <= 2).length,
        shows: items.filter((r) => r.ord != null && r.ord <= 3).length,
      };
    },
    enabled: !!trainerName,
    staleTime: 24 * 60 * 60 * 1000,
  });
}

/**
 * E-002: 기수-말 조합 이력 배치 조회
 * - 여러 (hrName, jckyNm) 쌍의 역대 성적 (승·연·복 포함)
 * - key: "${hrName}:${jckyNm}"
 */
export type JockeyHorseComboStat = { total: number; wins: number; places: number; shows: number };

export function useJockeyHorseComboBatch(
  combos: Array<{ hrName: string; jckyNm: string }>
) {
  const hrNames = [...new Set(combos.map((c) => c.hrName))];
  const jckyNms = [...new Set(combos.map((c) => c.jckyNm))];
  const key = combos.map((c) => `${c.hrName}:${c.jckyNm}`).sort().join(',');
  return useQuery({
    queryKey: ['jockey-horse-combo-batch', key],
    queryFn: async (): Promise<Map<string, JockeyHorseComboStat>> => {
      if (combos.length === 0) return new Map();
      const { data, error } = await supabase
        .from('race_entries')
        .select('hr_name, jcky_nm, ord')
        .in('hr_name', hrNames)
        .in('jcky_nm', jckyNms)
        .not('ord', 'is', null);
      if (error) throw error;
      const validKeys = new Set(combos.map((c) => `${c.hrName}:${c.jckyNm}`));
      const map = new Map<string, JockeyHorseComboStat>();
      for (const r of data ?? []) {
        if (!r.hr_name || !r.jcky_nm) continue;
        const k = `${r.hr_name}:${r.jcky_nm}`;
        if (!validKeys.has(k)) continue;
        const s = map.get(k) ?? { total: 0, wins: 0, places: 0, shows: 0 };
        s.total++;
        if (r.ord === 1) s.wins++;
        if (r.ord != null && r.ord <= 2) s.places++;
        if (r.ord != null && r.ord <= 3) s.shows++;
        map.set(k, s);
      }
      return map;
    },
    enabled: combos.length > 0,
    staleTime: 24 * 60 * 60 * 1000,
  });
}

/**
 * E-003: 게이트(pthr_no)별 통산 성적 배치 조회
 * - 여러 말의 게이트별 역대 성적
 * - key: hrName → Map<pthr_no, { total, wins }>
 */
export function useHorseGateStatsBatch(hrNames: string[]) {
  return useQuery({
    queryKey: ['horse-gate-stats-batch', hrNames.slice().sort().join(',')],
    queryFn: async (): Promise<Map<string, Map<number, { total: number; wins: number }>>> => {
      if (hrNames.length === 0) return new Map();
      const { data, error } = await supabase
        .from('race_entries')
        .select('hr_name, pthr_no, ord')
        .in('hr_name', hrNames)
        .not('ord', 'is', null);
      if (error) throw error;
      const map = new Map<string, Map<number, { total: number; wins: number }>>();
      for (const r of data ?? []) {
        if (!r.hr_name || r.pthr_no == null) continue;
        if (!map.has(r.hr_name)) map.set(r.hr_name, new Map());
        const gm = map.get(r.hr_name)!;
        const s = gm.get(r.pthr_no) ?? { total: 0, wins: 0 };
        s.total++;
        if (r.ord === 1) s.wins++;
        gm.set(r.pthr_no, s);
      }
      return map;
    },
    enabled: hrNames.length > 0,
    staleTime: 24 * 60 * 60 * 1000,
  });
}

/**
 * 히스토리 경주들의 prize_cond 배치 조회
 * - ColHistory에서 경기조건 컬럼 표시에 사용
 * - key: `${race_date}-${meet}-${rc_no}` → prize_cond
 */
export function useHistoryRacesPrizeCond(
  keys: Array<{ race_date: number; meet: number; rc_no: number }>
) {
  const sortedKey = keys
    .map((k) => `${k.race_date}-${k.meet}-${k.rc_no}`)
    .sort()
    .join(',');

  return useQuery({
    queryKey: ['history-races-prize-cond', sortedKey],
    queryFn: async (): Promise<Map<string, string>> => {
      const uniqueKeys = [...new Map(keys.map((k) => [`${k.race_date}-${k.meet}-${k.rc_no}`, k])).values()];

      const { data, error } = await supabase
        .from('races')
        .select('race_date, meet, rc_no, prize_cond')
        .in('race_date', [...new Set(uniqueKeys.map((k) => k.race_date))])
        .in('meet', [...new Set(uniqueKeys.map((k) => k.meet))])
        .in('rc_no', [...new Set(uniqueKeys.map((k) => k.rc_no))]);
      if (error) throw error;
      const map = new Map<string, string>();
      for (const r of data ?? []) {
        if (r.prize_cond) {
          map.set(`${r.race_date}-${r.meet}-${r.rc_no}`, r.prize_cond);
        }
      }
      return map;
    },
    enabled: keys.length > 0,
    staleTime: 24 * 60 * 60 * 1000,
  });
}

/** 대시보드용 경량 출전마 행 (번호 표시 + 우승마 배당) */
export interface RaceEntryLite {
  meet: number;
  rc_no: number;
  hr_name: string;
  pthr_no: number;
  ord: number | null;
  win_odds: number | null; // 단승 배당
  plc_odds: number | null; // 연승 배당
}

/**
 * 특정 날짜 출전마 경량 조회 — 대시보드에서 두 용도로 함께 씀:
 *   (1) 예측 TOP3 타일의 "N.마명" 번호
 *   (2) 결과 줄의 1착 말 + 단승·연승 배당
 * 하루치라 소량(최대 ~180행)이라 1000행 캡 무관. 조합배당(combo_dividends)은
 * 경주당 1000행을 넘어 대시보드에서 다루지 않는다(상세 화면 전용).
 */
export function useRaceEntriesByDate(rcDate: number) {
  return useQuery({
    queryKey: ['race-entries-lite-by-date', rcDate],
    queryFn: async (): Promise<RaceEntryLite[]> => {
      const { data, error } = await supabase
        .from('race_entries')
        .select('meet, rc_no, hr_name, pthr_no, ord, win_odds, plc_odds')
        .eq('race_date', rcDate);
      if (error) throw error;
      return (data ?? []) as RaceEntryLite[];
    },
    enabled: !!rcDate,
    staleTime: 10 * 60 * 1000,
  });
}

/**
 * DB에 데이터 있는 날짜 목록 (대시보드 날짜 선택용)
 */
export function useAvailableDates() {
  return useQuery({
    queryKey: ['available-dates'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('races')
        .select('race_date')
        .order('race_date', { ascending: false });

      if (error) throw error;
      const dates = Array.from(new Set((data ?? []).map((r) => r.race_date)));
      return dates;
    },
    staleTime: 60 * 60 * 1000,
  });
}

/**
 * E-006: 등급+거리 특화 성적 배치 조회
 * - 현재 경주와 동일한 prize_cond + rc_dist 에서의 전체 이력 집계
 * - 2단계 쿼리: races(prize_cond 필터) → race_entries(hrName+dist 필터) → 클라이언트 교집합
 * - key: hrName → GradeDistStat
 */
export function useHorseGradeDistStatsBatch(
  hrNames: string[],
  prizeCond: string | null,
  rcDist: number | null
) {
  const sortedNames = hrNames.slice().sort().join(',');
  return useQuery({
    queryKey: ['horse-grade-dist-stats', sortedNames, prizeCond ?? '', rcDist ?? 0],
    queryFn: async (): Promise<Map<string, GradeDistStat>> => {
      if (hrNames.length === 0 || !prizeCond || !rcDist) return new Map();

      // 1단계: prize_cond 일치 경주 키 목록
      const { data: matchingRaces, error: e1 } = await supabase
        .from('races')
        .select('race_date, meet, rc_no')
        .eq('prize_cond', prizeCond)
        .eq('rc_dist', rcDist);
      if (e1) throw e1;
      if (!matchingRaces || matchingRaces.length === 0) return new Map();

      const raceSet = new Set(
        matchingRaces.map((r) => `${r.race_date}-${r.meet}-${r.rc_no}`)
      );

      // 2단계: 해당 말들의 같은 거리 경주 결과
      const { data: entries, error: e2 } = await supabase
        .from('race_entries')
        .select('hr_name, race_date, meet, rc_no, ord')
        .in('hr_name', hrNames)
        .eq('rc_dist', rcDist)
        .not('ord', 'is', null);
      if (e2) throw e2;

      // 3단계: race 키 교집합 필터 후 집계
      const map = new Map<string, GradeDistStat>();
      for (const e of entries ?? []) {
        if (!e.hr_name || e.ord == null) continue;
        const key = `${e.race_date}-${e.meet}-${e.rc_no}`;
        if (!raceSet.has(key)) continue;

        const s = map.get(e.hr_name) ?? { total: 0, wins: 0, places: 0, shows: 0 };
        s.total++;
        if (e.ord === 1) s.wins++;
        if (e.ord <= 2) s.places++;
        if (e.ord <= 3) s.shows++;
        map.set(e.hr_name, s);
      }
      return map;
    },
    enabled: hrNames.length > 0 && !!prizeCond && !!rcDist,
    staleTime: 24 * 60 * 60 * 1000,
  });
}

export interface SyncStatus {
  latestCardDate: number | null; // races 최신 race_date (출마표가 어디까지 로드됐나)
  raceCount: number; // races 총 행 수
  latestResultDate: number | null; // predictions에서 actual_ord 채워진 최신 race_date
  lastFetchedAt: string | null; // race_entries 최신 fetched_at (마지막 출마표 수집 시각)
}

/**
 * 설정탭 동기화 현황 — 최신 출마표 경주일 / 누적 경주 수 / 결과 기록 경주일 / 마지막 수집 시각.
 * 각 조회를 개별 try/catch→fallback으로 감싸 하나가 실패해도 패널 전체가 깨지지 않게 한다.
 */
export function useSyncStatus() {
  return useQuery({
    queryKey: ['sync-status'],
    queryFn: async (): Promise<SyncStatus> => {
      // 실패해도 패널 전체가 깨지지 않게 개별 fallback. 단 조용히 삼키면
      // 컬럼명 오타 같은 버그가 영원히 '—'로만 보이므로(2026-08-05 fetched_at 사건)
      // 반드시 콘솔에 남긴다.
      const safe = async <T>(label: string, fn: () => Promise<T>, fallback: T): Promise<T> => {
        try {
          return await fn();
        } catch (e) {
          console.warn(`[useSyncStatus] ${label} 조회 실패:`, (e as Error).message);
          return fallback;
        }
      };
      const [latestCardDate, raceCount, latestResultDate, lastFetchedAt] = await Promise.all([
        safe('최신 출마표 경주일', async () => {
          const { data, error } = await supabase
            .from('races')
            .select('race_date')
            .order('race_date', { ascending: false })
            .limit(1)
            .maybeSingle();
          if (error) throw error;
          return (data?.race_date as number | undefined) ?? null;
        }, null as number | null),
        safe('누적 경주 수', async () => {
          const { count, error } = await supabase
            .from('races')
            .select('*', { count: 'exact', head: true });
          if (error) throw error;
          return count ?? 0;
        }, 0),
        safe('결과 기록 경주일', async () => {
          const { data, error } = await supabase
            .from('predictions')
            .select('race_date')
            .not('actual_ord', 'is', null)
            .order('race_date', { ascending: false })
            .limit(1)
            .maybeSingle();
          if (error) throw error;
          return (data?.race_date as number | undefined) ?? null;
        }, null as number | null),
        // 컬럼명은 fetched_at (created_at 아님 — race_entries 스키마 004 참고)
        safe('마지막 출마표 수집', async () => {
          const { data, error } = await supabase
            .from('race_entries')
            .select('fetched_at')
            .order('fetched_at', { ascending: false, nullsFirst: false })
            .limit(1)
            .maybeSingle();
          if (error) throw error;
          return (data?.fetched_at as string | undefined) ?? null;
        }, null as string | null),
      ]);
      return { latestCardDate, raceCount, latestResultDate, lastFetchedAt };
    },
    staleTime: 5 * 60 * 1000,
  });
}

/**
 * 특정 경주의 조합 확정배당 — 착순 게이트(top1~3 pthr_no)로 서버 필터.
 * 경주당 조합은 1000행(Supabase 상한)을 넘어 select(*)는 잘려 적중 조합이 누락되므로,
 * leg가 모두 착순 게이트 안에 드는 조합(=적중 후보, 소량)만 조회한다.
 * 적중 조합 추출은 WinningCombos에서 winningComboPayouts로 수행.
 */
export function useComboDividends(rcDate: number, meet: number, rcNo: number, gates: number[]) {
  return useQuery(comboDividendsQuery(rcDate, meet, rcNo, gates));
}

/**
 * useComboDividends의 쿼리 설정. 대시보드 경마장 결산이 useQueries로 같은 키를 써서
 * 카드가 이미 받은 캐시를 재사용한다(추가 조회 0).
 */
export function comboDividendsQuery(rcDate: number, meet: number, rcNo: number, gates: number[]) {
  return {
    queryKey: ['combo-dividends', rcDate, meet, rcNo, gates.slice().sort((a, b) => a - b).join(',')],
    queryFn: async (): Promise<ComboDividend[]> => {
      const { data, error } = await supabase
        .from('combo_dividends')
        .select('*')
        .eq('race_date', rcDate)
        .eq('meet', meet)
        .eq('rc_no', rcNo)
        .in('leg1', gates)
        .in('leg2', gates)
        .or(`leg3.eq.0,leg3.in.(${gates.join(',')})`);
      if (error) throw error;
      return (data ?? []) as ComboDividend[];
    },
    enabled: !!rcDate && !!meet && !!rcNo && gates.length >= 2,
    staleTime: 10 * 60 * 1000,
  };
}

async function fetchAllPaged<T>(
  build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>
): Promise<T[]> {
  const out: T[] = [];
  const PAGE = 1000;
  for (let off = 0; ; off += PAGE) {
    const { data, error } = await build(off, off + PAGE - 1);
    if (error) throw error;
    if (!data || data.length === 0) break;
    out.push(...data);
    if (data.length < PAGE) break;
  }
  return out;
}

/** /lab 섀도 비교 — 기간 내 라이브 예측 + 섀도 예측 + 버전 목록 (spec 2026-09-18 §6). */
export function useLabData(from: number, to: number) {
  return useQuery({
    queryKey: ['lab', from, to],
    queryFn: async () => {
      const { data: versions, error: vErr } = await supabase
        .from('model_versions').select('id, label, is_active, is_shadow').order('id');
      if (vErr) throw vErr;
      const versionRows = (versions ?? []) as { id: number; label: string; is_active: boolean; is_shadow: boolean }[];
      const activeId = versionRows.find((v) => v.is_active)?.id ?? null;
      const cols = 'race_date, meet, rc_no, hr_name, predicted_rank, actual_ord, model_version';
      // 활성 버전 필터 없이는 구버전 행이 덤프에 섞여 dedupe에서 잘못 이길 수 있음 → 활성 버전이 없으면 라이브는 비운다.
      const live = activeId == null ? [] : await fetchAllPaged<LabRow>((a, b) => supabase.from('predictions').select(cols)
        .eq('model_version', activeId)
        .gte('race_date', from).lte('race_date', to).order('race_date').order('meet').order('rc_no').order('hr_name').order('id').range(a, b));
      const shadow = await fetchAllPaged<LabRow>((a, b) => supabase.from('shadow_predictions').select(`${cols}, source`)
        .gte('race_date', from).lte('race_date', to).order('race_date').order('meet').order('rc_no').order('hr_name').order('model_version').range(a, b));
      return {
        versions: versionRows,
        live: dedupeRows(live).map((r) => ({ ...r, source: 'prod' as const })),
        shadow,
      };
    },
    enabled: !!from && !!to,
    staleTime: 10 * 60 * 1000,
  });
}

// ============================================
// AI 코멘트 (race_comments)
// ============================================

export function useRaceComment(rcDate: number, meet: number, rcNo: number) {
  return useQuery({
    queryKey: ['race-comment', rcDate, meet, rcNo],
    queryFn: async (): Promise<RaceComment | null> => {
      const { data, error } = await supabase
        .from('race_comments')
        .select('id, race_date, meet, rc_no, kind, body, model, prompt_version, created_at')
        .eq('race_date', rcDate)
        .eq('meet', meet)
        .eq('rc_no', rcNo)
        .eq('kind', 'pre')
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw error;
      return (data as RaceComment | null) ?? null;
    },
    enabled: !!rcDate && !!meet && !!rcNo,
    staleTime: 10 * 60 * 1000,
  });
}

export function useCreateRaceComment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (key: { race_date: number; meet: number; rc_no: number }): Promise<RaceComment> => {
      const res = await fetch('/api/comment', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-sync-key': localStorage.getItem('kra_sync_key') ?? '',
        },
        body: JSON.stringify(key),
      });
      const json = await res.json().catch(() => ({}) as Record<string, unknown>);
      if (!res.ok) {
        if (res.status === 401) throw new Error('암구호가 맞지 않아요(설정탭 확인)');
        if (res.status === 429) throw new Error('방금 만들었어요. 잠시 후 다시 시도해 주세요');
        // 서버가 보낸 원인 문구를 그대로 보여준다(502 원인 파악용)
        if (typeof json.error === 'string') throw new Error(`${json.error} (${res.status})`);
        throw new Error(`코멘트 생성 실패 (${res.status})`);
      }
      return json.comment as RaceComment;
    },
    onSuccess: (_c, key) => {
      qc.invalidateQueries({ queryKey: ['race-comment', key.race_date, key.meet, key.rc_no] });
    },
  });
}
