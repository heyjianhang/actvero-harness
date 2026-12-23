/** Native popup presentation with unified remote/default avatars for Skills and MCP, plus composer chip icons. */
import { createElement, useEffect, useState } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-ui-commands/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-client-ui-skill/client'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import { IconSkillOutlineMedium, IconLinkOutlineMedium } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { IconSprite } from './market/application-directory.ts'
import { mcpMenuGlyph, skillMenuGlyph, SkillMark } from './market/application-icons.tsx'
import { nativeSkills, insertSkill } from './selection.ts'
import styles from './applications.module.css'

interface Bridge {
  request(action: string, input?: Record<string, unknown>): Promise<unknown>
  subscribe?(listener: () => void): () => void
}
interface SkillIconMeta {
  source?: string
  image?: string
  glyph?: string
  color?: string
  sprite?: IconSprite
}
interface SkillRecord {
  skill: { id: string; name: string; display_name: string; description: string; source?: 'platform' | 'local'; icon?: SkillIconMeta }
  enabled: boolean
  status: string
}
interface SkillState {
  items: SkillRecord[]
}
interface McpRow {
  id: string
  name: string
  description: string
  icon?: string | null
  iconGlyph?: string
  iconColor?: string
  iconSprite?: IconSprite
  required: boolean
}
interface McpState {
  added: string[]
  enabled: string[]
  ready: string[]
  rows?: McpRow[]
}
interface Mcp {
  id: string
  display_name: string
  description: string
  icon?: string
  iconGlyph?: string
  iconColor?: string
  iconSprite?: IconSprite
}

function SkillReferenceIcon({
  reference,
  resolve,
  refresh,
}: PropsRuntime<'conversation.input.reference.icon'> & {
  resolve(name: string): SkillRecord | undefined
  refresh(): Promise<void>
}) {
  const name = reference.startsWith('/') ? reference.slice(1) : reference
  const [, setTick] = useState(0)
  const record = resolve(name)
  useEffect(() => {
    if (record) return
    let active = true
    void refresh().then(() => { if (active) setTick(v => v + 1) }, () => undefined)
    return () => { active = false }
  }, [name, record, refresh])
  return createElement(
    'span',
    { className: styles.referenceMark },
    createElement(SkillMark, { icon: record?.skill.icon, source: record?.skill.source, small: true }),
  )
}

