#!/usr/bin/env node
import { pathToFileURL } from 'node:url'
import { discardOutputTemps } from '@atlasmith/engine'
import { handleOutputErrors } from './output-errors.js'
import { run } from './run.js'

const invoked = process.argv[1] ? pathToFileURL(process.argv[1]).href : ''
if (import.meta.url === invoked) {
  const pipeClosed = handleOutputErrors([process.stdout, process.stderr], discardOutputTemps, code => process.exit(code))
  process.on('SIGINT', () => {
    void discardOutputTemps().finally(() => {
      process.exitCode = 130
      process.exit(130)
    })
  })
  run(process.argv.slice(2)).then(code => {
    if (!pipeClosed()) process.exitCode = code
  }).catch(error => {
    if (pipeClosed()) return
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  })
}
