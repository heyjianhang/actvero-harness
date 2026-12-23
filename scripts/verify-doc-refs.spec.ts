import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { findDocReferenceViolations } from './verify-doc-refs.ts'

it('resolves product guides separately from same-named DSH documents and agent notes', () => {
  const root = mkdtempSync(join(tmpdir(), 'doc-refs-'))
  try {
    for (const path of ['actvero/docs', 'docs', '.agents/notes']) mkdirSync(join(root, path), { recursive: true })
    for (const path of ['actvero/docs/product.zh.md', 'docs/core.md', '.agents/notes/intro.md']) writeFileSync(join(root, path), '# Guide\n')
    const source = join(root, 'examples.ts')
    writeFileSync(source, [
      "new URL('../../actvero/docs/product.zh.md', import.meta.url)",
      '// docs/core.md and .agents/notes/intro.md',
      '// actvero/docs/core.md',
      '// docs/product.zh.md',
      '// .agents/notes/missing.md',
    ].join('\n'))
    expect(findDocReferenceViolations(root, source)).toEqual([
      { file: 'examples.ts', line: 3, ref: 'actvero/docs/core.md' },
      { file: 'examples.ts', line: 4, ref: 'docs/product.zh.md' },
      { file: 'examples.ts', line: 5, ref: '.agents/notes/missing.md' },
    ])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
