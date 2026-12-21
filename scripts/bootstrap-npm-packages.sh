#!/usr/bin/env bash
# Bootstraps npm Trusted Publishing for every package in the release set.
#
# Trusted Publishing can only be configured for a package that already exists
# on npm. For each package this script
#
#   1. publishes an empty 0.0.0 placeholder if the name isn't on npm yet, then
#   2. adds a GitHub Actions trusted publisher for .github/workflows/release.yml
#      if the package has none.
#
# After that, the Release workflow publishes real versions through OIDC; no
# NPM_TOKEN secret is needed. See docs/npm-publishing.md.
#
# Usage:
#   scripts/bootstrap-npm-packages.sh            # show what would happen
#   scripts/bootstrap-npm-packages.sh --apply    # publish placeholders, add trust
#   scripts/bootstrap-npm-packages.sh --apply @naos-ui/core @naos-ui/vite
#
# Needs npm 11.15 or newer, `npm login` with an account that can publish to the
# @naos-ui scope, and 2FA on that account. npm asks for 2FA on the first write;
# choose "skip two-factor authentication for the next 5 minutes" in the browser
# so the remaining packages go through without another prompt.
#
# Environment:
#   NAOS_BOOTSTRAP_SKIP   space-separated package names to leave out

# The inline node scripts are single-quoted on purpose.
# shellcheck disable=SC2016

set -euo pipefail

readonly repo="sebastian-software/naos-ui"
readonly workflow="release.yml"
readonly placeholder_version="0.0.0"

apply=false
requested=()
for arg in "$@"; do
  case "$arg" in
    --apply) apply=true ;;
    -h | --help)
      sed -n '2,/^$/s/^# \{0,1\}//p' "$0"
      exit 0
      ;;
    -*)
      echo "Unknown option: $arg" >&2
      exit 2
      ;;
    *) requested+=("$arg") ;;
  esac
done

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root"

npm_version="$(npm --version)"
if ! node -e '
  const [major, minor] = process.argv[1].split(".").map(Number)
  process.exit(major > 11 || (major === 11 && minor >= 15) ? 0 : 1)
' "$npm_version"; then
  echo "npm $npm_version is too old: npm trust needs 11.15 or newer (npm i -g npm@latest)." >&2
  exit 1
fi

# The release set decides which names may be published; a typo on the command
# line must not reserve a new name on npm.
release_set="$(
  node --input-type=module -e '
    const { publicPackages } = await import("./scripts/release-set.mjs")
    for (const { name } of publicPackages) console.log(name)
  '
)"
packages=()
while IFS= read -r name; do
  if [ -n "$name" ]; then packages+=("$name"); fi
done <<<"$release_set"
if [ "${#packages[@]}" -eq 0 ]; then
  echo "scripts/release-set.mjs listed no packages." >&2
  exit 1
fi
if [ "${#requested[@]}" -gt 0 ]; then
  for name in "${requested[@]}"; do
    known=false
    for candidate in "${packages[@]}"; do
      if [ "$candidate" = "$name" ]; then known=true; fi
    done
    if ! $known; then
      echo "$name is not in the release set (scripts/release-set.mjs)." >&2
      exit 2
    fi
  done
  packages=("${requested[@]}")
fi

skipped=()
read -r -a skipped <<<"${NAOS_BOOTSTRAP_SKIP-}" || true

if ! user="$(npm whoami 2>/dev/null)"; then
  echo "Not logged in to npm. Run \`npm login\` first." >&2
  exit 1
fi

is_skipped() {
  local name
  [ "${#skipped[@]}" -gt 0 ] || return 1
  for name in "${skipped[@]}"; do [ "$name" = "$1" ] && return 0; done
  return 1
}

# Prints "yes" or "no"; any error other than a 404 stops the script.
package_exists() {
  local output
  if output="$(npm view "$1" name 2>&1)"; then
    echo yes
  elif grep -q "E404" <<<"$output"; then
    echo no
  else
    echo "npm view $1 failed:" >&2
    echo "$output" >&2
    exit 1
  fi
}

