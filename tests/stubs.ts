// Test helpers: they answer, in Claude Code's place, the calls the mod makes
// (`$.session.model()`, `$.ui.log(...)`, `$.ui.ask(...)`, ...), so each test
// sets up exactly the session it needs. In a test, hooks registered with the
// test's own `on` sit beneath the mod, where Claude Code would be.
import type { On } from 'claude-code'
import { mock, test } from 'claude-code/testing'

import { CONFIG } from '../hooks/config.ts'

export type FakeSession = {
  model?: string
  contextTokens?: number
  contextPercent?: number
  surfaces?: Array<'terminal' | 'desktop'>
  cwd?: string
}

// Answers the session questions the mod asks, and returns a clock the test
// moves by hand (`clock.advance(ms)`), starting at 1,000,000 ms.
export function fakeSession(on: On, s: FakeSession = {}) {
  const clock = mock.clock(on, { now: 1_000_000 })
  on('session.model', () => ({ value: s.model ?? 'claude-opus-5-5' }))
  on('session.cwd', () => ({ value: s.cwd ?? '/work' }))
  on('session.surfaces', () => ({ value: s.surfaces ?? ['terminal'] }))
  on('session.usage', () => ({
    value: {
      startedAt: 0,
      context: { tokens: s.contextTokens, percent: s.contextPercent, window: 200_000 },
      rateLimits: [],
    },
  }))
  on('ui.status', () => ({ value: undefined }))
  on('command.register', ($, e) => ({ value: { command: e.name } }))
  return clock
}

// Collects every dim transcript line the mod writes with `$.ui.log`.
export function captureLogs(on: On): string[] {
  const lines: string[] = []
  on('ui.log', ($, e) => {
    lines.push(e.text)
    return { value: undefined }
  })
  return lines
}

// Answers `$.ui.ask` (an AskUserQuestion tool call) with `label`, or
// dismisses it when `label` is null. Returns the questions that were asked.
export function answerAsk(on: On, label: string | null): string[] {
  const asked: string[] = []
  on('tool.call', { tool: 'AskUserQuestion' }, ($, e) => {
    const question = e.questions[0]?.question ?? ''
    asked.push(question)
    if (label === null) return { deny: 'The user dismissed the question.' }
    return { result: { questions: e.questions, answers: { [question]: label } } }
  })
  return asked
}

// A model request that answers at once with this usage, for `turn.step`.
export type FakeUsage = { input?: number; output?: number; cacheRead?: number; cacheWrite?: number }
export function fakeModel(on: On, usage: FakeUsage = {}, seen: string[] = []) {
  on('turn.step', async function* ($, e) {
    seen.push(e.model)
    return {
      turnId: e.turnId,
      index: e.index,
      answer: 'ok',
      toolUses: [],
      stopReason: 'end_turn' as const,
      usage: {
        model: e.model,
        input_tokens: usage.input ?? 0,
        output_tokens: usage.output ?? 0,
        cache_read_input_tokens: usage.cacheRead ?? 0,
        cache_creation_input_tokens: usage.cacheWrite ?? 0,
      },
    }
  })
  return seen
}

// Runs a slash command the way you typing `/name args` at the prompt does.
export function typeCommand($: any, command: string, args = '') {
  return $.command.run({ command, args, origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 100 } })
}

// Agent definition files: `$.fs.exists`, `list` and `read` answer from this
// table of path → text, and HOME is /home/me.
export function fakeAgentFiles(on: On, files: Record<string, string> = {}) {
  mock.env(on, { HOME: '/home/me' })
  const paths = Object.keys(files)
  const isDir = (path: string) => paths.some(p => p.startsWith(path + '/'))
  on('fs.exists', ($, e) => ({ value: files[e.path] !== undefined || isDir(e.path) }))
  on('fs.read', ($, e) => {
    const text = files[e.path]
    return text === undefined ? { deny: 'ENOENT' } : { value: text }
  })
  on('fs.list', ($, e) => {
    const names = new Set(paths.filter(p => p.startsWith(e.path + '/')).map(p => p.slice(e.path!.length + 1).split('/')[0]!))
    return {
      value: [...names].map(name => {
        const kind = isDir(e.path + '/' + name) ? ('dir' as const) : ('file' as const)
        return { name, kind, size: 1, mtimeMs: 1, isLink: false }
      }),
    }
  })
}

// `test` for a feature's hooks. With that feature switched off in config.ts
// there is nothing to run, so the test says it was skipped and passes.
export function featureTest(feature: keyof typeof CONFIG.features): typeof test {
  if (CONFIG.features[feature]) return test
  const skipped = (name: string) => test(`${name} [skipped: ${feature} is off in config.ts]`, () => {})
  return skipped as unknown as typeof test
}
