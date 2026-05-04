#!/usr/bin/env sh
# Overrides Material Icon Theme's generated `eze` clone with the real eze-dark.svg.
# Re-run after Material Icon Theme regenerates clones (e.g. settings change or extension update).
set -eu

SCRIPT_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
SOURCE_SVG="${SCRIPT_DIR}/icons/eze-dark.svg"

EXTENSIONS_DIR="${HOME}/.vscode/extensions"
TARGETS=$(find "${EXTENSIONS_DIR}" -maxdepth 5 -type f -path "*/pkief.material-icon-theme-*/icons/clones/eze~*.svg" 2>/dev/null || true)

if [ -z "${TARGETS}" ]; then
  echo "No Material Icon Theme eze clone found. Make sure:"
  echo "  1. Material Icon Theme is installed."
  echo "  2. Workspace .vscode/settings.json has the customClones entry."
  echo "  3. VS Code has been opened in this workspace at least once after settings change."
  exit 1
fi

for TARGET in ${TARGETS}; do
  cp "${SOURCE_SVG}" "${TARGET}"
  echo "Overrode: ${TARGET}"
done

echo "Done. Reload the VS Code window to see the icon."
