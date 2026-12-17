#!/usr/bin/env node
import { runCli } from "./cli.js"

// The bin entry always runs the CLI. Package managers start it through
// `node_modules/.bin` symlinks or shims, so comparing `process.argv[1]` with
// this module's path is not a reliable "am I the main module" check.
runCli().then((exitCode) => {
  process.exitCode = exitCode
})
