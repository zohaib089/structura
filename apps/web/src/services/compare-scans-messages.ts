import type { WebLocale } from './locale'
import { compareScansLocaleOverrides } from './compare-scans-locale-overrides'

/** Plain-language text for the Compare scans view. Every value is a string; {name} marks a value filled in at run time. */
export const compareScansEn = {
  compareTitle: 'Compare scans',
  compareEntryLabel: 'Compare scans',
  compareEntryTooltip: 'See what changed since an earlier scan',
  compareIntro: 'See what changed in how your files depend on each other between two scans.',
  compareBaseLabel: 'Compare against',
  compareHeadLabel: 'This scan',
  compareScanOption: '{date} · {source} · #{id}',
  compareScanEarlier: 'earlier',
  compareScanLater: 'later',
  compareScanSameTime: 'same time',
  compareBasePlaceholder: 'Choose a scan to compare against',
  compareBaseLaterNote: 'You are comparing against a later scan, so the result reads backwards in time.',
  compareNoEarlierNote: 'There is no earlier finished scan of this project. Choose a later scan to compare against.',
  compareBaseDefaultNote: 'We picked the previous scan of this project. Choose another one to compare against.',
  compareSummaryTitle: 'What changed',
  compareSummaryNone: 'No changes in how files depend on each other.',
  compareNewLinksOne: '1 new link',
  compareNewLinksMany: '{n} new links',
  compareRemovedLinksOne: '1 link removed',
  compareRemovedLinksMany: '{n} links removed',
  compareNewLoopsOne: '1 new loop',
  compareNewLoopsMany: '{n} new loops',
  compareLoopsFixedOne: '1 loop fixed',
  compareLoopsFixedMany: '{n} loops fixed',
  compareNewRuleBreaksOne: '1 new rule break',
  compareNewRuleBreaksMany: '{n} new rule breaks',
  compareRuleBreaksFixedOne: '1 rule break fixed',
  compareRuleBreaksFixedMany: '{n} rule breaks fixed',
  compareSideMeta: '{files} files, {links} links',
  compareAddedTitle: 'New links',
  compareAddedHint: 'A link is a place where one file imports another file or a package. These links are new in this scan.',
  compareRemovedTitle: 'Removed links',
  compareRemovedHint: 'These links were in the scan you compare against, but not in this scan.',
  compareLoopsTitle: 'New loops',
  compareLoopsHint: 'A loop is a group of files that depend on each other in a circle. Loops make changes harder, because changing one file can affect all of them.',
  compareLoopsFixedTitle: 'Loops fixed',
  compareLoopsFixedHint: 'These loops were in the scan you compare against, but not in this scan.',
  compareLoopFiles: '{n} files in this loop',
  compareRulesTitle: 'New rule breaks',
  compareRulesHint: 'A rule break is a link that your architecture rules do not allow, for example the screens reaching straight into the data layer.',
  compareRulesFixedTitle: 'Rule breaks fixed',
  compareRulesFixedHint: 'These rule breaks were in the scan you compare against, but not in this scan.',
  compareRuleModules: 'From {from} to {to}',
  compareRuleRule: 'Rule: {rule}',
  compareRuleWhere: 'Line {line}',
  compareLinkImports: 'imports',
  compareLinkReexports: 're-exports',
  compareLinkPackage: 'package',
  compareStatusNew: 'New',
  compareStatusRemoved: 'Removed',
  compareStatusFixed: 'Fixed',
  compareSectionNone: 'Nothing here.',
  compareTruncated: 'Showing the first {shown} of {total}. The summary above counts all of them.',
  compareLoadingTitle: 'Comparing the two scans…',
  compareErrorGeneric: 'We could not compare these scans. Try again, or choose a different scan.',
  compareErrorDifferentProject: 'These two scans belong to different projects, so they cannot be compared. Choose a scan from the same project.',
  compareErrorNotFound: 'We cannot find one of these scans, or you do not have access to it. Go back to the scan list and choose another.',
  compareErrorRunning: 'One of these scans is still running. Try again when it has finished.',
  compareRetry: 'Try again',
  compareChooseAnother: 'Choose another scan',
  compareBackToReport: 'Back to the scan report',
  compareNoBaseTitle: 'Nothing to compare with yet',
  compareNoBaseBody: 'This is the first finished scan of this project. Scan it again after your next change, then come back to see what changed.',
  compareNoBaseAction: 'Scan again',
  compareNoChangesTitle: 'No changes found',
  compareNoChangesBody: 'The files depend on each other in exactly the same way in both scans. Choose an older scan to look further back.',
  compareHeadNotReady: 'This scan has not finished, so it cannot be compared yet. Come back when it is done.',
  compareFilterLabel: 'Filter links by file path',
  compareFilterPlaceholder: 'Type part of a file path',
  compareFilterHint: 'Shows only new and removed links where the file path, on either side of the link, contains what you type.',
  compareFilterCount: '{shown} of {total} match',
  compareFilterClear: 'Clear filter',
  compareFilterListNone: 'No links in this list match this filter.',
  compareFilterNone: 'No links match “{query}”. Try a shorter part of the file path.'
}

export type CompareScansMessages = { [K in keyof typeof compareScansEn]: string }

export function compareScansMessages(locale: WebLocale): CompareScansMessages {
  if (locale === 'en') return compareScansEn
  return { ...compareScansEn, ...compareScansLocaleOverrides[locale] }
}

/** Fill {name} placeholders in a message. */
export function fillCompareText(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) =>
    key in values ? String(values[key]) : match
  )
}
