export {
  AdapterLoadError,
  type AdapterFileInput,
  type AdapterParseOutcome,
  type AdapterParseResult,
  type ExtractLimits,
  type ExtractedBinding,
  type ExtractedCall,
  type ExtractedReference,
  type ExtractedSymbol,
  type LanguageAdapter,
  type ModuleResolver,
  type ResolveOutcome,
  type SyntaxIssue
} from './adapter.js'
export { grammarFor, parseSource } from './parse-source.js'
export { ParsePool } from './pool.js'
export {
  GRAMMAR_IDS,
  TreeSitterRuntime,
  grammarFingerprint,
  loadManifest,
  type GrammarId,
  type RuntimeOverrides
} from './tree-sitter-runtime.js'
export {
  TS_JS_ADAPTER_ID,
  TS_JS_ADAPTER_VERSION,
  createTypeScriptJavaScriptAdapter,
  shutdownParsePool
} from './ts-js/adapter.js'
export { TsJsResolver, type ConfigIssue, type ResolverContext } from './ts-js/resolver.js'
export {
  PYTHON_ADAPTER_ID,
  PYTHON_ADAPTER_VERSION,
  createPythonAdapter,
  shutdownPythonParsePool
} from './python/adapter.js'
export { PythonResolver, type PythonResolverContext } from './python/resolver.js'
export {
  GO_ADAPTER_ID,
  GO_ADAPTER_VERSION,
  createGoAdapter
} from './go/adapter.js'
export { GoResolver, parseGoModulePath, type GoResolverContext } from './go/resolver.js'
export {
  JAVA_ADAPTER_ID,
  JAVA_ADAPTER_VERSION,
  createJavaAdapter
} from './java/adapter.js'
export { JavaResolver, type JavaResolverContext } from './java/resolver.js'
export {
  RUST_ADAPTER_ID,
  RUST_ADAPTER_VERSION,
  createRustAdapter
} from './rust/adapter.js'
export { RustResolver, type RustResolverContext } from './rust/resolver.js'
export {
  CSHARP_ADAPTER_ID,
  CSHARP_ADAPTER_VERSION,
  createCSharpAdapter
} from './csharp/adapter.js'
export {
  C_CPP_ADAPTER_ID,
  C_CPP_ADAPTER_VERSION,
  createCCppAdapter
} from './c-cpp/adapter.js'
export { CIncludeResolver, parseCompileCommands, type CIncludeContext, type CIncludeDirs } from './c-cpp/resolver.js'
export { readCSharpNamespaces } from './csharp/extract.js'
export {
  PHP_ADAPTER_ID,
  PHP_ADAPTER_VERSION,
  createPhpAdapter
} from './php/adapter.js'
export { PhpResolver, parseComposerAutoload, type PhpResolverContext } from './php/resolver.js'
export { CSharpResolver, parseCsprojProjectReferences, type CSharpResolverContext } from './csharp/resolver.js'
export { parseJsonc } from './ts-js/jsonc.js'
export { sanitizeDocSummary } from './doc-summary.js'
