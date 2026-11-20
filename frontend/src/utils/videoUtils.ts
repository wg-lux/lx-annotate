// src/utils/videoHelpers.ts
export const translationMap = {
  appendix: 'Appendix',
  blood: 'Blut',
  diverticule: 'Divertikel',
  grasper: 'Greifer',
  ileocaecalvalve: 'Ileozäkalklappe',
  ileum: 'Ileum',
  low_quality: 'Niedrige Bildqualität',
  nbi: 'Narrow Band Imaging',
  needle: 'Nadel',
  outside: 'Außerhalb',
  polyp: 'Polyp',
  snare: 'Snare',
  water_jet: 'Wasserstrahl',
  wound: 'Wunde'
} as const

export type LabelKey = keyof typeof translationMap

const translationsByLabel = new Map<string, string>(Object.entries(translationMap))

export function getTranslationForLabel(label: string, displayName?: string | null): string {
  return displayName || translationsByLabel.get(label) || label
}

const colourMap: Record<string, string> = {
  outside: '#e74c3c',
  polyp: '#f39c12',
  needle: '#3498db',
  blood: '#e74c3c',
  snare: '#9b59b6',
  grasper: '#2ecc71',
  water_jet: '#1abc9c',
  appendix: '#f1c40f',
  ileum: '#e67e22',
  diverticule: '#34495e',
  ileocaecalvalve: '#95a5a6',
  nbi: '#8e44ad',
  low_quality: '#7f8c8d',
  wound: '#c0392b'
}
export function getColorForLabel(label: string): string {
  return colourMap[label] ?? '#95a5a6'
}

const TWO_DIGIT_STRINGS = Array.from({ length: 60 }, (_, index) =>
  index < 10 ? `0${String(index)}` : String(index)
)

export const formatTime = (seconds: number): string => {
  if (!Number.isFinite(seconds) || seconds <= 0) {
    return '00:00'
  }

  const wholeSeconds = Math.floor(seconds)
  const mins = Math.floor(wholeSeconds / 60)
  const secs = wholeSeconds - mins * 60
  const minsText = mins < 10 ? `0${String(mins)}` : String(mins)
  return `${minsText}:${TWO_DIGIT_STRINGS[secs]}`
}
