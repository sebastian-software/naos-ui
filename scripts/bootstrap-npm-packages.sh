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
skip_list="${NAOS_BOOTSTRAP_SKIP-}"

apply=false
packages=()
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
    *) packages+=("$arg") ;;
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

if ! user="$(npm whoami 2>/dev/null)"; then
  echo "Not logged in to npm. Run \`npm login\` first." >&2
  exit 1
fi

if [ "${#packages[@]}" -eq 0 ]; then
  while IFS= read -r name; do packages+=("$name"); done < <(
    node --input-type=module -e '
      const { publicPackages } = await import("./scripts/release-set.mjs")
      for (const { name } of publicPackages) console.log(name)
    '
  )
fi

is_skipped() {
  local name
  for name in $skip_list; do [ "$name" = "$1" ] && return 0; done
  return 1
}

# Prints "yes" or "no"; any error other than 404 stops the script.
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

# Prints "yes" or "no" for an existing package.
has_trusted_publisher() {
  local output
  output="$(npm trust list "$1" --json 2>/dev/null || true)"
  node -e '
    let data
    try { data = JSON.parse(process.argv[1] || "null") } catch { data = null }
    if (data && data.error) {
      // A package without a trusted publisher may answer 404.
      if (/\b404\b/.test(data.error.summary ?? "")) {
        console.log("no")
        process.exit(0)
      }
      console.error(`npm trust list ${process.argv[2]} failed: ${data.error.summary}`)
      process.exit(1)
    }
    const list = Array.isArray(data) ? data : data ? [data] : []
    console.log(list.length > 0 ? "yes" : "no")
  ' "$output" "$1"
}

publish_placeholder() {
  local name="$1" dir status=0
  dir="$(mktemp -d)"
  (
    cd "$dir"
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
    ' "$name" "$placeholder_version" "$repo"
    printf '# %s\n\nPlaceholder for [Naos UI](https://github.com/%s). Install a later version.\n' \
      "$name" "$repo" >README.md
    npm publish --access public
  ) || status=$?
  rm -rf "$dir"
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
  fi

  trusted="$(has_trusted_publisher "$name")"
  if [ "$trusted" = yes ]; then
    echo "$name: trusted publisher already configured"
    continue
  fi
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
