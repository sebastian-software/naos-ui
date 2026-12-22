// Minimal argument parser: `--flag`, `--key value`, `--key=value`, repeatable keys.

/**
 * @param {string[]} argv
 * @param {{ booleans?: string[], repeatable?: string[], values?: string[] }} [spec]
 */
export function parseArgs(argv, { booleans = [], repeatable = [], values = [] } = {}) {
  const known = new Set([...booleans, ...repeatable, ...values])
  const options = {}
  const positionals = []
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]
    if (argument === "--") continue
    if (!argument.startsWith("--")) {
      positionals.push(argument)
      continue
    }
    let name = argument.slice(2)
    let value
    const equals = name.indexOf("=")
    if (equals !== -1) {
      value = name.slice(equals + 1)
      name = name.slice(0, equals)
    }
    if (!name || !known.has(name)) {
      throw new Error(`Unknown option: --${name}`)
    }
    if (booleans.includes(name)) {
      if (equals !== -1) {
        throw new Error(`Option --${name} does not take a value`)
      }
      value = true
    } else if (equals === -1) {
      value = argv[index + 1]
      if (value === undefined || value.startsWith("--")) {
        throw new Error(`Missing value for --${name}`)
      }
      index += 1
    }
    if (repeatable.includes(name)) {
      ;(options[name] ??= []).push(value)
    } else {
      options[name] = value
    }
  }
  return { options, positionals }
}

/** Splits `a,b,c` option values (also when repeated) into a flat list, or null. */
export function listOption(value) {
  if (value === undefined) return null
  const values = Array.isArray(value) ? value : [value]
  return values
    .flatMap((entry) => String(entry).split(","))
    .map((entry) => entry.trim())
    .filter(Boolean)
}
