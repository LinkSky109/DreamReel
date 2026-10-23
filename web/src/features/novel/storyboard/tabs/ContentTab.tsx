import { useLang } from '../../../../lib/i18n'
import { CAMERA_MOVES, SHOT_TYPES, cameraLabel, typeLabel } from '../storyboardModel'
import type { StoryboardShot, StoryboardShotPatch } from '../types'

export function ContentTab({
  shot,
  onChange,
}: {
  shot: StoryboardShot
  onChange: (patch: StoryboardShotPatch) => void
}) {
  const { t, lang } = useLang()
  return (
    <div className="dr-sb-form">
      <label className="dr-field dr-sb-field-wide">
        <span className="dr-label">{t('画面内容', 'Visual description')}</span>
        <textarea
          className="dr-input dr-sb-form-textarea"
          rows={5}
          value={shot.description}
          onChange={(event) => onChange({ description: event.target.value })}
        />
      </label>

      <div className="dr-sb-form-grid">
        <label className="dr-field">
          <span className="dr-label">{t('时长（秒）', 'Duration (s)')}</span>
          <input
            className="dr-input"
            type="number"
            min={6}
            max={12}
            step={0.5}
            value={shot.duration}
            onChange={(event) => onChange({ duration: Number(event.target.value) })}
          />
          <small className="dr-hint">{t('规范范围 6–12 秒', 'Allowed range 6–12 seconds')}</small>
        </label>
        <label className="dr-field">
          <span className="dr-label">{t('景别', 'Shot type')}</span>
          <select
            className="dr-select"
            value={shot.shotType}
            onChange={(event) => onChange({ shotType: event.target.value })}
          >
            {SHOT_TYPES.map((item) => (
              <option value={item} key={item}>
                {typeLabel(item, lang)}
              </option>
            ))}
          </select>
        </label>
        <label className="dr-field">
          <span className="dr-label">{t('运镜', 'Camera movement')}</span>
          <select
            className="dr-select"
            value={shot.cameraMovement}
            onChange={(event) => onChange({ cameraMovement: event.target.value })}
          >
            {CAMERA_MOVES.map((item) => (
              <option value={item} key={item}>
                {cameraLabel(item, lang)}
              </option>
            ))}
          </select>
        </label>
        <label className="dr-field">
          <span className="dr-label">{t('地点', 'Location')}</span>
          <input
            className="dr-input"
            value={shot.location}
            onChange={(event) => onChange({ location: event.target.value })}
          />
        </label>
        <label className="dr-field">
          <span className="dr-label">{t('时间 / 天气', 'Time / weather')}</span>
          <input
            className="dr-input"
            value={shot.timeOfDay}
            onChange={(event) => onChange({ timeOfDay: event.target.value })}
          />
        </label>
        <label className="dr-field">
          <span className="dr-label">{t('情绪', 'Emotion')}</span>
          <input
            className="dr-input"
            value={shot.emotion}
            onChange={(event) => onChange({ emotion: event.target.value })}
          />
        </label>
      </div>

      <label className="dr-field dr-sb-field-wide">
        <span className="dr-label">{t('道具', 'Props')}</span>
        <input
          className="dr-input"
          value={shot.props.join('、')}
          placeholder={t('多个道具用顿号分隔', 'Separate props with commas')}
          onChange={(event) =>
            onChange({
              props: event.target.value
                .split(/[、,，]/)
                .map((item) => item.trim())
                .filter(Boolean),
            })
          }
        />
      </label>
      <label className="dr-field dr-sb-field-wide">
        <span className="dr-label">{t('动作节拍', 'Action beat')}</span>
        <textarea
          className="dr-input dr-sb-form-textarea"
          rows={3}
          value={shot.actionBeat}
          onChange={(event) => onChange({ actionBeat: event.target.value })}
        />
      </label>
      <label className="dr-field dr-sb-field-wide">
        <span className="dr-label">{t('台词', 'Dialogue')}</span>
        <textarea
          className="dr-input dr-sb-form-textarea"
          rows={3}
          value={shot.dialogue}
          onChange={(event) => onChange({ dialogue: event.target.value })}
        />
      </label>
      <label className="dr-field dr-sb-field-wide">
        <span className="dr-label">{t('旁白 / 字幕', 'Narration / subtitle')}</span>
        <textarea
          className="dr-input dr-sb-form-textarea"
          rows={2}
          value={shot.narration}
          onChange={(event) => onChange({ narration: event.target.value })}
        />
      </label>
      <label className="dr-field dr-sb-field-wide">
        <span className="dr-label">{t('备注', 'Note')}</span>
        <textarea
          className="dr-input dr-sb-form-textarea"
          rows={2}
          value={shot.note}
          onChange={(event) => onChange({ note: event.target.value })}
        />
      </label>
    </div>
  )
}
