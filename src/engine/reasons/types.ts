// 이유(reasons) 공용 타입. 의존성 없는 순수 타입 파일 — api(엣지 함수)에서도 `import type`으로 쓴다.

export type ReasonGroupId =
  | 'speed' | 'rating' | 'class_move' | 'career' | 'recent_form' | 'time_improve'
  | 'closing' | 'style_pace' | 'shape' | 'distance' | 'track' | 'burden'
  | 'jockey' | 'chemistry' | 'trainer' | 'interval' | 'gate' | 'age_sex'
  | 'season' | 'popularity' | 'training' | 'medical' | 'body_weight';

export interface GroupReason {
  contrib: number;
  rel: number;
  dir: 'up' | 'down' | 'flat';
  value: number | number[] | string | null;
  missing: boolean;
  field_rank: number | null;
  field_n: number | null;
  text: string;
}

export interface GateTestRef {
  test_date: number;
  meet: number;
  rank: number | null;
  field_n: number | null;
  time_sec: number | null;
  reason: string | null;
  verdict: string;
}

export interface RacePace {
  pace_type: 'HOT' | 'NORMAL' | 'SLOW';
  front_count: number | null;
}

export interface PredictionReasons {
  v: 1;
  groups: Record<ReasonGroupId, GroupReason>;
  ref: { gate_test: GateTestRef | null };
  race: RacePace;
}
