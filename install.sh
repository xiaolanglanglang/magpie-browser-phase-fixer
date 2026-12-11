#!/bin/sh
set -eu

root=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
config_dir="${MAGPIE_CONFIG_DIR:-$HOME/.config/magpie}"
dest="$config_dir/plugins/local/browser-phase"
plugin="$dest/browser-phase.middleware.mjs"

if ! command -v magpie >/dev/null 2>&1; then
  echo "magpie is not on PATH" >&2
  exit 1
fi

mkdir -p "$dest"
cp "$root/README.md" "$root/package.json" \
  "$root/browser-phase.middleware.mjs" "$root/gateway.hooks.mjs" "$dest/"
mkdir -p "$dest/lib" "$dest/stats-page/page"
cp "$root/lib/phase.mjs" "$root/lib/state.mjs" "$dest/lib/"
cp "$root/stats-page/page/index.html" "$root/stats-page/page/app.js" \
  "$root/stats-page/page/style.css" "$dest/stats-page/page/"

# The port-based version's service, its log scanner and its redirect page.
# stats-page/page/stats.js is the snapshot the hook writes and is kept.
rm -f "$dest/stats-page/service.mjs" "$dest/stats-page/lib/stats.mjs" \
  "$dest/stats-page/page/boot.js"
rm -rf "$dest/stats-page/public"

# Remove the old single-file registration, if this machine still has it.
plugins=$(magpie plugin list --json)
case "$plugins" in
  *"$plugin"*)
    magpie plugin off "$plugin"
    magpie plugin rm "$plugin"
    ;;
esac

magpie plugin add "$dest"
magpie plugin builtin on middleware

printf '\nInstalled %s\n' "$dest"
magpie plugin list
