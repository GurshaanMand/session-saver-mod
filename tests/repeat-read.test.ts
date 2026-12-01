// Feature 5: notice when the same unchanged file is read 3+ times.
import { expect, test } from 'claude-code/testing'

import { CONFIG } from '../hooks/config.ts'
import { absolute } from '../hooks/lib/paths.ts'
import { captureLogs, fakeSession, featureTest } from './stubs.ts'

const readTest = featureTest('repeatReadDetector')
const LIMIT = CONFIG.repeatRead.threshold

// A file whose size/mtime the test can change between reads.
function changeableFile(on: any, path: string) {
  const file = { size: 100, mtimeMs: 1 }
  on('fs.stat', ($: any, e: any) =>
    e.path === path ? { value: { kind: 'file', size: file.size, mtimeMs: file.mtimeMs, isLink: false } } : { deny: 'ENOENT' },
  )
  return file
}

readTest('the read that reaches the threshold logs a notice, the next updates the count', async ($, on) => {
  fakeSession(on)
  changeableFile(on, '/work/a.ts')
  const logs = captureLogs(on)
  on('tool.call', { tool: 'Read' }, () => ({ result: 'ok' }))

  const spellings = ['/work/a.ts', 'a.ts', './a.ts', '/work/sub/../a.ts'] // all one file
  for (let i = 0; i < LIMIT - 1; i++) await $.tool.call({ tool: 'Read', file_path: spellings[i % spellings.length]! })
  expect(logs).toEqual([])
  await $.tool.call({ tool: 'Read', file_path: '/work/x/../a.ts' })
  expect(logs).toEqual([`/work/a.ts has been read ${LIMIT} times and hasn't changed since the last read.`])
  await $.tool.call({ tool: 'Read', file_path: '/work/a.ts' })
  expect(logs[1]).toContain(`read ${LIMIT + 1} times`)
})

readTest('a file that changed between reads starts counting again', async ($, on) => {
  fakeSession(on)
  const file = changeableFile(on, '/work/b.ts')
  const logs = captureLogs(on)
  on('tool.call', { tool: 'Read' }, () => ({ result: 'ok' }))

  for (let i = 0; i < LIMIT - 1; i++) await $.tool.call({ tool: 'Read', file_path: '/work/b.ts' })
  file.mtimeMs = 2 // edited
  for (let i = 0; i < LIMIT - 1; i++) await $.tool.call({ tool: 'Read', file_path: '/work/b.ts' })
  expect(logs).toEqual([])
})

readTest('different slices of a file count separately; failed reads do not count', async ($, on) => {
  fakeSession(on)
  changeableFile(on, '/work/c.ts')
  const logs = captureLogs(on)
  on('tool.call', { tool: 'Read' }, ($: any, e: any) => (e.limit === 1 ? { deny: 'no' } : { result: 'ok' }))

  for (let i = 0; i < LIMIT; i++) await $.tool.call({ tool: 'Read', file_path: '/work/c.ts', offset: i * 100, limit: 100 })
  for (let i = 0; i < LIMIT; i++) await $.tool.call({ tool: 'Read', file_path: '/work/c.ts', limit: 1 })
  expect(logs).toEqual([])
})

readTest("reads by different agents are counted apart: each has its own context", async ($, on) => {
  fakeSession(on)
  changeableFile(on, '/work/d.ts')
  const logs = captureLogs(on)
  on('tool.call', { tool: 'Read' }, () => ({ result: 'ok' }))

  await $.tool.call({ tool: 'Read', file_path: '/work/d.ts' })
  for (let i = 0; i < LIMIT; i++) await $.tool.call({ tool: 'Read', file_path: '/work/d.ts', agentId: `agent-${i}` } as any)
  expect(logs).toEqual([])
})

test('paths are made absolute and tidied', () => {
  expect(absolute('/work', 'a.ts')).toBe('/work/a.ts')
  expect(absolute('/work/', './a.ts')).toBe('/work/a.ts')
  expect(absolute('/work/app', '../a.ts')).toBe('/work/a.ts')
  expect(absolute('/work', '/x/./y/../z')).toBe('/x/z')
  expect(absolute('/', 'a')).toBe('/a')
  expect(absolute('/work', 'C:\\a')).toBe('C:\\a')
})
