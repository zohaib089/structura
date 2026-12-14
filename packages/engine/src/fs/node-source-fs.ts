import { constants as fsConstants } from 'node:fs'
import { lstat, open, readdir, readlink, realpath } from 'node:fs/promises'
import type { SourceFs } from './source-fs.js'

/** `O_NOFOLLOW` does not exist on Windows (value 0 there): TOCTOU protection is best effort on that platform. */
export const O_NOFOLLOW = fsConstants.O_NOFOLLOW ?? 0
const O_NONBLOCK = fsConstants.O_NONBLOCK ?? 0

/** The local disk. The default `SourceFs` on the Node platform. */
export const nodeSourceFs: SourceFs = {
  realpath: path => realpath(path),
  lstat: path => lstat(path),
  readdir: path => readdir(path),
  readlink: path => readlink(path),
  openRead: path => open(path, fsConstants.O_RDONLY | O_NOFOLLOW | O_NONBLOCK)
}
