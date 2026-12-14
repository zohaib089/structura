/**
 * The POSIX path functions the engine uses, ported from Node's `path.posix` so results are identical, with no
 * `node:` import. `resolve` has no process working directory to fall back to and uses `/`.
 */
export interface PathOps {
  readonly sep: string
  isAbsolute(path: string): boolean
  normalize(path: string): string
  join(...paths: string[]): string
  resolve(...paths: string[]): string
  relative(from: string, to: string): string
  dirname(path: string): string
  basename(path: string): string
}

const SLASH = 47
const DOT = 46

function normalizeString(path: string, allowAboveRoot: boolean): string {
  let res = ''
  let lastSegmentLength = 0
  let lastSlash = -1
  let dots = 0
  let code = 0
  for (let i = 0; i <= path.length; i += 1) {
    if (i < path.length) code = path.charCodeAt(i)
    else if (code === SLASH) break
    else code = SLASH
    if (code === SLASH) {
      if (lastSlash === i - 1 || dots === 1) {
        // NOOP
      } else if (dots === 2) {
        if (res.length < 2 || lastSegmentLength !== 2 || res.charCodeAt(res.length - 1) !== DOT || res.charCodeAt(res.length - 2) !== DOT) {
          if (res.length > 2) {
            const lastSlashIndex = res.lastIndexOf('/')
            if (lastSlashIndex === -1) {
              res = ''
              lastSegmentLength = 0
            } else {
              res = res.slice(0, lastSlashIndex)
              lastSegmentLength = res.length - 1 - res.lastIndexOf('/')
            }
            lastSlash = i
            dots = 0
            continue
          } else if (res.length !== 0) {
            res = ''
            lastSegmentLength = 0
            lastSlash = i
            dots = 0
            continue
          }
        }
        if (allowAboveRoot) {
          res += res.length > 0 ? '/..' : '..'
          lastSegmentLength = 2
        }
      } else {
        if (res.length > 0) res += `/${path.slice(lastSlash + 1, i)}`
        else res = path.slice(lastSlash + 1, i)
        lastSegmentLength = i - lastSlash - 1
      }
      lastSlash = i
      dots = 0
    } else if (code === DOT && dots !== -1) {
      dots += 1
    } else {
      dots = -1
    }
  }
  return res
}

function resolve(...args: string[]): string {
  let resolvedPath = ''
  let resolvedAbsolute = false
  for (let i = args.length - 1; i >= -1 && !resolvedAbsolute; i -= 1) {
    const path = i >= 0 ? args[i]! : '/'
    if (path.length === 0) continue
    resolvedPath = `${path}/${resolvedPath}`
    resolvedAbsolute = path.charCodeAt(0) === SLASH
  }
  resolvedPath = normalizeString(resolvedPath, !resolvedAbsolute)
  if (resolvedAbsolute) return `/${resolvedPath}`
  return resolvedPath.length > 0 ? resolvedPath : '.'
}

function normalize(path: string): string {
  if (path.length === 0) return '.'
  const isAbsolute = path.charCodeAt(0) === SLASH
  const trailingSeparator = path.charCodeAt(path.length - 1) === SLASH
  let out = normalizeString(path, !isAbsolute)
  if (out.length === 0) {
    if (isAbsolute) return '/'
    return trailingSeparator ? './' : '.'
  }
  if (trailingSeparator) out += '/'
  return isAbsolute ? `/${out}` : out
}

function join(...args: string[]): string {
  if (args.length === 0) return '.'
  const parts = args.filter(arg => arg.length > 0)
  if (parts.length === 0) return '.'
  return normalize(parts.join('/'))
}

function relative(from: string, to: string): string {
  if (from === to) return ''
  from = resolve(from)
  to = resolve(to)
  if (from === to) return ''
  const fromStart = 1
  const fromEnd = from.length
  const fromLen = fromEnd - fromStart
  const toStart = 1
  const toLen = to.length - toStart
  const length = fromLen < toLen ? fromLen : toLen
  let lastCommonSep = -1
  let i = 0
  for (; i < length; i += 1) {
    const fromCode = from.charCodeAt(fromStart + i)
    if (fromCode !== to.charCodeAt(toStart + i)) break
    else if (fromCode === SLASH) lastCommonSep = i
  }
  if (i === length) {
    if (toLen > length) {
      if (to.charCodeAt(toStart + i) === SLASH) return to.slice(toStart + i + 1)
      if (i === 0) return to.slice(toStart + i)
    } else if (fromLen > length) {
      if (from.charCodeAt(fromStart + i) === SLASH) lastCommonSep = i
      else if (i === 0) lastCommonSep = 0
    }
  }
  let out = ''
  for (i = fromStart + lastCommonSep + 1; i <= fromEnd; i += 1) {
    if (i === fromEnd || from.charCodeAt(i) === SLASH) out += out.length === 0 ? '..' : '/..'
  }
  return `${out}${to.slice(toStart + lastCommonSep)}`
}

function dirname(path: string): string {
  if (path.length === 0) return '.'
  const hasRoot = path.charCodeAt(0) === SLASH
  let end = -1
  let matchedSlash = true
  for (let i = path.length - 1; i >= 1; i -= 1) {
    if (path.charCodeAt(i) === SLASH) {
      if (!matchedSlash) {
        end = i
        break
      }
    } else {
      matchedSlash = false
    }
  }
  if (end === -1) return hasRoot ? '/' : '.'
  if (hasRoot && end === 1) return '//'
  return path.slice(0, end)
}

function basename(path: string): string {
  let start = 0
  let end = -1
  let matchedSlash = true
  for (let i = path.length - 1; i >= 0; i -= 1) {
    if (path.charCodeAt(i) === SLASH) {
      if (!matchedSlash) {
        start = i + 1
        break
      }
    } else if (end === -1) {
      matchedSlash = false
      end = i + 1
    }
  }
  return end === -1 ? '' : path.slice(start, end)
}

export const posix: PathOps = {
  sep: '/',
  isAbsolute: path => path.length > 0 && path.charCodeAt(0) === SLASH,
  normalize,
  join,
  resolve,
  relative,
  dirname,
  basename
}
