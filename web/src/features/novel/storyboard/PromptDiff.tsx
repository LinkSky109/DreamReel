import { useMemo } from 'react'
import { useLang } from '../../../lib/i18n'

function lines(value: string) {
  return value
    .split(/\n|(?<=。)|(?<=，)/)
    .map((line) => line.trim())
    .filter(Boolean)
}

export function PromptDiff({ before, after }: { before: string; after: string }) {
  const { t } = useLang()
  const changed = useMemo(() => {
    const source = lines(before)
    const target = lines(after)
    const rows: { kind: 'same' | 'removed' | 'added'; text: string }[] = []
    const max = Math.max(source.length, target.length)
    for (let index = 0; index < max; index += 1) {
      if (source[index] && target[index] && source[index] === target[index]) {
        rows.push({ kind: 'same', text: source[index] })
      } else {
        if (source[index]) rows.push({ kind: 'removed', text: source[index] })
        if (target[index]) rows.push({ kind: 'added', text: target[index] })
      }
    }
    return rows
  }, [after, before])

  if (before === after) {
    return <p className="dr-sb-diff-empty">{t('当前与自动版本一致', 'Current matches the automatic version')}</p>
  }

  return (
    <div className="dr-sb-diff" aria-label={t('提示词差异', 'Prompt diff')}>
      {changed.map((row, index) => (
        <p className={`is-${row.kind}`} key={`${row.kind}-${index}`}>
          <span aria-hidden="true">{row.kind === 'added' ? '+' : row.kind === 'removed' ? '−' : ' '}</span>
          {row.text}
        </p>
      ))}
    </div>
  )
}
