-- ============================================
-- 020_prediction_reasons.sql
-- 예측 이유(predictions.reasons) + AI 경주 코멘트(race_comments)
--
-- 스펙: docs/superpowers/specs/2026-12-05-race-reasons-ai-comment-design.md
--
-- ⚠️ 배포 순서: 이 migration을 **먼저 적용한 뒤에** feat/race-reasons를 main에 머지한다.
--    반대로 하면 GitHub Actions 출마표 sync가 reasons 컬럼 없음으로 predictions insert에 실패한다.
-- 멱등 — 여러 번 실행해도 안전.
-- ============================================

ALTER TABLE predictions ADD COLUMN IF NOT EXISTS reasons JSONB;

CREATE TABLE IF NOT EXISTS race_comments (
  id             BIGSERIAL    PRIMARY KEY,
  race_date      INT          NOT NULL,
  meet           INT          NOT NULL,
  rc_no          INT          NOT NULL,
  kind           VARCHAR(10)  NOT NULL CHECK (kind IN ('pre', 'post')),
  body           TEXT         NOT NULL,
  model          VARCHAR(60)  NOT NULL,
  prompt_version VARCHAR(30)  NOT NULL,
  model_version  INT,
  input          JSONB        NOT NULL,
  usage          JSONB,
  created_at     TIMESTAMPTZ  NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS race_comments_race_idx
  ON race_comments (race_date, meet, rc_no, kind, created_at DESC);
ALTER TABLE race_comments ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "anon_read" ON race_comments;
CREATE POLICY "anon_read" ON race_comments FOR SELECT TO anon USING (true);
NOTIFY pgrst, 'reload schema';
