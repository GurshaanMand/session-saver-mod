// Finds an agent's own definition (`.claude/agents/*.md`) and whether it picks
// a model. `agent.spawn` says which type starts but not what its file says.
import type { EngineInterface } from 'claude-code'

export type AgentDefinition = {
  name: string
  // The `model:` line as written ('haiku', 'inherit', ...), or undefined when there is none.
  model: string | undefined
}

// Reads the top of an agent's file, or undefined when the file isn't an agent's
// (no frontmatter, or no `name:` in it).
export function parseAgentDefinition(text: string): AgentDefinition | undefined {
  const frontmatter = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1]
  if (frontmatter === undefined) return undefined
  const name = field(frontmatter, 'name')
  return name === undefined ? undefined : { name, model: field(frontmatter, 'model') }
}

// A top-level `key: value`, without quotes or a trailing comment.
function field(frontmatter: string, key: string): string | undefined {
  const raw = new RegExp(`^${key}:[ \\t]*(.*)$`, 'm').exec(frontmatter)?.[1]
  if (raw === undefined) return undefined
  const quoted = /^(["'])(.*?)\1/.exec(raw)
  const value = quoted ? quoted[2]! : raw.replace(/(^|\s)#.*$/, '').trim()
  return value === '' ? undefined : value
}

// The definition of `type` that applies in `cwd`: the nearest project's
// `.claude/agents` first, then each folder above it, then your own agents.
export async function findAgentDefinition(
  $: EngineInterface,
  type: string,
  cwd: string,
): Promise<AgentDefinition | undefined> {
  for (const folder of await agentFolders($, cwd)) {
    const found = await searchFolder($, folder, type)
    if (found) return found
  }
  return undefined
}

async function agentFolders($: EngineInterface, cwd: string): Promise<string[]> {
  const folders: string[] = []
  for (let dir = cwd; dir !== ''; dir = dir.replace(/[\\/]?[^\\/]*$/, '')) folders.push(dir + '/.claude/agents')
  const configDir = await $.env.get('CLAUDE_CONFIG_DIR')
  const home = (await $.env.get('HOME')) ?? (await $.env.get('USERPROFILE'))
  if (configDir) folders.push(configDir + '/agents')
  else if (home) folders.push(home + '/.claude/agents')
  return [...new Set(folders)]
}

async function searchFolder($: EngineInterface, folder: string, type: string): Promise<AgentDefinition | undefined> {
  if (!(await $.fs.exists(folder))) return undefined
  for (const entry of await $.fs.list(folder)) {
    const path = folder + '/' + entry.name
    if (entry.kind === 'dir') {
      const found = await searchFolder($, path, type)
      if (found) return found
    } else if (entry.name.endsWith('.md')) {
      if (entry.isLink && !(await $.fs.exists(path))) continue // a link to nothing
      const definition = parseAgentDefinition(await $.fs.read(path))
      if (definition?.name === type) return definition
    }
  }
  return undefined
}
