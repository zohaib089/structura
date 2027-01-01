/**
 * Shared multi-language test-file detection (browser-safe).
 * Promoted from the CLI MCP tool helper so the engine, CLI, MCP and CI comment agree.
 */
const TEST_DIR_SEGMENTS = new Set([
  'test', 'tests', '__tests__', 'spec', 'specs', 'testing', '__mocks__', 'e2e',
  'androidtest', 'integration_test', 'integration-tests', 'integration_tests', 'unittests', 'unit-tests'
])

const TEST_FILE_PATTERNS: readonly RegExp[] = [
  /[.](test|spec)[.][^/]+$/i,
  /_tests?[.](go|py|dart|rs|rb|exs|cc|cpp|c|scala|cs)$/,
  /^test_[^/]+[.]py$/,
  /_spec[.]rb$/,
  /(Test|Tests|IT|ITs|Spec|Specs)[.](java|kt|kts|scala|groovy|cs|swift|fs|vb)$/,
  /^conftest[.]py$/,
  /^tests?[.](py|rs|rb|go)$/,
  /(Test|Tests|Spec)\.m$/
]

/** True when a repo-relative path follows a common test-file convention across supported languages. */
export function isTestPath(path: string): boolean {
  const parts = path.split('\\').join('/').split('/')
  const base = parts.at(-1) ?? path
  for (let i = 0; i < parts.length - 1; i += 1) {
    const segment = (parts[i] ?? '').toLowerCase()
    if (TEST_DIR_SEGMENTS.has(segment)) return true
    // Maven/Gradle: src/test/java, src/test/kotlin, src/test/scala (also covered by the test folder above).
    if (segment === 'src' && parts[i + 1] === 'test' && ['java', 'kotlin', 'scala', 'groovy'].includes(parts[i + 2] ?? '')) return true
    // Swift and C#: FooTests.xctest bundles and Foo.Tests projects are usually folder names.
    const original = parts[i] ?? ''
    if (/[.A-Za-z0-9](?:Tests|\.Test|\.Tests|\.UnitTests|\.IntegrationTests)$/.test(original)) return true
  }
  return TEST_FILE_PATTERNS.some(pattern => pattern.test(base))
}
