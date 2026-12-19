#!/usr/bin/env node
import { runCreateNaos } from "./cli.js"

runCreateNaos(process.argv.slice(2), process).then((exitCode) => {
  process.exitCode = exitCode
})
