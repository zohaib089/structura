import type { GrammarManifest } from './grammar-source.js'

/**
 * The SHA-256 pins of `grammars.manifest.json`, bundled as code for platforms that cannot read the packaged file
 * (the browser). A test keeps this identical to the JSON file; the Node platform keeps reading the file itself.
 */
export const GRAMMAR_PINS: GrammarManifest = {
  manifestVersion: 1,
  runtime: { sha256: 'beca80e44cccbf2299ed4d1e3fa6462a9a6fe818aeebf847547a392227ce4acc', version: '0.27.1' },
  grammars: {
    typescript: { sha256: '778025db5a8be0e70f8ccc3671e486dfeddd048c25d9e8a70c26de2e1bf6f97d', version: '0.3.1' },
    tsx: { sha256: '79e5da75ea62855a0cd67177685f0164eac87d5f630b3cbe1e0a099751ad30f8', version: '0.3.1' },
    javascript: { sha256: '5fb488d0cabb4775a594bab85682de5ad6ce83c0d6ac997a9f82dd084d571240', version: '0.3.1' },
    python: { sha256: '16108b50df4ee9a30168794252ab55e7c93bfc5765d7fa0aa3e335752c515f47', version: '0.3.1' }
  }
}
