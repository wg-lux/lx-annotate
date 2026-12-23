import type { Plugin } from 'postcss'

// Replace the dashboard's built-in colors before the night palette is derived.
// More specific shadow values take precedence over the shared primary RGB.
const colors = new Map([
  ['#e91e63', '#596CFF'],
  ['#7b809a', '#2d3047'],
  ['#4CAF50', '#50874e'],
  ['#1A73E8', '#004953'],
  ['#F44335', '#D72638'],
  ['#ed4b82', '#007BFF'],
  ['#c1134e', '#2D3047'],
  ['rgba(233, 30, 99, 0.15)', 'rgb(89,108,255)'],
  ['rgba(233, 30, 99, 0.2)', 'rgba(89,108,255,0.2)'],
  ['233, 30, 99,', '89, 108, 255,']
])

const gradient = (from: string, to = from) => ({
  'background-image': `linear-gradient(195deg, ${from} 0%, ${to} 100%)`
})

// Keep each declaration in its original cascade position, including media queries.
type Overrides<T> = Partial<Record<string, T>>
const overrides: Overrides<Overrides<string>> = {
  ':root': { '--bs-body-bg-rgb': '56, 61, 88' },
  '.form-check-input': { border: 'black' },
  '.form-check-input:focus': { 'border-color': 'var(--bs-secondary)' },
  '.alert-secondary': { '--bs-alert-color': '#fff', ...gradient('#606775', '#3f4855') },
  '.alert-secondary .alert-link': { color: '#fff' },
  '.bg-gradient-primary': gradient('#596CFF', '#2D3047'),
  '.bg-gradient-secondary': gradient('#2D3047', '#000000'),
  '.bg-gradient-success': gradient('#50874e', '#004953'),
  '.bg-gradient-info': gradient('#596CFF', '#2D3047'),
  '.bg-gradient-warning': gradient('#D72638'),
  '.bg-gradient-danger': gradient('#D72638'),
  '.bg-gradient-light': gradient('#596CFF')
}

export const dashboardTheme: Plugin = {
  postcssPlugin: 'lx-dashboard-theme',
  Once(root) {
    const file = root.source?.input.file?.split('\\').join('/')
    if (!file?.endsWith('/src/assets/css/material-dashboard.css')) return

    // The distributed CSS references an unpublished source map.
    root.walkComments((comment) => {
      if (comment.text === '# sourceMappingURL=dashboard-free.css.map') comment.remove()
    })
    root.walkRules((rule) => {
      if (rule.selector === '.card:hover[data-animation="true"] .card-header') {
        rule.remove()
        return
      }
      if (rule.selector === '.footer .nav-link') {
        rule.append({ prop: 'margin-top', value: 'auto', source: rule.source })
      }
      if (rule.selectors.includes('.navbar-vertical .navbar-brand-img')) {
        rule.walkDecls('max-height', (decl) => {
          decl.value = '20rem'
        })
        rule.append({
          prop: 'font-family',
          value: "'Corporation Games', sans-serif",
          source: rule.source
        })
      }
      const properties = overrides[rule.selector]
      rule.walkDecls((decl) => {
        decl.value = properties?.[decl.prop] ?? decl.value
        for (const [from, to] of colors) {
          if (decl.value.includes(from)) decl.value = decl.value.split(from).join(to)
        }
      })
    })
  }
}
