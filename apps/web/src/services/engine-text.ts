import type { EngineTextMessages, UnresolvedReasonCode } from './scan-report-engine-locale-overrides'

/**
 * Turn the engine's English-only strings into the reader's language.
 * Each helper matches the exact sentences the engine and analysers write today and returns the raw text for
 * anything else (linter output, file names, user code), so nothing is ever lost.
 */

const UNRESOLVED_CODES: ReadonlySet<string> = new Set([
  'config-outside-root',
  'non-literal-specifier',
  'not-found',
  'outside-root',
  'target-ignored',
  'unsupported-resolution',
  'unsupported-specifier'
])

export function localizeUnresolvedReason(reason: string, m: EngineTextMessages): string {
  return UNRESOLVED_CODES.has(reason) ? m.engineUnresolvedReasons[reason as UnresolvedReasonCode] : reason
}

export function localizeAnalyserReason(reason: string | undefined, m: EngineTextMessages): string | undefined {
  if (!reason) return reason
  const r = m.engineAnalyserReasons
  if (reason === 'No package-lock.json present.') return r.noLockfile
  if (reason === 'Upload scan has no .git directory.') return r.uploadNoGit
  if (reason === 'No .git directory in scan root.') return r.noGitDir
  if (reason === 'npm audit requires network; offline mode enabled.') return r.npmOffline
  if (reason === 'No Python lockfile or requirements file found.') return r.noPythonLockfile
  if (reason === 'pip-audit unavailable offline.') return r.pipOffline
  const missing = /^([A-Za-z0-9._-]+)(?: executable)? not found on PATH\.$/.exec(reason)
  if (missing) return r.notFound(missing[1] ?? reason)
  const slow = /^([A-Za-z0-9._ -]+) timed out\.$/.exec(reason)
  if (slow) return r.timedOut(slow[1] ?? reason)
  return reason
}

function symbolKind(kind: string, m: EngineTextMessages): string {
  return (m.engineSymbolKinds as Record<string, string>)[kind] ?? kind
}

function capitalised(text: string): string {
  return text.charAt(0).toLocaleUpperCase() + text.slice(1)
}

export interface FindingText {
  message: string
  rule?: string | null
  tool?: string | null
}

export function localizeFindingMessage(finding: FindingText, m: EngineTextMessages): string {
  const f = m.engineFindings
  const text = finding.message
  switch (finding.rule) {
    case 'graph/large-file': {
      const hit = /^Large file \((\d+) lines\)\.$/.exec(text)
      return hit ? f.largeFile(hit[1]!) : text
    }
    case 'graph/large-function': {
      const hit = /^Large (\w+) "(.*)" \(~(\d+) lines\)\.$/.exec(text)
      return hit ? capitalised(f.largeFunction(symbolKind(hit[1]!, m), hit[2]!, hit[3]!)) : text
    }
    case 'graph/god-module': {
      const hit = /^God module: (\d+) incoming import edges\.$/.exec(text)
      return hit ? f.godModule(hit[1]!) : text
    }
    case 'graph/high-fan-in': {
      const hit = /^High fan-in module \((\d+) incoming imports\)\.$/.exec(text)
      return hit ? f.highFanIn(hit[1]!) : text
    }
    case 'graph/import-cycle': {
      const hit = /^Import cycle: (.+)$/.exec(text)
      return hit ? f.importCycle(hit[1]!) : text
    }
    case 'graph/unused-file':
      return text === 'File is not imported by any other file in the graph.' ? f.unusedFile : text
    case 'graph/unused-dependency': {
      const hit = /^Dependency "(.*)" is declared but never imported\.$/.exec(text)
      return hit ? f.unusedDependency(hit[1]!) : text
    }
    case 'graph/unused-export': {
      const hit = /^Exported (\w+) "(.*)" appears unused\.$/.exec(text)
      return hit ? f.unusedExport(symbolKind(hit[1]!, m), hit[2]!) : text
    }
    case 'history/hotspot': {
      const hit = /^High churn hotspot \(score (\d+)\)\.$/.exec(text)
      return hit ? f.churnHotspot(hit[1]!) : text
    }
    default:
      return text
  }
}

export function localizeImprovementMessage(text: string, m: EngineTextMessages): string {
  const i = m.engineImprovements
  let hit: RegExpExecArray | null
  if ((hit = /^Split (.+) into smaller modules to reduce maintenance risk\.$/.exec(text))) return i.splitFile(hit[1]!)
  if ((hit = /^Extract helpers from large functions in (.+)\.$/.exec(text))) return i.extractHelpers(hit[1]!)
  if ((hit = /^Refactor (.+) to reduce coupling; consider extracting shared utilities\.$/.exec(text))) return i.reduceCoupling(hit[1]!)
  if (text === 'Break the import cycle by introducing an intermediate module or inverting dependencies.') return i.breakCycle
  if ((hit = /^Remove unused file (.+) or wire it into the module graph\.$/.exec(text))) return i.removeUnusedFile(hit[1]!)
  if ((hit = /^Remove or use the unused export in (.+)\.$/.exec(text))) return i.removeUnusedExport(hit[1]!)
  if ((hit = /^Remove unused dependency "(.*)" from package manifests\.$/.exec(text))) return i.removeUnusedDependency(hit[1]!)
  if ((hit = /^Fix (\S+) rule (\S*) in (.+)\.$/.exec(text))) return i.fixLinter(hit[1]!, hit[2]!, hit[3]!)
  if ((hit = /^Review security finding \((.+?)\) in (.+)\.$/.exec(text))) return i.reviewSecurity(hit[1]!, hit[2]!)
  if ((hit = /^Review churn hotspot (.+); add tests or refactor unstable areas\.$/.exec(text))) return i.reviewChurn(hit[1]!)
  return text
}

export function localizeToolName(tool: string | null | undefined, m: EngineTextMessages): string | null | undefined {
  return tool === 'graph-heuristics' ? m.engineToolGraphChecks : tool
}

export function localizeLinkKind(kind: string, m: EngineTextMessages): string {
  return (m.engineLinkKinds as Record<string, string>)[kind] ?? kind
}

export function localizeArchitectureRule(rule: string, m: EngineTextMessages): string {
  return (m.engineArchitectureRules as Record<string, string>)[rule] ?? rule
}

export function localizeProvenance(value: string, m: EngineTextMessages): string {
  return (m.engineProvenance as Record<string, string>)[value] ?? value
}
