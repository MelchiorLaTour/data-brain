#!/usr/bin/env bash
# WSL launcher. bin/ scripts handle Linux themselves (bin/compat.sh); this is a convenience entry point.
set -eu
# The engine is shared with the Mac version: Downloads/Mac/Terminal version (recommended).
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../Mac/Terminal version (recommended)" && pwd)"

usage() {
  echo "usage: bash data-brain-wsl.sh {install|verify|fts|look|search|refresh|recent|extract|rebuild} [arguments]" >&2
  exit 64
}

[ "$#" -gt 0 ] || usage
command="$1"
shift

case "$command" in
  install) exec bash "$(dirname "${BASH_SOURCE[0]}")/install-wsl.sh" "$@" ;;
  verify) exec bash "$ROOT/verify-install.sh" "$@" ;;
  fts|look|search|refresh|recent|extract|rebuild) exec bash "$ROOT/bin/$command.sh" "$@" ;;
  *) usage ;;
esac
