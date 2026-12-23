/** Built-in authoritative skill-creator bundled with Actvero Harness and enabled by default. */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Installed, InstalledSkillDefinition, Skill, SkillDetail } from './contracts.ts'
import { digest, parseSkill } from './package.ts'

export const BUNDLED_SKILL_CREATOR_ID = 'bundled-skill-creator'
export const BUNDLED_SKILL_CREATOR_NAME = 'skill-creator'
const BUNDLED_VERSION = '1.0.0'

const SPARKLE_GLYPH = 'data:image/svg+xml;base64,' + Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="#ffffff"><path d="M12 2l2.1 6.1L20 10.2l-5.9 2.1L12 18.4l-2.1-6.1L4 10.2l5.9-2.1L12 2zm7 12l1.1 3 3 1.1-3 1.1L19 22l-1.1-2.8-3-1.1 3-1.1L19 14z"/></svg>',
  'utf8',
).toString('base64')

const SKILL_CREATOR_MD = `---
name: skill-creator
description: "Create, refine, and install reusable Agent Skills for Actvero Harness following the Agent Skills standard. Use whenever the user asks to create a new skill, turn a repeatable workflow or prompt into a skill, improve an existing SKILL.md, or add a custom skill into My skills."
metadata:
  version: "1.0.0"
---

# Skill Creator (Actvero Harness)

Guide the user from a rough idea to a clean, high-recall, installable Agent Skill, and add it directly to **My skills** in Actvero Harness.

## 1. Clarify the Workflow

If the user's request still contains template placeholders (such as \`【...】\` or \`[...]\`) or leaves key details ambiguous, ask **at most 3–4 concise, concrete questions** before drafting:

1. **Goal & trigger scenarios**: What exact task should this skill handle, and what phrases or files indicate it should be used?
2. **Typical inputs**: Plain text, pasted notes, workspace files, spreadsheets, code, or logs?
3. **Expected output & workflow**: Fixed template/checklist, multi-step procedure, or open-ended review criteria?
4. **Extra resources (optional)**: Does it need helper scripts (\`scripts/\`), reference tables (\`references/\`), or templates (\`assets/\`)?

If the user has already provided enough detail, skip straight to designing and creating the skill.

## 2. Design to the Agent Skills Standard

Follow these principles (adapted from the canonical \`skill-creator\` specification):

- **Valid identifier (\`name\`)**:
  - Lowercase ASCII letters, digits, and single hyphens (\`kebab-case\`, max 64 chars), e.g. \`meeting-minutes\`, \`invoice-checker\`.
  - Never use reserved slash-command names: \`compact\`, \`export\`, \`feedback\`, \`goal\`, \`model\`, \`permission\`, \`plan\`, \`mcp\`.
- **High-recall \`description\` (most important field)**:
  - Models tend to under-trigger vague skills. Write a crisp, explicit description covering **both what the skill does and when to trigger it** (concrete user phrases, file types, and contexts), within 1024 characters.
- **Progressive disclosure**:
  - Keep \`SKILL.md\` focused, scannable, and under ~300 lines.
  - Put large reference docs, schemas, or style guides in \`references/\` and instruct the agent when to read them.
  - Put reusable templates in \`assets/\` and deterministic helper scripts in \`scripts/\`.
- **Match freedom to fragility**:
  - *Low freedom*: Give exact commands/steps for fragile or strictly formatted tasks.
  - *Medium freedom*: Provide structured templates or checklists with clear placeholders.
  - *High freedom*: Give clear principles, decision rules, and acceptance criteria for creative or analytical tasks.
- **Guardrails & examples**:
  - Include a brief **Gotchas / Constraints** section (what *not* to do, how to handle missing data).
  - Include 1–2 short **Input → Output** examples showing the exact tone and structure.

### Standard Directory Layout

\`\`\`text
<skill-name>/
├── SKILL.md          # Required: YAML frontmatter (name, description) + concise instructions
├── references/       # Optional: domain rules, field specs, checklists loaded on demand
├── scripts/          # Optional: deterministic helper scripts
└── assets/           # Optional: output templates or sample files
\`\`\`

## 3. Create & Install Directly in Actvero Harness

1. **Write the skill files** into a clean folder in the current workspace, e.g. \`./skills/<skill-name>/SKILL.md\` (plus any \`references/\`, \`scripts/\`, or \`assets/\`).
2. **Verify quality** before installing:
   - YAML frontmatter parses cleanly with \`name\` and \`description\`.
   - No secrets, credentials, symlinks, or broken relative paths.
   - Instructions match the user's preferred language.
3. **Install into My skills using \`install_local_skill\`**:
   - Call the built-in tool \`install_local_skill\` with \`{ "path": "<path-to-skill-folder>" }\`.
   - If updating a local skill you just created with the same name, pass \`{ "path": "<path-to-skill-folder>", "replace": true }\`.
   - This runs Actvero Harness's native package validation (SHA-256 verification and Host registration) so the skill **appears immediately under Market → Skills → My skills** and becomes callable right away via \`/<skill-name>\` or the \`+\` menu.
4. **Report completion clearly**:
   - State the installed skill name (\`/<skill-name>\`), workspace source path, and key rules included.
   - Mention that if the user ever wants to share or import a skill package manually, they can also use **Market → Skills → Import skill** to pick any skill folder, \`SKILL.md\`, or \`.zip\` archive.
`

