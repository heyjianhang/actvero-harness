import { siClaude, siDeepseek, siKimi, siMistralai, siOllama, siQwen } from 'simple-icons'
import { useState, useRef, useLayoutEffect } from 'react'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import css from './ModelSelect.module.css'

const marks = [
  { key: 'brand.DeepSeek', pattern: /deepseek|深度求索/i, path: siDeepseek.path },
  { key: 'brand.OpenAI', pattern: /openai|gpt-?|^o[134]\b/i, path: '' },
  { key: 'brand.Claude', pattern: /claude|anthropic/i, path: siClaude.path },
  {
    key: 'brand.Gemini',
    pattern: /gemini|google/i,
    path: 'M12 0C12 6.4 17.6 12 24 12 17.6 12 12 17.6 12 24 12 17.6 6.4 12 0 12 6.4 12 12 6.4 12 0Z',
  },
  { key: 'brand.Qwen', pattern: /qwen|通义|千问/i, path: siQwen.path },
  { key: 'brand.Kimi', pattern: /kimi|moonshot|月之暗面/i, path: siKimi.path },
  { key: 'brand.Mistral', pattern: /mistral|mixtral/i, path: siMistralai.path },
  { key: 'brand.Ollama', pattern: /ollama/i, path: siOllama.path },
] as const

/**
 * Presentation-only brand filters. Names never determine the model's capabilities or route.
 * @param name Public model name and provider model ID.
 * @param provider Display fallback for unrecognized names.
 * @param t Model dictionary used for the brand's visible name.
 * @returns Menu glyph and accessible name.
 */
export function modelBrand(name: string, provider: string, t: Translate) {
  const match = marks.find(mark => mark.pattern.test(name)) ?? marks.find(mark => mark.pattern.test(provider))
  return { label: match ? t(match.key) : provider, path: match?.path }
}

type Mark = ReturnType<typeof modelBrand>
/** @param props Brand in the rail, or the all-models grid. @returns A decorative monochrome icon. */
export function ModelMark({ mark }: { mark?: Mark }) {
  if (mark && mark.path === undefined)
    return (
      <span className={css.monogram} aria-hidden="true">
        {mark.label[0]}
      </span>
    )
  return (
    <svg viewBox="0 0 24 24" width="17" height="17" fill="currentColor" aria-hidden="true" focusable="false">
      {!mark ? (
        [0, 1, 2, 3].map(i => (
          <rect
            key={i}
            x={(i % 2) * 11 + 2.5}
            y={Math.floor(i / 2) * 11 + 2.5}
            width={8}
            height={8}
            rx={2.5}
            fill="none"
            stroke="currentColor"
            strokeWidth={1.8}
          />
        ))
      ) : mark.path ? (
        <path d={mark.path} />
      ) : (
        [0, 1, 2, 3, 4, 5].map(i => (
          <path
            key={i}
            transform={`rotate(${i * 60} 12 12)`}
            fill="none"
            stroke="currentColor"
            strokeWidth="1.55"
            strokeLinejoin="round"
            d="M8.3 10V6.9a5.2 5.2 0 0 1 9.8-2.4M8.3 10l3.7-2.14 6.4 3.7"
          />
        ))
      )}
    </svg>
  )
}

type Translate = PropsLocale<'model'>['t']
interface Level {
  key: string
  effort: string | undefined
  label: string
}

/** @param level Model effort, including the provider default. @param t Locale. @returns Compact localized name. */
export function levelName(level: Level | undefined, t: Translate) {
  if (!level) return ''
  switch (level.effort) {
    case undefined:
      return t('picker.default')
    case 'none':
    case 'off':
      return t('picker.off')
    case 'minimal':
      return t('picker.minimal')
    case 'low':
      return t('picker.low')
    case 'medium':
      return t('picker.medium')
    case 'high':
      return t('picker.high')
    case 'xhigh':
      return t('picker.xhigh')
    case 'max':
      return t('picker.max')
    default:
      return level.label
  }
}

/** @param props The current model's explicit choices. @returns A discrete slider with a separate provider reset. */
export function EffortSlider({
  levels,
  current,
  t,
  choose,
  close,
  top,
}: {
  levels: readonly Level[]
  current: string | undefined
  t: Translate
  choose: (value: string | undefined) => void
  close: () => void
  top: number
}) {
  const slider = useRef<HTMLInputElement>(null)
  const explicit = levels.filter(level => level.effort !== undefined)
  const [index, setIndex] = useState(() => explicit.findIndex(level => level.effort === current))
  const display = levelName(explicit[index] ?? levels.find(level => level.effort === undefined), t)
  useLayoutEffect(() => {
    slider.current?.focus({ preventScroll: true })
  }, [])
  if (!explicit.length) return null
  const commit = (input: HTMLInputElement) => choose(explicit[input.valueAsNumber]?.effort)
  const value = Math.max(0, index)
  return (
    <div
      className={css.effortCard}
      style={{ top }}
      role="group"
      aria-label={t('picker.effort')}
      onKeyDown={(event) => {
        event.stopPropagation()
        if (event.key === 'Escape') {
          event.preventDefault()
          close()
        }
        if (event.key === 'Enter' && event.target === slider.current && slider.current) commit(slider.current)
      }}
    >
      <div className={css.effortHeading}>
        <strong>
          {t('picker.effort')} <span>{display}</span>
        </strong>
        {current !== undefined && levels.length > explicit.length && (
          <button
            type="button"
            onClick={() => {
              choose(undefined)
              slider.current?.focus({ preventScroll: true })
            }}
          >
            {t('picker.default')}
          </button>
        )}
      </div>
      <div className={css.effortEnds}>
        <span>{t('picker.fast')}</span>
        <span>{t('picker.smart')}</span>
      </div>
      <div className={css.track} style={{ backgroundSize: `${(100 * value) / Math.max(1, explicit.length - 1)}% 100%` }}>
        <div className={css.ticks}>
          {explicit.map((level, at) => (
            <i key={level.key} className={at < index ? css.passed : undefined} />
          ))}
        </div>
        <input
          ref={slider}
          type="range"
          min={0}
          max={explicit.length - 1}
          step={1}
          value={value}
          aria-label={t('picker.effort')}
          aria-valuetext={display}
          onChange={event => setIndex(event.target.valueAsNumber)}
          onPointerUp={event => commit(event.currentTarget)}
          onKeyUp={(event) => {
            if (/^(Arrow|Home|End|Page)/.test(event.key)) commit(event.currentTarget)
          }}
        />
      </div>
    </div>
  )
}
