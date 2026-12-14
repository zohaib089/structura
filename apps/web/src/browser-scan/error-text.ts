import { BRAND, quickstartCommand } from '../../../../packages/brand/src/brand'
import { fillLocalScanText, type LocalScanMessages } from '../services/local-scan-messages'
import { BROWSER_SCAN_LIMITS } from './limits'
import { formatBytes, isolate } from './format'
import type { ScanReply } from './protocol'

type InputError = Extract<ScanReply, { type: 'input-error' }>

/** The plain sentence for an input the browser cannot scan. Over-limit sentences point to the Atlasmith CLI. */
export function inputErrorText(error: InputError, messages: LocalScanMessages, locale: string): string {
  const number = new Intl.NumberFormat(locale)
  const common = { name: BRAND.name, command: isolate(quickstartCommand()) }
  switch (error.code) {
    case 'too-many-files':
      return fillLocalScanText(messages.localScanErrTooManyFiles, { ...common, count: number.format(error.count ?? 0), limit: number.format(error.limit ?? BROWSER_SCAN_LIMITS.maxFiles) })
    case 'too-large':
      return fillLocalScanText(messages.localScanErrTooLarge, { ...common, size: formatBytes(error.bytes ?? 0, locale), limit: formatBytes(error.limit ?? BROWSER_SCAN_LIMITS.maxSourceBytes, locale) })
    case 'zip-too-large':
      return fillLocalScanText(messages.localScanErrZipTooLarge, { ...common, size: formatBytes(error.bytes ?? 0, locale), limit: formatBytes(error.limit ?? BROWSER_SCAN_LIMITS.maxZipBytes, locale) })
    case 'zip-too-many-entries':
      return fillLocalScanText(messages.localScanErrZipTooMany, { ...common, count: number.format(error.count ?? 0), limit: number.format(error.limit ?? BROWSER_SCAN_LIMITS.maxZipEntries) })
    case 'zip-bomb':
      return messages.localScanErrZipBomb
    case 'zip-unsafe-path':
      return fillLocalScanText(messages.localScanErrZipUnsafePath, { path: isolate(error.path ?? '') })
    case 'zip-unsupported':
      return messages.localScanErrZipUnsupported
    case 'zip-invalid':
      return messages.localScanErrZipInvalid
    case 'empty':
      return messages.localScanErrEmpty
  }
}
