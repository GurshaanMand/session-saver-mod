// Turns a path relative to the session's folder into an absolute one, with
// `.` and `..` resolved, so two spellings of one file compare equal. A Windows
// drive path comes back as it was.
export function absolute(cwd: string, path: string): string {
  if (/^[A-Za-z]:[\\/]/.test(path)) return path
  const full = path.startsWith('/') ? path : cwd + '/' + path
  const parts: string[] = []
  for (const part of full.split('/')) {
    if (part === '' || part === '.') continue
    if (part === '..') parts.pop()
    else parts.push(part)
  }
  // A Windows cwd has no leading slash to put back.
  return (full.startsWith('/') ? '/' : '') + parts.join('/')
}
