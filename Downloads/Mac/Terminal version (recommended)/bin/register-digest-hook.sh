#!/usr/bin/env bash
# register-digest-hook.sh — register brain-digest.sh as a SessionStart hook in the GLOBAL
# ~/.claude/settings.json. Idempotent (won't double-add). Backs up first.
# If a digest hook already exists but runs a brain-digest.sh that is gone (the engine folder
# moved in an update) or runs this engine's path unquoted (its folder name has spaces, so the
# shell splits it), the hook is repointed here instead of a second one being added. A hook for
# another DataBrain install that still exists is left alone.
# Run this by hand (editing global settings via Claude's own tools trips the self-mod
# classifier; a script you run does not).
# Usage:  bash path/to/bin/register-digest-hook.sh [--repair-only] [path/to/settings.json]
#   --repair-only  fix an existing hook, never add one. The Windows update uses it, also on the
#                  Windows-side settings.json whose hook runs through wsl.exe.
set -euo pipefail
REPAIR_ONLY=0
[ "${1:-}" = --repair-only ] && { REPAIR_ONLY=1; shift; }
SETTINGS="${1:-$HOME/.claude/settings.json}"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DIGEST="$ROOT/bin/brain-digest.sh"
# Double quotes, not single: they also hold when Windows runs the hook through cmd.exe or Git Bash.
QUOTED="\"$DIGEST\""
HOOKCMD="bash $QUOTED"
# Windows WSL 2 can take ~6s to boot on a cold start, so the hook needs longer there.
TIMEOUT=5
grep -qi microsoft /proc/version 2>/dev/null && TIMEOUT=30

if [ ! -f "$SETTINGS" ]; then
  [ "$REPAIR_ONLY" = 1 ] && { echo "no settings.json at $SETTINGS, nothing to repair."; exit 0; }
  echo "no settings.json at $SETTINGS" >&2; exit 1
fi
command -v jq >/dev/null || { echo "jq not found" >&2; exit 1; }

# The script a digest hook command runs: the text after "bash " up to brain-digest.sh, unquoted.
digest_path() {
  local r="${1#*bash }"
  r="${r%%brain-digest.sh*}brain-digest.sh"
  printf '%s' "${r#[\"\']}"
}

found=0 fixes='{}'
while IFS= read -r cmd; do
  found=1
  [[ "$cmd" == *"$QUOTED"* ]] && continue
  path="$(digest_path "$cmd")"
  if [ "$path" = "$DIGEST" ] || [ ! -f "$path" ]; then
    post="${cmd#*brain-digest.sh}"
    new="${cmd%%bash *}$HOOKCMD${post#[\"\']}"
    fixes="$(jq -n --argjson m "$fixes" --arg k "$cmd" --arg v "$new" '$m + {($k): $v}')"
  fi
done < <(jq -r '.. | objects | .command? // empty | strings | select(test("brain-digest\\.sh"))' "$SETTINGS")

if [ "$found" = 0 ] && [ "$REPAIR_ONLY" = 1 ]; then
  echo "no digest hook in $SETTINGS, nothing to repair."; exit 0
fi
if [ "$found" = 1 ] && [ "$fixes" = '{}' ]; then
  echo "already registered — nothing to do."; exit 0
fi

cp "$SETTINGS" "$SETTINGS.bak-graft3"
tmp="$(mktemp)"
if [ "$found" = 1 ]; then
  jq --argjson m "$fixes" --argjson t "$TIMEOUT" \
    'walk(if type == "object" and (.command | type) == "string" and $m[.command] != null
          then .timeout = ([.timeout // 0, $t] | max) | .command = $m[.command] else . end)' \
    "$SETTINGS" > "$tmp"
  done_msg="repointed the digest hook to $DIGEST."
else
  jq --arg cmd "$HOOKCMD" --argjson timeout "$TIMEOUT" \
    '.hooks.SessionStart += [{"matcher":"startup|clear|compact","hooks":[{"type":"command","command":$cmd,"timeout":$timeout}]}]' \
    "$SETTINGS" > "$tmp"
  done_msg="registered."
fi

# sanity: valid JSON + the hook is actually present, else keep the original untouched
if jq -e --arg q "$QUOTED" '[.. | objects | .command? // empty | strings | select(contains($q))] | length > 0' "$tmp" >/dev/null; then
  mv "$tmp" "$SETTINGS"
  echo "$done_msg backup at $SETTINGS.bak-graft3"
else
  rm -f "$tmp"
  echo "FAILED — settings.json left unchanged." >&2
  exit 1
fi
