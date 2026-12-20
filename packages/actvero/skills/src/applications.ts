/** Bundled application releases served by Main until the platform catalog is available. */
import type { LocalSkills } from './local.ts'
import { ApplicationCli } from './application-cli.ts'
import { digest, fail } from './package.ts'

interface Listing {
  name: string
  description: string
  examples: [string, string, string]
}

interface Release {
  id: string
  category: 'office' | 'documents' | 'data' | 'media'
  cli?: 'ffmpeg'
  zh: Listing
  en: Listing
  instructions: string
}

const releases: readonly Release[] = [
  {
    id: 'minutes', category: 'office',
    zh: { name: '会议纪要', description: '整理会议记录，跟进决议和待办', examples: [
      '把这份会议记录整理成决议和待办清单。', '列出会上还没解决的问题和需要确认的人。', '根据这次会议，起草一封给参会人的跟进邮件。',
    ] },
    en: { name: 'Meeting notes', description: 'Turn transcripts into decisions and action items', examples: [
      'Summarize the decisions and actions from these notes.', 'List open questions and who can answer them.', 'Draft a follow-up email to the attendees.',
    ] },
    instructions: 'Turn supplied notes into decisions, open questions and actions. Separate suggestions from agreements. For each action report the owner, deadline and source passage when available. Mark unknowns explicitly. Draft follow-ups without sending them.',
  },
  {
    id: 'weekly', category: 'office',
    zh: { name: '项目周报', description: '汇总进度、风险和下周计划', examples: [
      '把这周的项目记录整理成一页周报。', '对照上周计划，找出延期的事项和阻塞原因。', '把进度整理成适合在团队群里发的简报。',
    ] },
    en: { name: 'Weekly updates', description: 'Summarize progress, risks and next steps', examples: [
      'Turn this project log into a one-page weekly report.', 'Compare progress with last week’s plan and flag delays.', 'Draft a short project update for the team channel.',
    ] },
    instructions: 'Establish the reporting period. Group evidence by outcome, not by author. Compare planned and actual milestones, separate delivered work from work in progress, and flag risks, requests for help and next dates. Keep unverified claims out of the summary.',
  },
  {
    id: 'review', category: 'documents',
    zh: { name: '文档审阅', description: '检查表述、遗漏和前后矛盾', examples: [
      '检查这份提案，找出不清楚的句子并给出改写。', '对照这两个版本，列出影响交付的改动。', '检查需求文档中缺少的验收条件。',
    ] },
    en: { name: 'Document review', description: 'Find ambiguities, gaps and inconsistencies', examples: [
      'Review this proposal and rewrite unclear sentences.', 'Compare these versions for changes that affect delivery.', 'Find missing acceptance criteria in these requirements.',
    ] },
    instructions: 'Review the supplied document against its audience and intended outcome. Group issues by impact. Give the section, a short excerpt, the issue and a concrete revision for each finding. Preserve factual meaning. Flag missing evidence and unresolved contradictions.',
  },
  {
    id: 'research', category: 'documents',
    zh: { name: '专题调研', description: '对比多份资料，追溯结论出处', examples: [
      '根据这些资料，整理行业趋势并标注出处。', '对比这几份方案的成本、适用场景和局限。', '把调研材料里相互矛盾的说法列出来。',
    ] },
    en: { name: 'Research brief', description: 'Compare sources and trace findings to evidence', examples: [
      'Summarize industry trends and cite the supplied sources.', 'Compare costs, use cases and trade-offs across these proposals.', 'Find conflicting claims in these materials.',
    ] },
    instructions: 'Clarify the research question and time range. Organize evidence by claim across available sources. Cite the source and date for each finding, distinguish reported facts from interpretations, and explain conflicts, missing data and confidence. Never invent sources.',
  },
  {
    id: 'sales', category: 'data',
    zh: { name: '销售分析', description: '追踪销售漏斗，定位业绩变化', examples: [
      '按地区对比本月和上月的销售额，解释主要变化。', '分析商机漏斗，找出流失最严重的阶段。', '根据订单明细，列出需要重点跟进的客户。',
    ] },
    en: { name: 'Sales insights', description: 'Track the pipeline and explain changes in revenue', examples: [
      'Compare monthly sales by region and explain the largest changes.', 'Find the biggest drop-off in this sales funnel.', 'Identify customers to follow up with from these orders.',
    ] },
    instructions: 'Identify the time window, stage definitions, currency and grain of the sales data. Exclude duplicates and distinguish orders from revenue. Show denominators for conversion rates and reconcile totals. Separate observed changes from possible causes and prioritize follow-ups by evidence.',
  },
  {
    id: 'table', category: 'data',
    zh: { name: '表格整理', description: '核对重复项，统一字段和格式', examples: [
      '检查这份表格里的重复项和缺失值。', '把这些表格按客户编号合并，列出无法匹配的记录。', '统一日期和金额格式，保留原始列供核对。',
    ] },
    en: { name: 'Table cleanup', description: 'Check duplicates and normalize columns', examples: [
      'Find duplicates and missing values in this table.', 'Join these tables by customer ID and report unmatched rows.', 'Standardize dates and amounts, preserving the original columns.',
    ] },
    instructions: 'Inspect headers, row counts, identifiers, nulls and sample values. Resolve locale and unit ambiguity before conversion. Keep identifiers as text. Preserve originals, report transformations and unmatched records, and reconcile row counts and totals before presenting the result.',
  },
  {
    id: 'video', category: 'media', cli: 'ffmpeg',
    zh: { name: '视频处理', description: '使用 FFmpeg 在本机剪辑、压缩视频和提取音频', examples: [
      '把这段视频压缩到 20 MB 以内，尽量保留画质。', '截取视频的前 30 秒，另存为 MP4。', '提取视频中的音频，保存为 MP3。',
    ] },
    en: { name: 'Video tools', description: 'Trim, compress and extract audio locally with FFmpeg', examples: [
      'Compress this video to under 20 MB while preserving quality.', 'Save the first 30 seconds as a new MP4.', 'Extract the audio from this video as an MP3.',
    ] },
    instructions: 'Use the locally installed FFmpeg for the requested edit. On macOS, if FFmpeg is missing from PATH, check /opt/homebrew/bin/ffmpeg and /usr/local/bin/ffmpeg. Confirm the input and output if ambiguous. Use only authorized local files. Check the available streams and duration before choosing codecs and bitrates. Use -n and a new output filename to preserve the original. Verify the resulting file and report its path, size and duration. If FFmpeg is unavailable, ask the user to check the dependency in Video tools. Do not install software or upload media.',
  },
]

