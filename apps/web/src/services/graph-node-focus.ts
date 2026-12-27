import type { LocationQuery } from 'vue-router'
import type { GraphIndex } from '../viewer/overview'

export function normalizeGraphPath(path: string): string {
  const parts: string[] = []
  for (const part of path.trim().replace(/\\/g, '/').split('/')) {
    if (!part || part === '.') continue
    if (part === '..' && parts.length > 0 && parts[parts.length - 1] !== '..') {
      parts.pop()
      continue
    }
    parts.push(part)
  }
  return parts.join('/')
}

function withoutPrefix(ref: string): string {
  return ref.replace(/^(file|dir|module):/, '')
}

function nodePath(index: GraphIndex, id: string): string | null {
  const node = index.nodesById.get(id)
  if (!node) return null
  if ('path' in node && typeof node.path === 'string') return normalizeGraphPath(node.path)
  return null
}

export function resolveGraphNodeId(index: GraphIndex, ref: string): string | null {
  const trimmed = (ref ?? '').trim()
  if (!trimmed) return null
  if (index.nodesById.has(trimmed)) return trimmed

  let reference = withoutPrefix(trimmed)
  if (reference.startsWith('file://')) reference = reference.slice('file://'.length)
  let path = normalizeGraphPath(reference)
  if (!path) return index.nodesById.has('dir:.') ? 'dir:.' : null

  const exact = (candidate: string): string | null => {
    for (const id of [`file:${candidate}`, `dir:${candidate}`, `module:${candidate}`]) {
      if (index.nodesById.has(id)) return id
    }
    for (const kind of ['file', 'directory']) {
      for (const node of index.document.nodes) {
        if (node.kind === kind && nodePath(index, node.id) === candidate) return node.id
      }
    }
    return null
  }

  const direct = exact(path)
  if (direct) return direct

  // Findings may carry a source location suffix, e.g. src/app.ts:12:4.
  const withoutLocation = path.replace(/(?::\d+){1,2}$/, '').replace(/#L\d+(?:C\d+)?$/, '')
  if (withoutLocation !== path) {
    const located = exact(withoutLocation)
    if (located) {
      path = withoutLocation
      return located
    }
  }

  if (/%[0-9a-f]{2}/i.test(path)) {
    try {
      const decoded = normalizeGraphPath(decodeURIComponent(path))
      const found = exact(decoded)
      if (found) return found
    } catch {
      // Keep the original path when it is not URI-encoded.
    }
  }

  // Absolute paths or archive roots: only accept an unambiguous path-suffix match.
  const files = index.document.nodes.filter(node => node.kind === 'file')
  const suffixes = files.filter(node => {
    const candidate = nodePath(index, node.id)
    return Boolean(candidate && candidate.includes('/') && (path.endsWith('/' + candidate) || candidate.endsWith('/' + path)))
  })
  if (suffixes.length === 1) return suffixes[0]!.id

  const lower = path.toLowerCase()
  const insensitive = index.document.nodes.filter(node =>
    (node.kind === 'file' || node.kind === 'directory') && nodePath(index, node.id)?.toLowerCase() === lower
  )
  if (insensitive.length === 1) return insensitive[0]!.id

  // Module overview: fall back to the most specific containing module.
  let best: { id: string; length: number } | null = null
  for (const node of index.document.nodes) {
    if (!node.id.startsWith('module:')) continue
    const candidate = nodePath(index, node.id)
    if (candidate && path.startsWith(candidate + '/') && (!best || candidate.length > best.length)) {
      best = { id: node.id, length: candidate.length }
    }
  }
  if (best) return best.id

  const parts = path.split('/').filter(Boolean)
  for (let length = parts.length - 1; length >= 0; length -= 1) {
    const folder = parts.slice(0, length).join('/')
    const dirId = folder ? `dir:${folder}` : 'dir:.'
    if (index.nodesById.has(dirId)) return dirId
  }

  return null
}

export function resolveGraphFocusQuery(query: LocationQuery): string | null {
  const node = query.node
  if (typeof node === 'string' && node.trim()) return node
  const focus = query.focus
  if (typeof focus === 'string' && focus.trim()) return focus
  return null
}
