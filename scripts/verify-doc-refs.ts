/**
 * Verify root-relative documentation paths in repo-authored TypeScript. The
 * textual scan covers `docs/`, `actvero/docs/` and `.agents/notes/`, requires the
 * extension, checks matching string literals too, and excludes built
 * declarations and vendored source.
 */

import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { findReferenceViolations, uniqueRepoFiles, type ReferenceViolation as Violation } from './repo-files.ts'

/** Repo-authored TypeScript that may cite docs in comments. */
const PATTERNS = ['packages/**/*.ts']

/** Paths excluded from the scan: built output and vendored upstream source. */
const isExcluded = (p: string): boolean =>
  p.includes('/lib/') || p.endsWith('.d.ts') || p.startsWith('vendor/')

/** A non-first `lib` segment puts `/lib/` in every path below the directory, so the walker skips it. */
const isExcludedDirectory = (dir: string): boolean => dir.split('/').slice(1).includes('lib')

/** Root-relative Markdown path token, excluding trailing prose. */
const DOC_REF = /(?:\b(?:actvero\/)?docs|\.agents\/notes)\/[A-Za-z0-9._/-]+\.md/g

/**
 * Resolve documentation references in a TypeScript file against the owning documentation tree.
 * @param root - Repository root.
 * @param absPath - Absolute source file path.
 * @returns Missing references and their source lines.
 */
export function findDocReferenceViolations(root: string, absPath: string): Violation[] {
  return findReferenceViolations(root, absPath, DOC_REF, ref => ref, ref => !existsSync(resolve(root, ref)))
}

if (import.meta.main) {
  const root = resolve(import.meta.dirname, '..')
  const files = uniqueRepoFiles(root, PATTERNS, isExcluded, isExcludedDirectory)
  const all = files.flatMap(file => findDocReferenceViolations(root, file.abs))
  if (all.length === 0) {
    console.log(`verify-doc-refs: ${files.length} file(s) checked, all documentation references resolve.`)
  } else {
    console.error('verify-doc-refs: broken documentation references found in source comments (target does not exist):')
    for (const v of all) console.error(`  ${v.file}:${v.line}  ${v.ref}`)
    process.exitCode = 1
  }
}
