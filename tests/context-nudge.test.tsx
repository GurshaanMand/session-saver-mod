// Feature 2: the 60% / 85% context notices, each shown once.
import { expect } from 'claude-code/testing'

import { CONFIG } from '../hooks/config.ts'
import { fakeSession, featureTest } from './stubs.ts'

const nudgeTest = featureTest('contextNudge')
const WARN = CONFIG.context.warnPercent
const DANGER = CONFIG.context.dangerPercent

const BAND = { plugin: 'session-saver-mod', component: 'AbovePrompt' } as const
const BAND_PROPS = { hasSurvey: false, isWorking: false, maxRows: 10, bodyColumns: 80 } as any

// Claude Code measuring the session with the context this full.
function measure($: any, percent: number) {
  return $.session.measure({
    context: { tokens: percent * 2000, percent, window: 200_000 },
    rateLimits: [],
    changed: ['context'],
  })
}

// Beneath the mod, Claude Code's own band: an empty box.
function engineDrawsNothing(on: any) {
  on('ui.render', ($: any, e: any) => {
    const { Box } = $.ui.resolve(e)
    return <Box />
  })
}

// The band's text right now, or undefined when the mod draws nothing there.
async function bandText($: any, surface: 'terminal' | 'desktop'): Promise<string | undefined> {
  const ui = await $.ui.mount({ ...BAND, surface, props: BAND_PROPS })
  const text = (await ui.find({ type: 'Text' }))?.text
  await ui.unmount()
  return text
}

nudgeTest('nothing below the first threshold', async ($, on) => {
  fakeSession(on)
  on('session.measure', ($, e) => ({ changed: e.changed }))
  engineDrawsNothing(on)
  await measure($, WARN - 1)
  expect(await bandText($, 'terminal')).toBeUndefined()
})

nudgeTest('yellow at the first threshold, once; red at the second, once', async ($, on) => {
  fakeSession(on)
  on('session.measure', ($, e) => ({ changed: e.changed }))
  engineDrawsNothing(on)

  for (const surface of ['terminal', 'desktop'] as const) {
    await measure($, WARN)
    const ui = await $.ui.mount({ ...BAND, surface, props: BAND_PROPS })
    const yellow = await ui.find({ type: 'Text' })
    expect(yellow?.text).toContain(`Context ${WARN}% full. Run /compact`)
    expect(yellow?.props.color).toBe('warning')

    // Dismissed, then measured again above the threshold: it does not come back.
    await ui.press({ key: 'dismiss-context-notice' })
    await ui.unmount()
    await measure($, DANGER - 1)
    expect(await bandText($, surface)).toBeUndefined()

    // Past the second: the red notice.
    await measure($, DANGER)
    const red = await $.ui.mount({ ...BAND, surface, props: BAND_PROPS })
    const redText = await red.find({ type: 'Text' })
    expect(redText?.text).toContain(`Context ${DANGER}% full. Ask Claude for a short summary`)
    expect(redText?.props.color).toBe('error')
    await red.press({ key: 'dismiss-context-notice' })
    await red.unmount()
    await measure($, DANGER + 1)
    expect(await bandText($, surface)).toBeUndefined()

    // After /compact the context drops: both notices are armed again.
    await measure($, WARN - 20)
  }
})

nudgeTest('jumping straight past the second threshold shows only the red notice', async ($, on) => {
  fakeSession(on)
  on('session.measure', ($, e) => ({ changed: e.changed }))
  engineDrawsNothing(on)
  await measure($, DANGER + 2)
  expect(await bandText($, 'terminal')).toContain(`Context ${DANGER + 2}% full. Ask Claude`)
})
