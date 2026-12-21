-- 018 小说批量任务：复用 video_jobs 队列/租约（type = novel_asset_batch | season_asset_batch | season_episode_batch）
-- 设计见 docs/adr/0005-video-job-persistence.md；批量任务以 payload.items 记录待处理项。
-- 说明：主线 016/017 的 novel scope 列在本分支可能尚未应用，这里用 IF NOT EXISTS 补齐最小列集，
--       保证本分支（含测试库）自洽、可重复执行，不修改任何既有迁移。
-- 回滚：DROP INDEX IF EXISTS video_jobs_type_queue_idx;（表内批量任务行按需清理，谨慎）

ALTER TABLE video_jobs ADD COLUMN IF NOT EXISTS scope text NOT NULL DEFAULT 'project';
ALTER TABLE video_jobs ADD COLUMN IF NOT EXISTS novel_id text;
ALTER TABLE video_jobs ALTER COLUMN project_id DROP NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'video_jobs_scope_check') THEN
    ALTER TABLE video_jobs ADD CONSTRAINT video_jobs_scope_check CHECK (scope IN ('project', 'novel'));
  END IF;
END $$;

-- 按类型领取（worker 只处理已知类型）
CREATE INDEX IF NOT EXISTS video_jobs_type_queue_idx
  ON video_jobs (type, status, created_at)
  WHERE status = 'queued';
