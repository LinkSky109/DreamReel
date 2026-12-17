-- 017 video_jobs 双域：项目域（scope='project'）与小说逐镜域（scope='novel'）
-- 设计见 docs/plans/2026-10-23-storyboard-video-generation-design.md
-- 只增不改：不重写旧行，旧行保持 scope='project' 且 project_id 非空。
-- 回滚（仅在新列无业务依赖时）：
--   DROP INDEX IF EXISTS video_jobs_novel_queue_idx;
--   DROP INDEX IF EXISTS video_jobs_novel_idx;
--   ALTER TABLE video_jobs DROP CONSTRAINT IF EXISTS video_jobs_episode_scope_check;
--   ALTER TABLE video_jobs DROP CONSTRAINT IF EXISTS video_jobs_scope_ref_check;
--   ALTER TABLE video_jobs DROP CONSTRAINT IF EXISTS video_jobs_scope_check;
--   ALTER TABLE video_jobs ALTER COLUMN project_id SET NOT NULL;
--   ALTER TABLE video_jobs DROP COLUMN IF EXISTS model, DROP COLUMN IF EXISTS provider,
--     DROP COLUMN IF EXISTS resolution, DROP COLUMN IF EXISTS aspect_ratio,
--     DROP COLUMN IF EXISTS episode_id, DROP COLUMN IF EXISTS novel_id,
--     DROP COLUMN IF EXISTS scope;

-- 1) 新增列：scope 默认 project，旧行自动归入项目域（只读默认值，不改写行数据）。
ALTER TABLE video_jobs
  ADD COLUMN IF NOT EXISTS scope        text NOT NULL DEFAULT 'project',
  ADD COLUMN IF NOT EXISTS novel_id     text,
  ADD COLUMN IF NOT EXISTS episode_id   text,
  ADD COLUMN IF NOT EXISTS aspect_ratio text,
  ADD COLUMN IF NOT EXISTS resolution   text,
  ADD COLUMN IF NOT EXISTS provider     text,
  ADD COLUMN IF NOT EXISTS model        text;

-- 2) 小说域任务不强制归属项目。
ALTER TABLE video_jobs ALTER COLUMN project_id DROP NOT NULL;

-- 3) 取值与域引用约束：各域必须有各自的归属键。
ALTER TABLE video_jobs
  ADD CONSTRAINT video_jobs_scope_check
    CHECK (scope IN ('project', 'novel')),
  ADD CONSTRAINT video_jobs_scope_ref_check
    CHECK (
      (scope = 'project' AND project_id IS NOT NULL)
      OR (scope = 'novel' AND novel_id IS NOT NULL)
    ),
  ADD CONSTRAINT video_jobs_episode_scope_check
    CHECK (episode_id IS NULL OR scope = 'novel');

-- 4) 小说域归属外键（项目域 project_id 保持 015 的无外键现状）。
ALTER TABLE video_jobs
  ADD CONSTRAINT video_jobs_novel_fk
    FOREIGN KEY (novel_id) REFERENCES novels(id) ON DELETE CASCADE,
  ADD CONSTRAINT video_jobs_episode_fk
    FOREIGN KEY (episode_id) REFERENCES episodes(id) ON DELETE CASCADE;

-- 5) 小说域领取队列（与项目域共用 claimNext 的 status/created_at 顺序）。
CREATE INDEX IF NOT EXISTS video_jobs_novel_queue_idx
  ON video_jobs (status, created_at)
  WHERE scope = 'novel' AND status = 'queued';

-- 6) 小说域任务列表（按小说/集倒序）。
CREATE INDEX IF NOT EXISTS video_jobs_novel_idx
  ON video_jobs (novel_id, created_at DESC)
  WHERE scope = 'novel';
