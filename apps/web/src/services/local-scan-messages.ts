import type { WebLocale } from './locale'
import { localScanLocaleOverrides } from './local-scan-locale-overrides'

/** Plain-language text for scanning a project in the browser. {name} marks a value filled in at run time. */
export const localScanEn = {
  localScanTitle: 'Scan a project on this computer',
  localScanIntro: 'Choose a folder or a .zip file. {name} reads it here, in your browser. Nothing is uploaded.',
  localScanPickFolder: 'Choose a folder',
  localScanPickZip: 'Choose a .zip file',
  localScanLimits: 'Works for projects up to {files} files or {size} of source. For larger projects, use the {name} CLI.',
  localScanSkipNote: 'Folders like node_modules, files listed in .gitignore and files that may hold secrets, such as .env files and keys, are never read.',
  localScanListing: 'Looking at the files…',
  localScanReading: 'Reading files: {read} of {total}',
  localScanBuilding: 'Building the graph…',
  localScanProgressLabel: 'Scan progress',
  localScanCancel: 'Cancel',
  localScanCancelled: 'Scan cancelled. Nothing was kept.',
  localScanDoneTitle: 'Scanned {project}',
  localScanDoneStats: '{files} files read, {skipped} skipped. Took {seconds} s.',
  localScanAgain: 'Scan another project',
  localScanErrorTitle: 'We could not scan this project',
  localScanErrTooManyFiles: 'This project has {count} files to scan. {name} in the browser handles up to {limit}. For a project this big, use the {name} CLI: {command}',
  localScanErrTooLarge: 'This project has {size} of source. {name} in the browser handles up to {limit}. For a project this big, use the {name} CLI: {command}',
  localScanErrEmpty: 'There are no files to scan in this selection. Folders like node_modules and files that may hold secrets are skipped.',
  localScanErrZipInvalid: 'We cannot read this file as a zip. Check that it is a .zip file and is not damaged.',
  localScanErrZipTooLarge: 'This zip is {size}. The limit in the browser is {limit}. Use the {name} CLI: {command}',
  localScanErrZipTooMany: 'This zip has {count} entries. The limit in the browser is {limit}. Use the {name} CLI: {command}',
  localScanErrZipBomb: 'This zip unpacks to far more than its size. We stopped to keep your computer safe.',
  localScanErrZipUnsafePath: 'This zip has a file path that points outside the project: {path}. We did not open it.',
  localScanErrZipUnsupported: 'This zip uses a compression method we cannot read. Make a new zip with standard compression.',
  localScanErrFailed: 'Something went wrong while scanning. {detail}',
  localScanErrGraph: 'The scan finished, but the result could not be shown.',
  localScanHome: '{name}, home',
  localScanViewerRegion: 'Graph of {project}'
}

export type LocalScanMessages = { [K in keyof typeof localScanEn]: string }

export function localScanMessages(locale: WebLocale): LocalScanMessages {
  if (locale === 'en') return localScanEn
  return { ...localScanEn, ...localScanLocaleOverrides[locale] }
}

/** Fills {name} placeholders. */
export function fillLocalScanText(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) => (key in values ? String(values[key]) : match))
}
