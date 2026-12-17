#!/usr/bin/env node
/**
 * 分镜字段回填（Phase 1，设计文档 §1.3）：给 PostgreSQL episodes.screenplay.shots 补齐
 *   - id（`<episodeId>-s<index>`，稳定 id）
 *   - prompts（seedance25 / seedance20 / negative，source=auto）
 *   - references（把旧 referenceImages 镜像为结构化参考图，role 一律 other，角色推断待 Phase 2）
 *   - episode.payload.videoSpec（旧数据默认 16:9 / 480p / 24fps，只增不覆盖）
 *
 * 用法：
 *   node scripts/backfill-novel-shot-fields.js                    # 全库 dry-run（只读）
 *   node scripts/backfill-novel-shot-fields.js --novel <id>       # 单本 dry-run
 *   node scripts/backfill-novel-shot-fields.js --novel <id> --apply  # 显式写库
 *
 * 安全：
 *   - 默认 dry-run，不写任何数据；必须显式传 --apply 才写 PostgreSQL；
 *   - 只 UPDATE episodes 行，JSONB payload 用 || 合并（videoSpec 仅在缺失时补，不改已有键）；
 *   - 不写 db.json、不调用任何 LLM（提示词由确定性模板生成，Phase 2 编译器可整体重编译）。
 */
import 'dotenv/config'
import { sql } from 'kysely'
import { getDb, closeDb } from '../src/db/client.js'
import config from '../src/config/index.js'

const args = process.argv.slice(2)
const flag = (name) => args.includes(`--${name}`)
const value = (name) => {
  const i = args.indexOf(`--${name}`)
  return i >= 0 ? args[i + 1] : undefined
}

const novelFilter = value('novel')
const apply = flag('apply')
if (apply && !novelFilter) {
  console.warn('未指定 --novel：将对全部小说执行 --apply，请确认这是你想要的。')
}
if (flag('help') || flag('h')) {
  console.log('用法: node scripts/backfill-novel-shot-fields.js [--novel <id>] [--apply]')
  process.exit(0)
}

const orgId = config.novels.orgId

/** 通用负面预设（风格包 preset 落库前用固定值；Phase 2 编译器接管后可由风格包覆盖） */
const NEGATIVE_PRESET =
  '畸形五官，扭曲肢体，多手指，崩坏人脸，模糊，低分辨率，水印，logo，文字字幕，真人照片，3D渲染，厚涂油画，噪点，脏画面，刺眼强光，多余杂物'

/** 确定性提示词模板（不调用 LLM）。Phase 2 的 shotPromptCompiler 产出更完整，可整体重编译。 */
function buildPrompts(shot) {
  const shotType = String(shot.shotType || '中景').trim()
  const camera = String(shot.cameraMovement || '固定').trim()
  const description = String(shot.description || '').trim() || '空镜头'
  const characters = (Array.isArray(shot.characters) ? shot.characters : [])
    .map((c) => (typeof c === 'string' ? c : c?.name))
    .filter(Boolean)
    .join('、')
  const dialogue = String(shot.dialogue || '').trim()
  const parts = [
    '竖屏9:16',
    shotType,
    camera === '固定' ? '固定机位' : `${camera}镜`,
    shot.location ? String(shot.location).trim() : '',
    shot.timeOfDay ? String(shot.timeOfDay).trim() : '',
    characters ? `人物：${characters}` : '',
    description,
    shot.emotion ? `情绪：${String(shot.emotion).trim()}` : '',
    dialogue ? `台词：${dialogue}` : '',
    '画面清晰，人物形象稳定，动作流畅',
  ].filter(Boolean)
  const seedance20Parts = [shotType, camera, characters, description, dialogue].filter(Boolean)
  return {
    seedance25: parts.join('，').slice(0, 300),
    seedance20: seedance20Parts.join('，').slice(0, 180),
    negative: NEGATIVE_PRESET,
    source: 'auto',
    compiledAt: new Date().toISOString(),
  }
}

/** 旧 referenceImages: string[] → references[]（role 推断需要资产数据，Phase 2 resolver 再精化） */
function mirrorReferences(shot) {
  const urls = (Array.isArray(shot.referenceImages) ? shot.referenceImages : []).filter(
    (u) => typeof u === 'string' && u.trim()
  )
  if (!urls.length) return null
  return urls.map((url) => ({
    url: url.trim(),
    role: 'other',
    name: url.trim().split('/').pop().split('?')[0] || url.trim(),
    primary: false,
  }))
}

function hasAnyReference(shot) {
  const legacy = Array.isArray(shot.referenceImages) && shot.referenceImages.length > 0
  const structured = Array.isArray(shot.references) && shot.references.length > 0
  return legacy || structured
}