const BUNDLED_SHA = digest(SKILL_CREATOR_MD)
const BUNDLED_BYTES = Buffer.byteLength(SKILL_CREATOR_MD, 'utf8')

function skillMetadata(): Skill {
  return {
    id: BUNDLED_SKILL_CREATOR_ID,
    source: 'local',
    author: 'Actvero',
    name: BUNDLED_SKILL_CREATOR_NAME,
    display_name: '技能创建助手',
    description: '引导编写符合 Agent Skills 规范的新技能，并直接加入「我的技能」随时调用。',
    category: { id: 'local', name: '' },
    icon: {
      source: 'SparklingLine',
      color: 'violet',
      image: '',
      glyph: SPARKLE_GLYPH,
      sha256: BUNDLED_SHA,
    },
    revision: 1,
    current_version: {
      id: BUNDLED_SHA.slice(0, 36),
      version: BUNDLED_VERSION,
      sha256: BUNDLED_SHA,
      size: BUNDLED_BYTES,
      published_at: '',
      release_notes: '',
    },
  }
}

/** Manages default-enabled bundled skills and their persisted enablement preference. */
export class BundledSkills {
  private enabled?: boolean
  constructor(private readonly root: string) {}

  private prefsPath(): string {
    return join(this.root, 'bundled-prefs.json')
  }

  async isEnabled(): Promise<boolean> {
    if (this.enabled !== undefined) return this.enabled
    try {
      const raw = JSON.parse(await readFile(this.prefsPath(), 'utf8')) as Record<string, unknown>
      this.enabled = raw[BUNDLED_SKILL_CREATOR_ID] !== false
    } catch (_missing) {
      this.enabled = true
    }
    return this.enabled
  }

  async setEnabled(next: boolean): Promise<void> {
    this.enabled = next
    await mkdir(this.root, { recursive: true, mode: 0o700 })
    await writeFile(this.prefsPath(), JSON.stringify({ [BUNDLED_SKILL_CREATOR_ID]: next }), { mode: 0o600 })
  }

  async state(): Promise<Installed[]> {
    const skill = skillMetadata()
    return [{
      skill,
      version: skill.current_version,
      enabled: await this.isEnabled(),
      status: 'current',
    }]
  }

  detail(): SkillDetail {
    const skill = skillMetadata()
    return {
      ...skill,
      entrypoint: 'SKILL.md',
      skill_md: SKILL_CREATOR_MD,
      files: [{ path: 'SKILL.md', size: BUNDLED_BYTES, sha256: BUNDLED_SHA, previewable: true }],
    }
  }

  async hostList(ids?: readonly string[]) {
    if (ids && !ids.includes(BUNDLED_SKILL_CREATOR_ID)) return []
    if (!(await this.isEnabled())) return []
    const parsed = parseSkill(SKILL_CREATOR_MD, BUNDLED_SKILL_CREATOR_NAME)
    const skill = skillMetadata()
    return [{
      id: BUNDLED_SKILL_CREATOR_ID,
      name: BUNDLED_SKILL_CREATOR_NAME,
      description: parsed.description,
      versionId: skill.current_version.id,
      invocation: parsed.invocation,
    }]
  }

  async hostGet(id: string, versionId: string): Promise<InstalledSkillDefinition | undefined> {
    const skill = skillMetadata()
    if (id !== BUNDLED_SKILL_CREATOR_ID || versionId !== skill.current_version.id) return undefined
    if (!(await this.isEnabled())) return undefined
    const dir = join(this.root, 'bundled', BUNDLED_SKILL_CREATOR_NAME)
    const path = join(dir, 'SKILL.md')
    await mkdir(dir, { recursive: true, mode: 0o700 })
    try {
      const existing = await readFile(path, 'utf8')
      if (existing !== SKILL_CREATOR_MD) await writeFile(path, SKILL_CREATOR_MD, { mode: 0o600 })
    } catch (_missing) {
      await writeFile(path, SKILL_CREATOR_MD, { mode: 0o600 })
    }
    const parsed = parseSkill(SKILL_CREATOR_MD, BUNDLED_SKILL_CREATOR_NAME)
    return {
      ...parsed,
      source: 'bundled',
      provider: 'actvero-skills',
      path,
      resourceBase: { kind: 'directory', path: dir },
    }
  }
}
