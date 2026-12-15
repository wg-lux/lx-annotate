import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { env } from 'node:process'
import { fileURLToPath } from 'node:url'
import type { Plugin } from 'vite'
import { workflowTokens } from './src/api/mediaWorkflowTokens'

const timelineModule = 'virtual:segment-timeline-wasm'
const workflowModule = 'virtual:media-workflow-wasm'
const sourceFiles = new Map([
  ['\0' + timelineModule, './src/utils/segment_timeline.rs'],
  ['\0' + workflowModule, './src/api/media_workflow.rs']
])
const workflowTokensFile = fileURLToPath(new URL('./src/api/mediaWorkflowTokens.ts', import.meta.url))

function workflowCrate(outputDir: string, source: string): string {
  const vocabulary = Object.values(workflowTokens)
    .map((group) => `&[${group.map((token) => JSON.stringify(token)).join(', ')}]`)
    .join(',\n')
  const crate = join(outputDir, 'media_workflow.rs')
  writeFileSync(crate, `
const WORKFLOW_TOKENS: &[&[&str]] = &[${vocabulary}];
#[path = ${JSON.stringify(source)}]
mod validator;
`)
  return crate
}

export function rustWasm(): Plugin {
  return {
    name: 'lx-annotate-rust-wasm',
    resolveId(id) {
      const resolved = '\0' + id
      return sourceFiles.has(resolved) ? resolved : undefined
    },
    load(id) {
      const sourceFile = sourceFiles.get(id)
      if (!sourceFile) return
      const source = fileURLToPath(new URL(sourceFile, import.meta.url))
      this.addWatchFile(source)
      const outputDir = mkdtempSync(join(tmpdir(), 'lx-annotate-wasm-'))
      try {
        const output = join(outputDir, 'module.wasm')
        const isWorkflow = id === '\0' + workflowModule
        if (isWorkflow) this.addWatchFile(workflowTokensFile)
        const crate = isWorkflow ? workflowCrate(outputDir, source) : source
        const linker = env.LX_TIMELINE_WASM_LINKER
        execFileSync('rustc', [
          '--edition=2021', '--target=wasm32-unknown-unknown', '--crate-type=cdylib',
          '-C', 'opt-level=z', '-C', 'panic=abort', '-C', 'strip=symbols',
          ...(linker ? ['-C', `linker=${linker}`] : []),
          '-o', output, crate
        ])
        return `export default ${JSON.stringify(readFileSync(output, 'base64'))}`
      } finally {
        rmSync(outputDir, { recursive: true, force: true })
      }
    }
  }
}