const version = '1.0.0'

function skillPackage(release: Release) {
  const name = 'actvero-app-' + release.id
  const bytes = new TextEncoder().encode([
    '---', 'name: ' + name, 'description: ' + release.en.description, 'disable-model-invocation: true',
    'metadata:', '  version: "' + version + '"', '---', '',
    'Use the user’s language. Work only from the supplied content and authorized sources. If required data is missing, ask for it.',
    release.instructions, '',
  ].join('\n'))
  return { name, bytes }
}

/** Return localized listings and verified, device-local installation identities.
 * @param local Native installation owner.
 * @param language Requested display language.
 * @param scope Digest identifying the current account's service preferences.
 * @param cli Main-owned availability of local commands.
 * @returns Listings without package contents or credentials.
 */
export async function applications(local: LocalSkills, language: string, scope = digest(''), cli = new ApplicationCli()) {
  const installed = await local.applicationState(scope)
  return Promise.all(releases.map(async (release) => {
    const { name, bytes } = skillPackage(release)
    const row = installed.find(item => item.name === name)
    const files = row?.files
    const owned = files?.length === 1 && files[0]?.path === 'SKILL.md' && files[0].sha256 === digest(bytes)
    return {
      id: release.id, category: release.category, version, skill: name,
      ...(release.cli ? { cli: await cli.view(!!row && owned) } : {}),
      ...release[language === 'zh' ? 'zh' : 'en'],
      ...(row && owned ? { installation: {
        id: row.id, enabled: row.enabled, versionId: row.versionId, scope, serviceId: row.serviceId,
      } } : {}),
      conflict: !!row && !owned,
    }
  }))
}

/** Resolve only the CLI declared by a bundled application.
 * @param id Selected release ID.
 * @returns Built-in dependency identifier.
 */
export function applicationDependency(id: string) {
  return releases.find(release => release.id === id)?.cli ?? fail('invalid_input')
}

/**
 * Inspect the same release bytes the installer verifies, before or after installation.
 * @param id Application identifier from the bundled catalog.
 * @returns The public skill sources and server declarations for this release.
 */
export function applicationDetail(id: string) {
  const release = releases.find(item => item.id === id)
  if (!release) return fail('invalid_input')
  const { name, bytes } = skillPackage(release)
  return { skills: [{ name, entrypoint: 'SKILL.md', content: new TextDecoder().decode(bytes) }], servers: [] }
}

/** Import only the bundled release selected by ID through the native skill installer.
 * @param local Local package verifier, installer and Host synchronizer.
 * @param id Application identifier from the catalog.
 * @param cli Local command verification for this Main instance.
 */
export async function installApplication(local: LocalSkills, id: string, cli: ApplicationCli): Promise<void> {
  const release = releases.find(item => item.id === id)
  if (!release) return fail('invalid_input')
  if (release.cli && (await cli.view(false)).status !== 'ready') return fail('application_cli_required')
  const { bytes, name } = skillPackage(release)
  const preview = await local.previewFiles(new Map([['SKILL.md', bytes]]), name)
  try { await local.install(preview.token) }
  finally { local.discard(preview.token) }
}
