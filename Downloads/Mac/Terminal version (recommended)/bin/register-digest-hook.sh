#!/usr/bin/env bash
# register-digest-hook.sh — register brain-digest.sh as a SessionStart hook in the GLOBAL
# ~/.claude/settings.json. Idempotent (won't double-add). Backs up first.
# If a digest hook already exists but runs a brain-digest.sh that is gone (the engine folder
# moved in an update) or runs this engine's path unquoted (its folder name has spaces, so the
# shell splits it), the hook is repointed here instead of a second one being added. A hook for
# another DataBrain install that still exists is left alone.
# Run this by hand (editing global settings via Claude's own tools trips the self-mod
# classifier; a script you run does not).
# Usage:  bash path/to/bin/register-digest-hook.sh [--repair-only] [--windows] [path/to/settings.json]
#   --repair-only  fix an existing hook, never add one (the Windows update uses it).
#   --windows      the file is Windows' own Claude settings: its hook starts WSL (see below).
# Inside WSL with no file given, it also does Windows' own Claude settings when they exist,
# because Claude Code for Windows is what most people run there.
set -euo pipefail
REPAIR_ONLY=0 WINDOWS=0
while :; do
  case "${1:-}" in --repair-only) REPAIR_ONLY=1; shift ;; --windows) WINDOWS=1; shift ;; *) break ;; esac
done
if [ -z "${1:-}" ] && [ "$WINDOWS" = 0 ] && grep -qi microsoft /proc/version 2>/dev/null \
   && command -v cmd.exe >/dev/null 2>&1 && command -v wslpath >/dev/null 2>&1; then
  win_home="$(cd /mnt/c 2>/dev/null && cmd.exe /c 'echo %USERPROFILE%' 2>/dev/null | tr -d '\r')" || win_home=""
  win_settings="${win_home:+$(wslpath -u "$win_home")/.claude/settings.json}"
  if [ -n "$win_settings" ] && [ -f "$win_settings" ]; then
    flags=(); [ "$REPAIR_ONLY" = 1 ] && flags+=(--repair-only)
    printf 'Windows Claude: '; bash "${BASH_SOURCE[0]}" ${flags[@]+"${flags[@]}"} --windows "$win_settings" || true
  fi
  # Claude Code inside Ubuntu, if installed there too.
  [ -f "$HOME/.claude/settings.json" ] || { [ -n "${win_settings:-}" ] && [ -f "$win_settings" ] && exit 0; }
fi
SETTINGS="${1:-$HOME/.claude/settings.json}"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DIGEST="$ROOT/bin/brain-digest.sh"
QUOTED="\"$DIGEST\""
HOOKCMD="bash $QUOTED"
# Windows WSL 2 can take ~6s to boot on a cold start, so the hook needs longer there.
TIMEOUT=5
{ [ "$WINDOWS" = 1 ] || grep -qi microsoft /proc/version 2>/dev/null; } && TIMEOUT=30

if [ ! -f "$SETTINGS" ]; then
  [ "$REPAIR_ONLY" = 1 ] && { echo "no settings.json at $SETTINGS, nothing to repair."; exit 0; }
  echo "no settings.json at $SETTINGS" >&2; exit 1
fi
command -v jq >/dev/null || { echo "jq not found" >&2; exit 1; }
jq empty "$SETTINGS" 2>/dev/null || { echo "$SETTINGS is not valid JSON, left unchanged." >&2; exit 1; }

# The script a digest hook command runs: the text after "bash " up to brain-digest.sh, unquoted.
digest_path() {
  local r="${1#*bash }"
  r="${r%%brain-digest.sh*}brain-digest.sh"
  printf '%s' "${r#[\"\']}"
}

# A hook Windows runs through wsl.exe passes two command lines (Windows, then Linux), and wsl.exe
# can drop quotes on the way. So it gets a path with no spaces or quotes at all: each folder
# name with a space or bracket is cut there and ends in *, which Linux expands back to this
# exact path. Used only if the pattern matches this one path; otherwise the quoted form.
wsl_path() {
  local parts part out="" m
  IFS=/ read -ra parts <<< "${DIGEST#/}"
  for part in "${parts[@]}"; do
    case "$part" in *[[:space:]\(\)\"\'\$\`\&\;\|\<\>]*) part="${part%%[[:space:]()\"\'\$\`&;|<>]*}*" ;; esac
    out="$out/$part"
  done
  m=( $out )
  if [ "${#m[@]}" = 1 ] && [ "${m[0]}" = "$DIGEST" ]; then printf '%s' "$out"; else printf '%s' "$QUOTED"; fi
}

# Claude Code for Windows runs hooks through Git Bash, which rewrites /home/... into
# C:/Program Files/Git/home/... unless MSYS_NO_PATHCONV=1 is set.
if [ "$WINDOWS" = 1 ]; then
  HOOKCMD="MSYS_NO_PATHCONV=1 wsl.exe -d ${WSL_DISTRO_NAME:-Ubuntu} -- bash $(wsl_path)"
fi

found=0 fixes='{}'
while IFS= read -r cmd; do
  found=1
  pre="${cmd%%bash *}"
  case "$pre" in
    *wsl*) want="bash $(wsl_path)"; [[ "$pre" == *MSYS_NO_PATHCONV* ]] || pre="MSYS_NO_PATHCONV=1 $pre" ;;
    *) want="$HOOKCMD" ;;
  esac
  [[ "$cmd" == "$pre$want"* ]] && continue
  path="$(digest_path "$cmd")"
  if [ "$path" = "$DIGEST" ] || [ ! -f "$path" ]; then
    post="${cmd#*brain-digest.sh}"
    fixes="$(jq -n --argjson m "$fixes" --arg k "$cmd" --arg v "$pre$want${post#[\"\']}" '$m + {($k): $v}')"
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
  # wsl.exe hooks always get at least 30s: their WSL may be cold.
  jq --argjson m "$fixes" --argjson t "$TIMEOUT" \
    'walk(if type == "object" and (.command | type) == "string" and $m[.command] != null
          then .timeout = ([.timeout // 0, $t, (if (.command | test("wsl")) then 30 else 0 end)] | max)
               | .command = $m[.command] else . end)' \
    "$SETTINGS" > "$tmp"
  done_msg="repointed the digest hook to $DIGEST."
else
  jq --arg cmd "$HOOKCMD" --argjson timeout "$TIMEOUT" \
    '.hooks.SessionStart += [{"matcher":"startup|clear|compact","hooks":[{"type":"command","command":$cmd,"timeout":$timeout}]}]' \
    "$SETTINGS" > "$tmp"
  done_msg="registered."
fi

# sanity: valid JSON + every new hook command is present, else keep the original untouched
if jq -e --argjson m "$fixes" --arg add "$HOOKCMD" \
     '[.. | objects | .command? // empty | strings] as $c
      | (if $m == {} then [$add] else [$m[]] end) | all(. as $w | $c | index($w))' "$tmp" >/dev/null; then
  cat "$tmp" > "$SETTINGS"; rm -f "$tmp"
  echo "$done_msg backup at $SETTINGS.bak-graft3"
else
  rm -f "$tmp"
  echo "FAILED — settings.json left unchanged." >&2
  exit 1
fi
