// Feature 4: confirm before reading a huge file or searching a huge folder.
//
// The feature is off by default, so the loaded mod doesn't register its hook.
// These tests switch it on in their own copy of CONFIG, take the hook as it
// is registered, and call it with a stand-in for `$`.
import { expect, test } from 'claude-code/testing'

import { CONFIG } from '../hooks/config.ts'
import { registerBigFile } from '../hooks/features/big-file.ts'

const KB = 1024
const BIG = (CONFIG.bigFile.maxFileKB + 1) * KB

type Setup = {
  files?: Record<string, number> // path → size
  dirs?: Record<string, string[]> // path → names
  answer?: string | null // the button picked, or null to dismiss
  surfaces?: string[]
}

function setUp({ files = {}, dirs = {}, answer = null, surfaces = ['terminal'] }: Setup) {
  let hook: any
  const before = CONFIG.features.bigFileWarning
  CONFIG.features.bigFileWarning = true
  registerBigFile(((_event: string, _matcher: unknown, h: unknown) => (hook = h)) as any)
  CONFIG.features.bigFileWarning = before

  const asked: string[] = []
  const logs: string[] = []
  const clock = { now: 1_000_000 }
  const $ = {
    session: { cwd: async () => '/work', surfaces: async () => surfaces },
    clock: { now: async () => clock.now },
    fs: {
      stat: async (path: string) => {
        if (files[path] !== undefined) return { kind: 'file', size: files[path] }
        if (dirs[path] !== undefined) return { kind: 'dir', size: 0 }
        throw new Error('ENOENT')
      },
      list: async (path: string) =>
        (dirs[path] ?? []).map(name => ({ name, kind: dirs[path + '/' + name] ? 'dir' : 'file' })),
    },
    ui: {
      log: (text: string) => void logs.push(text),
      ask: async (question: string) => {
        asked.push(question)
        if (answer === null) throw new Error('dismissed')
        return answer
      },
    },
  }
  const call = (e: Record<string, unknown>) => hook($, e, async () => ({ result: 'ok' }))
  return { call, asked, logs, dirs, clock }
}

test('a small file is read without a question', async () => {
  const { call, asked } = setUp({ files: { '/work/small.ts': 10 * KB } })
  expect((await call({ tool: 'Read', file_path: '/work/small.ts' })).deny).toBeUndefined()
  expect(asked).toEqual([])
})

test('a big file asks first, with its size; "Read it" reads it, and it is not asked about again', async () => {
  const { call, asked } = setUp({ files: { '/work/big.json': BIG }, answer: 'Read it' })
  expect((await call({ tool: 'Read', file_path: 'big.json' })).deny).toBeUndefined()
  expect(asked[0]).toContain('/work/big.json is ')
  expect(asked[0]).toContain('tokens')
  await call({ tool: 'Read', file_path: '/work/sub/../big.json' })
  expect(asked).toHaveLength(1)
})

test('"Skip it", or dismissing the question, refuses the read and says what to do instead', async () => {
  for (const answer of ['Skip it', null]) {
    const { call } = setUp({ files: { '/work/skip.log': BIG }, answer })
    expect((await call({ tool: 'Read', file_path: '/work/skip.log' })).deny).toContain('offset and limit')
  }
})

test('a slice, an image or a PDF is never asked about', async () => {
  const { call, asked } = setUp({ files: { '/work/a.log': BIG, '/work/a.PNG': BIG, '/work/a.pdf': BIG } })
  for (const input of [{ file_path: '/work/a.log', offset: 1, limit: 5 }, { file_path: '/work/a.PNG' }, { file_path: 'a.pdf' }]) {
    expect((await call({ tool: 'Read', ...input })).deny).toBeUndefined()
  }
  expect(asked).toEqual([])
})

test('with nobody to ask (claude -p) it logs a line and reads', async () => {
  const { call, logs } = setUp({ files: { '/work/print.log': BIG }, surfaces: [] })
  expect((await call({ tool: 'Read', file_path: '/work/print.log' })).deny).toBeUndefined()
  expect(logs[0]).toContain('Big file read: /work/print.log is ')
})

const names = (n: number) => Array.from({ length: n }, (_, i) => `${i}.ts`)

test('Grep over a folder with too many files asks first; ignored folders do not count', async () => {
  const over = CONFIG.bigFile.maxDirEntries + 1
  const { call, asked } = setUp({
    dirs: {
      '/work/huge': ['a', 'b'],
      '/work/huge/a': names(over - 1),
      '/work/huge/b': names(1),
      '/work/small': ['node_modules'],
      '/work/small/node_modules': names(over),
    },
    answer: 'Skip it',
  })
  expect((await call({ tool: 'Grep', pattern: 'x', path: 'small' })).deny).toBeUndefined()
  expect(asked).toEqual([])
  expect((await call({ tool: 'Grep', pattern: 'x', path: '/work/huge' })).deny).toContain('Narrow it')
  expect(asked[0]).toContain('search a big folder: /work/huge')
})

test('a folder that grew is counted again after a few minutes', async () => {
  const { call, asked, dirs, clock } = setUp({ dirs: { '/work/grows': names(1) }, answer: 'Skip it' })
  await call({ tool: 'Glob', pattern: '*', path: '/work/grows' })
  dirs['/work/grows'] = names(CONFIG.bigFile.maxDirEntries + 1)
  clock.now += 60_000
  expect((await call({ tool: 'Glob', pattern: '*', path: '/work/grows' })).deny).toBeUndefined()
  clock.now += 10 * 60_000
  expect((await call({ tool: 'Glob', pattern: '*', path: '/work/grows' })).deny).toContain('list files in')
  expect(asked).toHaveLength(1)
})
