// Feature 3: subagents with no model of their own run on Sonnet.
import { expect, test } from 'claude-code/testing'

import { parseAgentDefinition } from '../hooks/lib/agent-definition.ts'
import { captureLogs, fakeAgentFiles, fakeSession, featureTest, typeCommand } from './stubs.ts'

const spawnTest = featureTest('subagentModel')

// What an Agent tool call looks like when it reaches agent.spawn.
function spawnInput(over: Record<string, unknown> = {}) {
  return {
    tool_use_id: 'tu1',
    prompt: 'Find where the logger is configured',
    description: 'Find logger config',
    subagentType: 'general-purpose',
    provider: { plugin: 'engine', tier: 'core' },
    parentModel: 'claude-opus-5-5',
    background: false,
    fork: false,
    ...over,
  } as any
}

// Claude Code's own agent.spawn answer: the model the subagent will run on.
function engineAnswers(on: any) {
  on('agent.spawn', ($: any, e: any) => ({ model: e.model ?? 'inherit' }))
}

spawnTest('no model given on Opus → Sonnet, with a dim line', async ($, on) => {
  fakeSession(on)
  engineAnswers(on)
  fakeAgentFiles(on)
  const logs = captureLogs(on)

  const result = await $.agent.spawn(spawnInput())
  expect(result.model).toBe('sonnet')
  expect(logs).toEqual(["Subagent 'Find logger config' running on Sonnet (session default is Opus 5.5)."])
})

spawnTest('an explicit model is respected', async ($, on) => {
  fakeSession(on)
  engineAnswers(on)
  fakeAgentFiles(on)
  const logs = captureLogs(on)
  const result = await $.agent.spawn(spawnInput({ model: 'opus' }))
  expect(result.model).toBe('opus')
  expect(logs).toEqual([])
})

spawnTest('forks, skipped agent types and non-Opus sessions are left alone', async ($, on) => {
  fakeSession(on)
  engineAnswers(on)
  fakeAgentFiles(on)
  expect((await $.agent.spawn(spawnInput({ fork: true }))).model).toBe('inherit')
  expect((await $.agent.spawn(spawnInput({ subagentType: 'claude-code-guide' }))).model).toBe('inherit')
  expect((await $.agent.spawn(spawnInput({ parentModel: 'claude-sonnet-5-5' }))).model).toBe('inherit')
})

spawnTest('with /cheap on, the subagent follows the cheap model', async ($, on) => {
  fakeSession(on)
  engineAnswers(on)
  fakeAgentFiles(on)
  await typeCommand($, 'cheap', 'haiku')
  expect((await $.agent.spawn(spawnInput())).model).toBe('claude-haiku-5-5')
})

// One agent's file.
function agentFile(name: string, model?: string) {
  return `---\nname: ${name}\ndescription: does things\n${model === undefined ? '' : `model: ${model}\n`}tools: Read\n---\nYou do things.\n`
}

spawnTest('an agent whose own definition sets a model keeps it', async ($, on) => {
  fakeSession(on)
  engineAnswers(on)
  fakeAgentFiles(on, {
    '/home/me/.claude/agents/explore.md': agentFile('Explore', 'haiku'), // file name and agent name differ
    '/home/me/.claude/agents/checks/last.md': agentFile('application-checker', 'opus'),
    '/home/me/.claude/agents/same.md': agentFile('same-as-main', 'inherit'),
    '/home/me/.claude/agents/plain.md': agentFile('plain'),
    '/work/.claude/agents/local.md': agentFile('local', 'haiku'),
  })
  const logs = captureLogs(on)
  for (const subagentType of ['Explore', 'application-checker', 'same-as-main', 'local']) {
    expect((await $.agent.spawn(spawnInput({ subagentType, cwd: '/work/app' }))).model).toBe('inherit')
  }
  expect(logs).toEqual([])
  expect((await $.agent.spawn(spawnInput({ subagentType: 'plain' }))).model).toBe('sonnet')
})

spawnTest("a project's definition is read before your own of the same name", async ($, on) => {
  fakeSession(on)
  engineAnswers(on)
  captureLogs(on)
  fakeAgentFiles(on, {
    '/home/me/.claude/agents/a.md': agentFile('reviewer', 'opus'),
    '/work/.claude/agents/a.md': agentFile('reviewer'),
  })
  expect((await $.agent.spawn(spawnInput({ subagentType: 'reviewer' }))).model).toBe('sonnet')
})

spawnTest('an agent from a plugin, and a resumed agent, are left alone', async ($, on) => {
  fakeSession(on)
  engineAnswers(on)
  fakeAgentFiles(on)
  const fromPlugin = spawnInput({ subagentType: 'pilotfish:scout', provider: { plugin: 'pilotfish', tier: 'user' } })
  expect((await $.agent.spawn(fromPlugin)).model).toBe('inherit')
  expect((await $.agent.spawn(spawnInput({ resume: { agentId: 'a1' } }))).model).toBe('inherit')
})

spawnTest('a refused spawn logs nothing', async ($, on) => {
  fakeSession(on)
  fakeAgentFiles(on)
  const logs = captureLogs(on)
  on('agent.spawn', () => ({ deny: 'no' }))
  await $.agent.spawn(spawnInput())
  expect(logs).toEqual([])
})

test('reading a definition file', () => {
  expect(parseAgentDefinition('---\nname: "a"\nmodel: opus # strong\n---\n')).toEqual({ name: 'a', model: 'opus' })
  expect(parseAgentDefinition('---\r\nname: a\r\nmodel:\r\n---\r\n')).toEqual({ name: 'a', model: undefined })
  expect(parseAgentDefinition('---\nname: a\n---\nmodel: opus')).toEqual({ name: 'a', model: undefined })
  expect(parseAgentDefinition('# notes\nname: a')).toBeUndefined()
})