# Prints "yes" when the package has this repo's release.yml as its trusted
# publisher, "no" when it has none, and "other:<details>" when it has a
# different one. Any other error stops the script.
trusted_publisher_state() {
  local output errors status=0 result=0
  errors="$(mktemp)"
  output="$(npm trust list "$1" --json 2>"$errors")" || status=$?
  node -e '
    const [text, name, status, errors, repo, workflow] = process.argv.slice(1)
    let configs
    try {
      // One JSON value, or (with several publishers) objects one after another.
      const trimmed = text.trim()
      configs = trimmed === "" ? [] : JSON.parse(
        trimmed.startsWith("[") ? trimmed : `[${trimmed.replace(/\}\s*\{/g, "},{")}]`,
      )
    } catch {
      configs = undefined
    }
    if (configs && configs.length === 1 && configs[0]?.error) {
      const { code, summary } = configs[0].error
      if (code === "E404") {
        console.log("no")
        process.exit(0)
      }
      if (code === "EOTP") {
        console.error(`npm trust list ${name} needs 2FA. Run it once in this terminal, then rerun the script.`)
        process.exit(1)
      }
      console.error(`npm trust list ${name} failed: ${code} ${summary}`)
      process.exit(1)
    }
    if (!configs || status !== "0") {
      console.error(`npm trust list ${name} failed (exit ${status}):\n${errors || text}`)
      process.exit(1)
    }
    // The release job runs without an environment and needs `npm publish`.
    const matches = configs.some((config) => {
      if (!config || typeof config !== "object") return false
      const permissions = config.permissions
      return (
        config.type === "github" &&
        (config.repository ?? config.claims?.repository) === repo &&
        (config.file ?? config.claims?.workflow_ref?.file) === workflow &&
        !(config.environment ?? config.claims?.environment) &&
        (!Array.isArray(permissions) || permissions.includes("createPackage"))
      )
    })
    console.log(
      configs.length === 0 ? "no" : matches ? "yes" : `other:${JSON.stringify(configs)}`,
    )
  ' "$output" "$1" "$status" "$(cat "$errors")" "$repo" "$workflow" || result=1
  rm -f -- "$errors"
  return "$result"
}

publish_placeholder() {
  local name="$1" dir status=0
  dir="$(mktemp -d)" || return 1
  if [ -z "$dir" ] || [ ! -d "$dir" ]; then return 1; fi
  (
    cd "$dir" &&
      node -e '
        const [name, version, repo] = process.argv.slice(1)
        const manifest = {
          name,
          version,
          description: "Placeholder that reserves this name for Naos UI. Install a later version.",
          license: "Apache-2.0",
          repository: { type: "git", url: `git+https://github.com/${repo}.git` },
        }
        require("node:fs").writeFileSync("package.json", JSON.stringify(manifest, null, 2) + "\n")
      ' "$name" "$placeholder_version" "$repo" &&
      printf '# %s\n\nPlaceholder for [Naos UI](https://github.com/%s). Install a later version.\n' \
        "$name" "$repo" >README.md &&
      npm publish --access public --provenance=false
  ) || status=$?
  rm -rf -- "$dir"
  return "$status"
}

add_trusted_publisher() {
  npm trust github "$1" --file "$workflow" --repo "$repo" --allow-publish --yes
}

echo "npm $npm_version, logged in as $user"
$apply || echo "Plan only. Run with --apply to make these changes."
echo

failed=()
for name in "${packages[@]}"; do
  if is_skipped "$name"; then
    echo "$name: skipped (NAOS_BOOTSTRAP_SKIP)"
    continue
  fi

  exists="$(package_exists "$name")"
  if [ "$exists" = no ]; then
    if ! $apply; then
      echo "$name: would publish $placeholder_version, then add the trusted publisher"
      continue
    fi
    echo "$name: publishing $placeholder_version placeholder"
    if ! publish_placeholder "$name"; then
      failed+=("$name (publish)")
      continue
    fi
    sleep 2
    # Just created, so it has no trusted publisher yet.
    state=no
  else
    state="$(trusted_publisher_state "$name")"
  fi

  case "$state" in
    yes)
      echo "$name: trusted publisher already configured"
      continue
      ;;
    other:*)
      echo "$name: has a different trusted publisher, left as is: ${state#other:}" >&2
      failed+=("$name (different trusted publisher; check npm trust list $name)")
      continue
      ;;
    no) ;;
    *)
      echo "Unexpected trusted publisher state for $name: $state" >&2
      exit 1
      ;;
  esac
  if ! $apply; then
    echo "$name: would add the trusted publisher ($repo, $workflow)"
    continue
  fi
  echo "$name: adding the trusted publisher ($repo, $workflow)"
  add_trusted_publisher "$name" || failed+=("$name (trust)")
  sleep 2
done

echo
if [ "${#failed[@]}" -gt 0 ]; then
  echo "Failed:" >&2
  printf '  %s\n' "${failed[@]}" >&2
  echo "Rerun the script; it skips what's already done." >&2
  exit 1
fi
echo "Done."
