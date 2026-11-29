#!/usr/bin/env bash
# recent.sh — show the N most-recently-MODIFIED indexed notes (P3 Option A, freshness signal).
# Stats canonical paths from moc/index.tsv by mtime; no schema change, stores nothing. Claude-OFF safe.
# Usage:  bin/recent.sh [N]   (default 20)
set -uo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
[ ! -f "$ROOT/bin/compat.sh" ] || source "$ROOT/bin/compat.sh"   # Linux / Windows WSL: BSD stat/date forms
INDEX="$ROOT/moc/index.tsv"
N="${1:-20}"
[ -s "$INDEX" ] || { echo "error: $INDEX missing/empty" >&2; exit 1; }
tmp="$(mktemp)"; trap 'rm -f "$tmp"' EXIT
# path-on-disk <TAB> title <TAB> path-as-indexed, for every note row.
awk -F'\t' -v home="$HOME" '$1 != "" && $1 !~ /^#/ { p = $1; if (p ~ /^~/) p = home substr(p, 2); print p "\t" $2 "\t" $1 }' "$INDEX" > "$tmp"
# One stat call for all of them (xargs batches), not one per note: on Windows WSL each separate
# call cost several program starts, which made this take minutes on a few thousand notes.
cut -f1 "$tmp" | tr '\n' '\0' | xargs -0 stat -f '%m%t%N' 2>/dev/null \
| awk -F'\t' 'FILENAME == "-" { m[$2] = $1; next } ($1 in m) { print m[$1] "\t" $2 "\t" $3 }' - "$tmp" \
| sort -rn | head -n "$N" | while IFS=$'\t' read -r m title canon; do
  printf '%s  %s  (%s)\n' "$(date -r "$m" '+%Y-%m-%d')" "$title" "$canon"
done
