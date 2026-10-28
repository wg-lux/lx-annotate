import { readdirSync, readFileSync } from 'node:fs'
import { relative, resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

const SOURCE_ROOT = resolve(process.cwd(), 'src')
const CENTRAL_API_BOUNDARY = resolve(SOURCE_ROOT, 'api/axiosInstance.ts')
const SOURCE_EXTENSIONS = new Set(['.ts', '.tsx', '.vue'])
const DIRECT_COMPATIBILITY_PREFIX = /(["'`])\/(?:api|base_api)\//g

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = resolve(directory, entry.name)
    if (entry.isDirectory()) {
      return entry.name === '__tests__' ? [] : sourceFiles(path)
    }
    const extension = entry.name.slice(entry.name.lastIndexOf('.'))
    if (
      !SOURCE_EXTENSIONS.has(extension) ||
      entry.name.includes('.test.') ||
      entry.name.includes('.spec.')
    ) {
      return []
    }
    return [path]
  })
}

describe('API prefix contract', () => {
  afterEach(() => vi.unstubAllEnvs())

  it.each([
    ['endoreg-api/', '/endoreg-api/media/videos/7/download/'],
    ['/api/endoreg-api/', '/api/endoreg-api/media/videos/7/download/'],
    ['/', '/media/videos/7/download/']
  ])('joins export paths with the configured %s prefix', async (prefix, expected) => {
    vi.resetModules()
    vi.stubEnv('VITE_ENDOREG_API_PREFIX', prefix)
    const { r } = await import('../axiosInstance')
    expect(r('/media/videos/7/download/')).toBe(expected)
  })

  it('uses the legacy API prefix when the canonical prefix is absent', async () => {
    vi.resetModules()
    vi.stubEnv('VITE_ENDOREG_API_PREFIX', undefined)
    vi.stubEnv('VITE_API_PREFIX', '/api/')
    const { r } = await import('../axiosInstance')
    expect(r('media/videos/7/annotations.csv')).toBe('/api/media/videos/7/annotations.csv')
  })

  it('keeps compatibility prefixes inside the central API boundary', () => {
    const violations = sourceFiles(SOURCE_ROOT)
      .filter((path) => path !== CENTRAL_API_BOUNDARY)
      .flatMap((path) => {
        const source = readFileSync(path, 'utf8')
        return Array.from(source.matchAll(DIRECT_COMPATIBILITY_PREFIX), (match) => {
          const line = source.slice(0, match.index).split('\n').length
          return `${relative(SOURCE_ROOT, path)}:${String(line)}:${match[0]}`
        })
      })

    expect(violations).toEqual([])
  })
})
