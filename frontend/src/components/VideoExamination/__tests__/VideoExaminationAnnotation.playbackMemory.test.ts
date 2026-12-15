import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const componentSource = readFileSync(
  resolve(process.cwd(), 'src/components/VideoExamination/VideoExaminationAnnotation.vue'),
  'utf8'
)

describe('VideoExaminationAnnotation playback updates', () => {
  it('coalesces timeupdate events into one bounded UI timer', () => {
    expect(componentSource).toMatch(
      /const PLAYBACK_UI_UPDATE_INTERVAL_MS = 100[\s\S]*?let playbackUiUpdateTimer: ReturnType<typeof setTimeout> \| null = null/
    )
    expect(componentSource).toMatch(
      /const handleTimeUpdate = \(\): void => \{\s+schedulePlaybackUiUpdate\(\)\s+\}/
    )
    expect(componentSource).toMatch(
      /if \(playbackUiUpdateTimer !== null\) \{\s+return\s+\}/
    )
  })

  it('flushes playback time for pause, end, explicit seek, and annotation marking', () => {
    expect(componentSource).toMatch(
      /const onVideoPause = \(\): void => \{[\s\S]*?flushPlaybackUiUpdate\(\)[\s\S]*?\}/
    )
    expect(componentSource).toMatch(
      /const onVideoEnded = \(\): void => \{[\s\S]*?flushPlaybackUiUpdate\(\)[\s\S]*?\}/
    )
    expect(componentSource).toMatch(
      /const seekToTime = \(time: number\): void => \{[\s\S]*?cancelPlaybackUiUpdate\(\)[\s\S]*?currentTime\.value = time/
    )
    expect(componentSource).toMatch(
      /const startLabelMarking = \(\): void => \{[\s\S]*?flushPlaybackUiUpdate\(\)[\s\S]*?labelMarkingStart\.value = currentTime\.value/
    )
  })
})
