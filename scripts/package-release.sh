#!/usr/bin/env bash
set -euo pipefail

cd "$(git rev-parse --show-toplevel)"
revision=$(git rev-parse HEAD)
version=$(bun -p "require('./manifest.dag.json').version")
if [[ ! -f dist_dag/manifest.json ]]; then
  echo 'Build and check dist_dag in Chrome before packaging.' >&2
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
)
bun -e "if (![require('./package.json'), require('./dist_dag/manifest.json')].every(m => m.version === process.argv[1])) process.exit(1)" "$version"

archive="DaG-$version-chrome.zip"
(cd dist_dag && zip -q -r -X "$scratch/$archive" .)
unzip -q "$scratch/$archive" -d "$scratch/packaged"
# The distributable must match both the installed directory and a fresh build of HEAD.
diff -qr dist_dag "$scratch/packaged"
diff -qr "$scratch/source/dist_dag" "$scratch/packaged"
mkdir -p .build/releases
mv "$scratch/$archive" ".build/releases/$archive"
echo "Verified $revision"
shasum -a 256 ".build/releases/$archive"