/** Register + / / popups for Skills and MCP with unified avatars and composer reference icons. */
export function selectors(ctx: Context): void {
  const t = ctx.locale.bind('actvero.hub')
  const bridges = window as Window & { actveroSkills?: Bridge; actveroConnectors?: Bridge }
  const requireBridge = (name: 'actveroSkills' | 'actveroConnectors'): Bridge => {
    const bridge = bridges[name]
    if (!bridge) throw new Error(name === 'actveroSkills' ? 'skill_unavailable' : 'connector_unavailable')
    return bridge
  }

  // Keep a warm client-side map of enabled skill metadata for synchronous / menu avatars and composer chips.
  const skillByName = new Map<string, SkillRecord>()
  const glyphByKey = new Map<string, ReturnType<typeof skillMenuGlyph>>()
  const refreshSkillCache = (): Promise<void> => {
    if (!bridges.actveroSkills) return Promise.resolve()
    return bridges.actveroSkills.request('state').then((raw) => {
      const state = raw as SkillState
      skillByName.clear()
      for (const row of state.items ?? []) {
        if (row.enabled && row.status !== 'unavailable') skillByName.set(row.skill.name, row)
      }
    }, () => undefined)
  }
  const cachedGlyph = (record: SkillRecord) => {
    const icon = record.skill.icon
    const key = JSON.stringify([record.skill.id, icon?.image, icon?.glyph, icon?.color, icon?.sprite?.src, record.skill.source])
    const existing = glyphByKey.get(key)
    if (existing) return existing
    const next = skillMenuGlyph(record.skill.icon, record.skill.source)
    glyphByKey.set(key, next)
    return next
  }

  ctx.effect(() => {
    refreshSkillCache()
    const off = bridges.actveroSkills?.subscribe?.(refreshSkillCache)
    return () => {
      off?.()
      skillByName.clear()
      glyphByKey.clear()
    }
  }, 'actvero: skill avatar cache')

  ctx.on('ui-skill/candidate-meta', (name) => {
    const record = skillByName.get(name)
    if (!record) return undefined
    return {
      ...(record.skill.display_name && record.skill.display_name !== name ? { label: record.skill.display_name } : {}),
      icon: cachedGlyph(record),
    }
  })

  ctx.get('slots')?.inject('conversation.input.reference.icon', () => ctx.slots.register({
    name: 'conversation.input.reference.icon',
    key: 'skill',
    inject: () => ({ resolve: (name: string) => skillByName.get(name), refresh: refreshSkillCache }),
  }, SkillReferenceIcon))

  for (const tab of ['skills', 'connectors'] as const) {
    ctx.effect(() => ctx.commandUi.register({
      name: tab === 'skills' ? 'skill' : 'mcp',
      section: 'add',
      launcherOnly: tab === 'skills',
      label: () => t(tab),
      description: () => t(tab === 'skills' ? 'skillHelp' : 'connectorHelp'),
      icon: tab === 'skills' ? IconSkillOutlineMedium : IconLinkOutlineMedium,
      available: () => !!(tab === 'skills' ? bridges.actveroSkills : bridges.actveroConnectors),
      ui: {
        kind: 'popupSelect',
        searchLabels: () => ({ placeholder: t(tab), empty: t('empty'), noResults: t('noResults') }),
        options: async (session, signal) => {
          if (tab === 'skills') {
            const [state, catalog] = await Promise.all([
              requireBridge('actveroSkills').request('state') as Promise<SkillState>,
              nativeSkills(ctx, session.sessionId, signal),
            ])
            signal.throwIfAborted()
            skillByName.clear()
            for (const row of state.items ?? []) {
              if (row.enabled && row.status !== 'unavailable') skillByName.set(row.skill.name, row)
            }
            return catalog.map((skill) => {
              const record = state.items.find(r => r.skill.name === skill.name && r.enabled && r.status !== 'unavailable')
              return {
                id: skill.name,
                label: record?.skill.display_name || skill.name,
                icon: record ? cachedGlyph(record) : skillMenuGlyph(undefined, 'local'),
                detail: skill.description,
                group: {
                  name: record?.skill.source === 'platform' ? 'platform' : 'local',
                  label: t(record?.skill.source === 'platform' ? 'platformSkills' : 'localSkills'),
                },
              }
            })
          }
          const state = await requireBridge('actveroConnectors').request('state', { sessionId: session.sessionId }) as McpState
          if (state.rows) {
            signal.throwIfAborted()
            return state.rows.map(row => ({
              id: row.id,
              label: row.name,
              icon: mcpMenuGlyph(row),
              detail: [row.description, t(state.ready.includes(row.id) ? 'connected' : 'disconnected')].filter(Boolean).join(' · '),
              toggle: {
                checked: row.required || state.enabled.includes(row.id),
                disabled: row.required,
                ...(row.required ? { title: t('requiredConnector') } : {}),
              },
            }))
          }
          const settled = await Promise.allSettled(
            state.added.map(async id => await requireBridge('actveroConnectors').request('detail', { id }) as Mcp),
          )
          signal.throwIfAborted()
          return settled.flatMap(r => r.status === 'fulfilled'
            ? [{
              id: r.value.id,
              label: r.value.display_name,
              icon: mcpMenuGlyph({
                name: r.value.display_name,
                icon: r.value.icon,
                iconGlyph: r.value.iconGlyph,
                iconColor: r.value.iconColor,
                iconSprite: r.value.iconSprite,
              }),
              detail: r.value.description,
              toggle: { checked: state.enabled.includes(r.value.id) },
            }]
            : [])
        },
        onSelect: async (option, session) => {
          if (tab === 'skills') {
            const row = (await nativeSkills(ctx, session.sessionId)).find(r => r.name === option.id)
            if (!row) throw new Error('skill_unavailable')
            insertSkill(ctx, session.sessionId, { name: row.name, label: option.label })
          } else {
            const state = await requireBridge('actveroConnectors').request('state', { sessionId: session.sessionId }) as McpState
            await requireBridge('actveroConnectors').request('select', {
              id: option.id,
              sessionId: session.sessionId,
              enabled: !state.enabled.includes(option.id),
            })
          }
        },
      },
    }))
  }
}
