-- 016 小说域 owner 隔离：owner_id 索引与历史数据说明
--
-- 背景：novels.owner_id 自 003 起已存在（nullable），但此前没有 owner 维度的查询索引，
-- 读服务也只是按 org 过滤，导致同组织内任意用户可读写他人小说（IDOR）。
-- 本迁移只增不改：不改 003，不动任何已有列/约束。
--
-- 历史数据：owner_id 为 NULL 的行保持 NULL，不做自动回填。
-- 原因：迁移期没有可靠的「行 → 用户」映射来源（旧数据只记录了组织），
-- 猜测归属会把内容错误地判给某个用户。NULL 行在迁移期按「组织内可读」兼容
-- （见 src/middleware/novelAccess.js、src/services/novelReadService.js），
-- TODO(待决策)：由产品确认历史小说归属策略后再做一次性回填，并决定是否收紧 NULL 兼容。
--
-- 锁与兼容性：CREATE INDEX 为普通索引（非 CONCURRENTLY），因为迁移运行器
-- （src/db/migrate.js）在事务内执行迁移，而 CONCURRENTLY 不允许在事务中。
-- novels 表规模小、写入以单行 upsert 为主，短暂 SHARE 锁可接受；
-- 若后续数据量增大，应改为在事务外单独执行 CONCURRENTLY。
-- 回滚：DROP INDEX IF EXISTS novels_owner_idx;（纯索引，无数据变化）

CREATE INDEX IF NOT EXISTS novels_owner_idx
  ON novels (org_id, owner_id, updated_at DESC)
  WHERE deleted_at IS NULL;

COMMENT ON COLUMN novels.owner_id IS
  '归属用户；NULL 表示迁移期历史数据（未回填），按组织内兼容策略处理。';
