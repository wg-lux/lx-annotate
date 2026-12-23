// @vitest-environment node
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { preprocessCSS, resolveConfig } from 'vite'
import { expect, it } from 'vitest'
import { dashboardTheme } from '@/assets/dashboardTheme'

const dashboard = resolve('src/assets/css/material-dashboard.css')
const config = resolveConfig(
  { configFile: false, css: { postcss: { plugins: [dashboardTheme] } } },
  'build'
)

it('preserves the LX theme in the installed dashboard and keeps vendor variables intact', async () => {
  const { code: css } = await preprocessCSS(
    readFileSync(dashboard, 'utf8'),
    dashboard,
    await config
  )
  expect(css).toContain('--bs-primary: #596CFF')
  expect(css).toContain('--bs-primary-rgb: 233, 30, 99')
  expect(css).toContain('rgba(89, 108, 255, 0.25)')
  expect(css).toContain('linear-gradient(195deg, #50874e 0%, #004953 100%)')
  expect(css).toContain('.form-check-input:focus {\n  border-color: var(--bs-secondary)')
  expect(css).toContain("font-family: 'Corporation Games', sans-serif")
  expect(css).not.toContain('.card:hover[data-animation="true"] .card-header')
  expect(css).not.toContain('dashboard-free.css.map')
})

it('leaves matching colors and selectors in other stylesheets alone', async () => {
  const original = '.form-check-input { color: #e91e63; border: none }'
  const { code: css } = await preprocessCSS(
    original,
    resolve('src/assets/custom-overrides.css'),
    await config
  )
  expect(css).toBe(original)
})
