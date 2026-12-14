export type ScanInputErrorCode =
  | 'empty'
  | 'too-many-files'
  | 'too-large'
  | 'zip-invalid'
  | 'zip-too-large'
  | 'zip-too-many-entries'
  | 'zip-bomb'
  | 'zip-unsafe-path'
  | 'zip-unsupported'

/** The input cannot be scanned in the browser. The numbers and path are what the message shows. */
export class ScanInputError extends Error {
  readonly code: ScanInputErrorCode
  readonly count?: number
  readonly limit?: number
  readonly bytes?: number
  readonly path?: string

  constructor(code: ScanInputErrorCode, details: { count?: number; limit?: number; bytes?: number; path?: string } = {}) {
    super(code)
    this.name = 'ScanInputError'
    this.code = code
    if (details.count !== undefined) this.count = details.count
    if (details.limit !== undefined) this.limit = details.limit
    if (details.bytes !== undefined) this.bytes = details.bytes
    if (details.path !== undefined) this.path = details.path
  }
}