function backfillEpisode(episodeRow) {
  const screenplay = episodeRow.screenplay || {}
  const shots = Array.isArray(screenplay.shots) ? screenplay.shots : []
  let changed = false
  let addedIds = 0
  let addedPrompts = 0
  let addedReferences = 0
  let missingRefShots = 0

  const nextShots = shots.map((shot, i) => {
    if (!shot || typeof shot !== 'object') return shot
    const next = { ...shot }
    if (!next.id) {
      next.id = `${episodeRow.id}-s${Number.isInteger(shot.index) && shot.index > 0 ? shot.index : i + 1}`
      addedIds += 1
    }
    if (!next.prompts || typeof next.prompts !== 'object') {
      next.prompts = buildPrompts(next)
      addedPrompts += 1
    }
    if (!Array.isArray(next.references) || next.references.length === 0) {
      const mirrored = mirrorReferences(next)
      if (mirrored) {
        next.references = mirrored
        addedReferences += 1
      }
    }
    if (!next.status) next.status = 'draft'
    if (!hasAnyReference(next)) missingRefShots += 1
    changed = changed || JSON.stringify(next) !== JSON.stringify(shot)
    return next
  })

  const payload = episodeRow.payload && typeof episodeRow.payload === 'object' ? episodeRow.payload : {}
  const payloadPatch = payload.videoSpec ? null : { videoSpec: { aspectRatio: '16:9', resolution: '480p', fps: 24 } }

  return {
    episodeId: episodeRow.id,
    episodeNo: episodeRow.episode_no,
    shotCount: shots.length,
    changed: changed || Boolean(payloadPatch),
    screenplay: changed ? { ...screenplay, shots: nextShots } : screenplay,
    payloadPatch,
    stats: { addedIds, addedPrompts, addedReferences, missingRefShots },
  }
}

async function listNovelIds(db) {
  let query = db
    .selectFrom('novels')
    .select('id')
    .where('org_id', '=', orgId)
    .where('deleted_at', 'is', null)
    .orderBy('id', 'asc')
  if (novelFilter) query = query.where('id', '=', novelFilter)
  const rows = await query.execute()
  return rows.map((r) => r.id)
}

async function main() {
  const db = getDb()
  const novelIds = await listNovelIds(db)
  if (!novelIds.length) {
    console.error(novelFilter ? `未找到小说：${novelFilter}` : '没有可处理的小说')
    await closeDb()
    process.exit(1)
  }

  const total = { episodes: 0, episodesChanged: 0, shots: 0, addedIds: 0, addedPrompts: 0, addedRefs: 0, missingRefs: 0, addedVideoSpec: 0 }
  console.log(`模式：${apply ? 'APPLY（写库）' : 'dry-run（只读）'}｜org=${orgId}｜小说 ${novelIds.length} 本`)

  for (const novelId of novelIds) {
    const rows = await db
      .selectFrom('episodes')
      .select(['id', 'episode_no', 'screenplay', 'payload'])
      .where('novel_id', '=', novelId)
      .where('org_id', '=', orgId)
      .where('deleted_at', 'is', null)
      .orderBy('episode_no', 'asc')
      .execute()
    const plans = rows
      .map(backfillEpisode)
      .filter((p) => p.shotCount > 0)
    const novelStats = { episodes: plans.length, episodesChanged: 0, shots: 0, addedIds: 0, addedPrompts: 0, addedRefs: 0, missingRefs: 0, addedVideoSpec: 0 }
    for (const p of plans) {
      novelStats.shots += p.shotCount
      novelStats.addedIds += p.stats.addedIds
      novelStats.addedPrompts += p.stats.addedPrompts
      novelStats.addedRefs += p.stats.addedReferences
      novelStats.missingRefs += p.stats.missingRefShots
      novelStats.addedVideoSpec += p.payloadPatch ? 1 : 0
      if (p.changed) novelStats.episodesChanged += 1
    }

    if (apply) {
      for (const p of plans) {
        if (!p.changed) continue
        await db.transaction().execute(async (trx) => {
          await sql`SELECT pg_advisory_xact_lock(hashtext(${`novel:${novelId}`})::bigint)`.execute(trx)
          await sql`
            UPDATE episodes
            SET screenplay = ${JSON.stringify(p.screenplay)}::jsonb,
                payload = payload || COALESCE(${p.payloadPatch ? JSON.stringify(p.payloadPatch) : null}::jsonb, '{}'::jsonb),
                updated_at = now(),
                version = version + 1
            WHERE id = ${p.episodeId} AND org_id = ${orgId} AND deleted_at IS NULL
          `.execute(trx)
        })
      }
    }

    for (const [k, v] of Object.entries(novelStats)) total[k] += v
    console.log(
      `小说 ${novelId}：集 ${novelStats.episodes}｜镜头 ${novelStats.shots}｜补 id ${novelStats.addedIds}｜补 prompts ${novelStats.addedPrompts}｜补 references ${novelStats.addedRefs}｜补 videoSpec ${novelStats.addedVideoSpec}｜缺参考图 ${novelStats.missingRefs}`
    )
  }

  console.log('\n汇总：')
  console.log(`  扫描集（含分镜）：${total.episodes}`)
  console.log(`  扫描镜头：${total.shots}`)
  console.log(`  补 id：${total.addedIds}`)
  console.log(`  补 prompts：${total.addedPrompts}`)
  console.log(`  补 references：${total.addedRefs}`)
  console.log(`  补 videoSpec：${total.addedVideoSpec}`)
  console.log(`  缺参考图（分镜）：${total.missingRefs}`)
  console.log(apply ? `  已写库集数：${total.episodesChanged}` : '  dry-run 未写库；确认无误后加 --apply 执行。')
  await closeDb()
}

main().catch(async (error) => {
  console.error(`回填失败：${error.message}`)
  await closeDb().catch(() => {})
  process.exit(1)
})
