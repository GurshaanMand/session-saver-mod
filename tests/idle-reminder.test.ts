// Feature 7: hold a message after a long break when the context is big.
import { expect, test } from 'claude-code/testing'

import { CONFIG } from '../hooks/config.ts'
import { idleText } from '../hooks/features/idle-reminder.ts'
import { formatMinutes, formatTokens } from '../hooks/lib/format.ts'
import { answerAsk, captureLogs, fakeSession, featureTest } from './stubs.ts'

const COMPOSER = { kind: 'composer' } as const
const MIN = 60_000
const idleTest = featureTest('idleReminder')

// Derived from config.ts, so changing a threshold there doesn't break the tests.
const LIMIT = CONFIG.idle.idleMinutes
const BIG = CONFIG.idle.minContextTokens + 10_000

// The end of one of the main conversation's turns.
async function claudeResponds($: any, over: Record<string, unknown> = {}) {
  await $.turn.complete({ turnId: 't1', answer: 'done', durationMs: 1, isAborted: false, reason: 'answer', ...over })
}

// What reached the model: the bottom of prompt.submit records each text.
function sentPrompts(on: any): string[] {
  const sent: string[] = []
  on('prompt.submit', ($: any, e: any) => {
    sent.push(e.text)
    return { text: e.text }
  })
  on('turn.complete', ($: any, e: any) => ({ text: e.answer }))
  return sent
}

test('the reminder text has idle time, context size, cost and the cache note', () => {
  expect(idleText(14 * MIN, 152_000, 0.76)).toBe(
    'Idle for 14 min with 152K tokens of context. The prompt cache has likely expired, ' +
      'so this message re-sends the full context at full price (about $0.760).',
  )
})

idleTest('no reminder after a short break or with a small context', async ($, on) => {
  const clock = fakeSession(on, { contextTokens: CONFIG.idle.minContextTokens })
  const sent = sentPrompts(on)
  const asked = answerAsk(on, 'Continue')

  await claudeResponds($)
  await clock.advance((LIMIT - 1) * MIN)
  await $.prompt.submit({ text: 'next step', origin: COMPOSER, wait: false })
  await claudeResponds($)
  await clock.advance((LIMIT + 20) * MIN) // long break, but exactly the threshold's tokens
  await $.prompt.submit({ text: 'and then?', origin: COMPOSER, wait: false })
  expect(asked).toEqual([])
  expect(sent).toEqual(['next step', 'and then?'])
})

idleTest('after the idle limit with a big context: asks, and "Continue" sends', async ($, on) => {
  const clock = fakeSession(on, { contextTokens: BIG })
  const sent = sentPrompts(on)
  const asked = answerAsk(on, 'Continue')

  await claudeResponds($)
  await clock.advance((LIMIT + 12) * MIN)
  const result = await $.prompt.submit({ text: 'go on', origin: COMPOSER, wait: false })
  expect(result.drop).toBeUndefined()
  expect(sent).toEqual(['go on'])
  expect(asked[0]).toContain(`Idle for ${formatMinutes((LIMIT + 12) * MIN)} with ${formatTokens(BIG)} tokens of context`)
  expect(asked[0]).toContain('cache has likely expired')
})

idleTest('"Compact first" holds the message, puts it back in the box and runs /compact', async ($, on) => {
  const clock = fakeSession(on, { contextTokens: BIG })
  const sent = sentPrompts(on)
  answerAsk(on, 'Compact first')
  const logs = captureLogs(on)
  const ran: string[] = []
  on('command.run', { command: 'compact' }, ($, e) => {
    ran.push(e.command)
    return { text: 'compacted' }
  })
  const filled: string[] = []
  on('prompt.fill', ($, e) => {
    filled.push(e.text)
    return { isFilled: true }
  })

  await claudeResponds($)
  await clock.advance((LIMIT + 20) * MIN)
  const result = await $.prompt.submit({ text: 'go on', origin: COMPOSER, wait: false })
  await clock.advance(200) // the timer that starts /compact
  expect(result.drop).toContain('started /compact')
  expect(sent).toEqual([])
  expect(filled).toEqual(['go on'])
  expect(logs).toEqual([])
  expect(ran).toEqual(['compact'])
})

idleTest('dismissing holds the message; sending again goes straight through', async ($, on) => {
  const clock = fakeSession(on, { contextTokens: BIG })
  const sent = sentPrompts(on)
  const asked = answerAsk(on, null)
  on('prompt.fill', () => ({ isFilled: true }))

  await claudeResponds($)
  await clock.advance((LIMIT + 15) * MIN)
  const first = await $.prompt.submit({ text: 'go on', origin: COMPOSER, wait: false })
  expect(first.drop).toContain('Send again to continue')
  expect(sent).toEqual([])

  const second = await $.prompt.submit({ text: 'go on', origin: COMPOSER, wait: false })
  expect(second.drop).toBeUndefined()
  expect(sent).toEqual(['go on'])
  expect(asked).toHaveLength(1)
})

