import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../../../lib/api'
import { useLang } from '../../../lib/i18n'
import { showToast } from '../../../lib/toast'
import type { StoryboardShot, StoryboardVersion } from './types'

export function ShotVersionList({
  novelId,
  episodeId,
  shot,
}: {
  novelId: string
  episodeId: string
  shot: StoryboardShot
}) {
  const { t } = useLang()
  const queryClient = useQueryClient()
  const versionsQuery = useQuery({
    queryKey: ['novel-shot-versions', novelId, episodeId, shot.id],
    queryFn: () => api.listShotVersions(novelId, episodeId, shot.id),
    retry: false,
  })
  const remoteVersions = (versionsQuery.data?.versions ?? []) as unknown as StoryboardVersion[]
  const versions = remoteVersions.length ? remoteVersions : shot.versions

  const switchVersion = async (versionIndex: number) => {
    try {
      await api.switchShotVersion(novelId, episodeId, shot.id, versionIndex)
      await queryClient.invalidateQueries({
        queryKey: ['novel-shots', novelId, episodeId],
      })
      showToast(t('已切换镜头版本', 'Shot version switched'), 'success')
    } catch (error) {
      showToast((error as Error).message, 'error')
    }
  }

  return (
    <section className="dr-sb-version-list" aria-label={t('镜头版本', 'Shot versions')}>
      <h3>{t('版本', 'Versions')}</h3>
      {versionsQuery.isLoading ? (
        <div className="dr-skeleton" style={{ height: 56 }} />
      ) : versions.length ? (
        versions.map((version, index) => {
          const versionIndex = version.versionIndex ?? index
          const current = version.current ?? (index === 0 && Boolean(shot.videoUrl))
          return (
            <div className={`dr-sb-version ${current ? 'is-current' : ''}`} key={version.id ?? versionIndex}>
              <span>
                <strong>V{versionIndex + 1}</strong>
                <small>
                  {version.model || t('未知模型', 'Unknown model')}
                  {version.createdAt ? ` · ${new Date(version.createdAt).toLocaleString()}` : ''}
                </small>
              </span>
              <button
                className="dr-btn"
                type="button"
                disabled={current}
                onClick={() => switchVersion(versionIndex)}
              >
                {current ? t('当前', 'Current') : t('切换', 'Switch')}
              </button>
            </div>
          )
        })
      ) : (
        <p className="dr-sb-empty-inline">{t('暂无版本记录', 'No versions yet')}</p>
      )}
    </section>
  )
}
