#!/usr/bin/env bash
set -euo pipefail

cd "$(git rev-parse --show-toplevel)"
revision=$(git rev-parse HEAD)
version=$(bun -p "require('./manifest.dag.json').version")
if [[ ! -f dist_dag/manifest.json || ! -f dist_firefox/manifest.json ]]; then
  echo 'Build and check dist_dag and dist_firefox before packaging.' >&2
  exit 1
fi

scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
git clone --quiet --local --no-checkout . "$scratch/source"
git -C "$scratch/source" checkout --quiet --detach "$revision"
(
  cd "$scratch/source"
  bun install --frozen-lockfile
  bun run build:dag
  bun run build:firefox
)
bun -e "if (![require('./package.json'), require('./dist_dag/manifest.json'), require('./dist_firefox/manifest.json')].every(m => m.version === process.argv[1])) process.exit(1)" "$version"

mkdir -p .build/releases

package_target() {
  local dir="$1"
  local archive="$2"
  (cd "$dir" && zip -q -r -X "$scratch/$archive" .)
  unzip -q "$scratch/$archive" -d "$scratch/packaged-$dir"
  # The distributable must match both the installed directory and a fresh build of HEAD.
  diff -qr "$dir" "$scratch/packaged-$dir"
  diff -qr "$scratch/source/$dir" "$scratch/packaged-$dir"
  mv "$scratch/$archive" ".build/releases/$archive"
  shasum -a 256 ".build/releases/$archive"
}

echo "Verified $revision"
package_target dist_dag "DaG-$version-chrome.zip"
package_target dist_firefox "DaG-$version-firefox.zip"