idleTest('with nobody to ask (claude -p) it logs the reminder and sends', async ($, on) => {
  const clock = fakeSession(on, { contextTokens: BIG, surfaces: [] })
  const sent = sentPrompts(on)
  const logs = captureLogs(on)

  await claudeResponds($)
  await clock.advance((LIMIT + 15) * MIN)
  await $.prompt.submit({ text: 'go on', origin: COMPOSER, wait: false })
  expect(sent).toEqual(['go on'])
  expect(logs[0]).toContain(`Idle for ${formatMinutes((LIMIT + 15) * MIN)}`)
})

test('the limit is past the hour the main conversation stays cached', () => {
  expect(CONFIG.idle.idleMinutes).toBeGreaterThanOrEqual(60)
})

// A message sent after a long break with a big context, and what became of it.
async function sendAfterBreak($: any, on: any, message: Record<string, unknown>) {
  const clock = fakeSession(on, { contextTokens: BIG })
  const sent = sentPrompts(on)
  const asked = answerAsk(on, null)
  const logs = captureLogs(on)
  const filled: string[] = []
  on('prompt.fill', ($: any, e: any) => {
    filled.push(e.text)
    return { isFilled: true }
  })
  await claudeResponds($)
  await clock.advance((LIMIT + 5) * MIN)
  await $.prompt.submit({ text: 'look', origin: COMPOSER, wait: false, ...message })
  return { sent, asked, logs, filled }
}

idleTest('a message with attachments is sent, with the reminder logged: the prompt box cannot get them back', async ($, on) => {
  const { sent, asked, logs, filled } = await sendAfterBreak($, on, { attachments: [{ type: 'image', mediaType: 'image/png' }] })
  expect(sent).toEqual(['look'])
  expect(asked).toEqual([])
  expect(filled).toEqual([])
  expect(logs[0]).toContain('Idle for')
})

idleTest('a message from the phone or web is sent, not moved to the prompt box here', async ($, on) => {
  const { sent, asked, logs, filled } = await sendAfterBreak($, on, { origin: { kind: 'bridge' } })
  expect(sent).toEqual(['look'])
  expect(asked).toEqual([])
  expect(filled).toEqual([])
  expect(logs[0]).toContain('Idle for')
})

idleTest('slash commands and messages you did not write are not held', async ($, on) => {
  const clock = fakeSession(on, { contextTokens: BIG })
  const sent = sentPrompts(on)
  const asked = answerAsk(on, null)
  await claudeResponds($)
  await clock.advance((LIMIT + 5) * MIN)
  await $.prompt.submit({ text: '/review', command: 'review', origin: COMPOSER, wait: false } as any)
  await $.prompt.submit({ text: 'note', isMeta: true, origin: COMPOSER, wait: false } as any)
  expect(sent).toEqual(['/review', 'note'])
  expect(asked).toEqual([])
})

idleTest('an interrupted turn restarts the clock; a subagent or a failed turn does not', async ($, on) => {
  const clock = fakeSession(on, { contextTokens: BIG })
  sentPrompts(on)
  const asked = answerAsk(on, 'Continue')
  await claudeResponds($)
  await clock.advance((LIMIT - 1) * MIN)
  await claudeResponds($, { reason: 'aborted', isAborted: true })
  await clock.advance((LIMIT - 1) * MIN)
  await $.prompt.submit({ text: 'one', origin: COMPOSER, wait: false })
  expect(asked).toEqual([])

  await claudeResponds($, { agentId: 'agent-1' })
  await claudeResponds($, { reason: 'error' })
  await clock.advance(1 * MIN)
  await $.prompt.submit({ text: 'two', origin: COMPOSER, wait: false })
  expect(asked).toHaveLength(1)
})

idleTest('a held message the prompt box refuses is repeated in the answer, so it is never lost', async ($, on) => {
  const clock = fakeSession(on, { contextTokens: BIG })
  sentPrompts(on)
  answerAsk(on, 'Start fresh')
  on('prompt.fill', () => ({ isFilled: false }))
  await claudeResponds($)
  await clock.advance((LIMIT + 5) * MIN)
  const result = await $.prompt.submit({ text: 'my long message', origin: COMPOSER, wait: false })
  expect(result.drop).toContain('my long message')
  expect(result.drop).not.toContain('is back in the prompt box')
})
