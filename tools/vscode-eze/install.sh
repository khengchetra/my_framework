#!/usr/bin/env sh
set -eu

EXTENSION_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
PACKAGE_NAME="$(node -p "require('${EXTENSION_DIR}/package.json').publisher + '.' + require('${EXTENSION_DIR}/package.json').name + '-' + require('${EXTENSION_DIR}/package.json').version")"
TARGET_DIR="${HOME}/.vscode/extensions/${PACKAGE_NAME}"

mkdir -p "${TARGET_DIR}"
cp -R "${EXTENSION_DIR}/." "${TARGET_DIR}/"

echo "Installed Eze VS Code extension to ${TARGET_DIR}"
echo "Restart VS Code, then open a .eze file."
echo "For the file icon, select: Preferences: File Icon Theme -> Eze File Icons"
