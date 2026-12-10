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
cp "$root/README.md" "$root/package.json" "$root/browser-phase.middleware.mjs" "$dest/"
mkdir -p "$dest/stats-page"
cp -R "$root/stats-page/." "$dest/stats-page/"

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
