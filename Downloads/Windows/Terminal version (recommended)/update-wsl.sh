#!/usr/bin/env bash
# update-wsl.sh — bring any older DataBrain terminal copy up to the current version, in place.
# Keeps the index (nothing is re-indexed) and your own edits (canon.sh roots and prunes, room
# labels in label-by-path.sh, any other changed file). Repoints the startup hook. Run it from
# inside your data-brain folder, after `git fetch origin`, straight from origin/main so it also
# works on copies that predate this file (see README.md in this folder).
# If anything fails before the end, your copy is put back exactly as it was.
set -euo pipefail

say() { printf '%s\n' "$*"; }
die() { printf 'UPDATE STOPPED: %s\n' "$*" >&2; exit 1; }

REPO="$(git rev-parse --show-toplevel 2>/dev/null)" || die "run this from inside your data-brain folder."
cd "$REPO"
NEW_REL="Downloads/Mac/Terminal version (recommended)"
TARGET="${NB_UPDATE_TARGET:-origin/main}"
git cat-file -e "$TARGET:$NEW_REL/bin/refresh.sh" 2>/dev/null \
  || die "$TARGET has no DataBrain engine. Run: git fetch origin   then run this again."

# Where the engine lives in this copy now: the folder whose bin/refresh.sh git tracks.
old_refresh="$(git ls-files -- 'bin/refresh.sh' '*/bin/refresh.sh' | grep -v '/setup/' | head -1)"
[ -n "$old_refresh" ] || die "no bin/refresh.sh tracked here; is this a DataBrain copy?"
OLD_REL="${old_refresh%bin/refresh.sh}"; OLD_REL="${OLD_REL%/}"
OLD="$REPO${OLD_REL:+/$OLD_REL}"
NEW="$REPO/$NEW_REL"

count_rows() { if [ -f "$1/moc/index.tsv" ]; then awk '!/^#/' "$1/moc/index.tsv" | wc -l | tr -d ' '; else echo 0; fi; }
win_home=""
rows_before="$(count_rows "$OLD")"
start="$(git rev-parse HEAD)"
# Your edits = everything that differs from the last published version you had, committed or not.
base="$(git merge-base HEAD "$TARGET" 2>/dev/null)" || die "this copy shares no history with $TARGET; is it a DataBrain clone?"

# Files the new version adds where you already have an untracked file: stop before touching anything.
blocking="$(comm -12 <(git ls-files --others | sort) <(git ls-tree -r --name-only "$TARGET" | sort))"
[ -z "$blocking" ] || die "these files of yours sit where the new version puts its own files. Nothing was changed.
Move or rename them, then run this again:
$blocking"

# 1. Set your edits aside.
work="$(mktemp -d)"
changed=() moved=()
while IFS= read -r -d '' f; do changed+=("$f"); done < <(git diff -z --name-only "$base")
for f in ${changed[@]+"${changed[@]}"}; do
  mkdir -p "$work/yours/$(dirname "$f")" "$work/base/$(dirname "$f")"
  if [ -f "$f" ]; then cp -p "$f" "$work/yours/$f"; else : > "$work/yours/$f.deleted"; fi
  git show "$base:$f" > "$work/base/$f" 2>/dev/null || : > "$work/base/$f.added"
done
restore() {
  for item in ${moved[@]+"${moved[@]}"}; do mkdir -p "$OLD"; mv "$NEW/$item" "$OLD/$item"; done
  git reset -q --hard "$start"
  for f in ${changed[@]+"${changed[@]}"}; do
    if [ -f "$work/yours/$f.deleted" ]; then rm -f "$f"; else mkdir -p "$(dirname "$f")"; cp -p "$work/yours/$f" "$f"; fi
  done
}
trap 'rc=$?; [ "$rc" = 0 ] || [ -n "${finished:-}" ] || restore; rm -rf "$work"' EXIT

# 2. Take the new version (your edits go back on in step 3).
git reset -q --hard "$TARGET" || die "git could not switch to $TARGET."

# 3. Put your edits back into the new files: a 3-way merge of what you changed onto the new version.
conflicts=()
for f in ${changed[@]+"${changed[@]}"}; do
  [ -f "$work/yours/$f.deleted" ] && continue
  rel="$f"
  # A file still at the same path stays there; an engine file that moved goes to the new engine folder.
  if [ ! -f "$f" ] && [ "$OLD" != "$NEW" ] && { [ -z "$OLD_REL" ] || [[ "$f" == "$OLD_REL/"* ]]; }; then
    rel="$NEW_REL/${f#"$OLD_REL"/}"
  fi
  if [ -f "$work/base/$f.added" ]; then
    if [ -e "$rel" ]; then cp -p "$work/yours/$f" "$rel.yours"; conflicts+=("$rel  (your file: $rel.yours)")
    else mkdir -p "$(dirname "$rel")"; cp -p "$work/yours/$f" "$rel"; fi
    continue
  fi
  if [ ! -f "$rel" ]; then
    mkdir -p "$(dirname "$rel")"; cp -p "$work/yours/$f" "$rel.yours"; conflicts+=("$rel.yours (file no longer exists)")
    continue
  fi
  cp "$rel" "$work/new"
  if ! git merge-file -q "$work/new" "$work/base/$f" "$work/yours/$f"; then
    # Your edit and the new version changed the same lines. Your lines win there (so canon.sh keeps
    # indexing YOUR folders); every other new change is kept. The new version's text is in .new.
    cp "$rel" "$work/new"; cp "$rel" "$rel.new"
    git merge-file -q --theirs "$work/new" "$work/base/$f" "$work/yours/$f" || true
    conflicts+=("$rel  (your lines kept where they clashed with the new version; compare with $rel.new, then delete it)")
  fi
  cp "$work/new" "$rel"
done

# 4. Move the index and your brain's own files into the new engine folder (no re-index).
if [ "$OLD" != "$NEW" ]; then
  for item in moc catalog INBOX.md DELETE-CANDIDATES.md; do
    [ -e "$OLD/$item" ] || continue
    if [ -e "$NEW/$item" ]; then conflicts+=("$NEW/$item already exists, $OLD/$item left in place"); continue; fi
    mv "$OLD/$item" "$NEW/$item"; moved+=("$item")
  done
  [ -z "$OLD_REL" ] || rmdir -p "$OLD" 2>/dev/null || true
fi
rows_after="$(count_rows "$NEW")"
[ "$rows_after" = "$rows_before" ] || conflicts+=("index rows changed: $rows_before before, $rows_after after")

finished=1   # the update itself is done; from here on, problems are reported, not rolled back
# 5. Repoint the startup hook: Linux-side settings, and Windows-side settings (hook via wsl.exe).
hook_out=()
repair_hook() {  # $1 label, $2 settings file, $3 extra flag
  local out
  if out="$(bash "$NEW/bin/register-digest-hook.sh" --repair-only ${3:-} "$2" 2>&1)"; then hook_out+=("$1$out")
  else hook_out+=("$1$out"); conflicts+=("startup hook not repaired in $2: $out"); fi
}
repair_hook "" "$HOME/.claude/settings.json"
win_settings="${NB_TEST_WIN_SETTINGS:-}"
if [ -z "$win_settings" ] && command -v cmd.exe >/dev/null 2>&1 && command -v wslpath >/dev/null 2>&1; then
  # cmd.exe complains about a Linux working folder, so run it from C:.
  win_home="$(cd /mnt/c 2>/dev/null && cmd.exe /c 'echo %USERPROFILE%' 2>/dev/null | tr -d '\r')" || win_home=""
  [ -n "$win_home" ] && win_settings="$(wslpath -u "$win_home")/.claude/settings.json"
fi
[ -z "$win_settings" ] || repair_hook "Windows: " "$win_settings" --windows

# Windows' Claude reads this folder over \\wsl.localhost, where the engine path's spaces break an
# @-import. Keep a copy of DOCTRINE.md at the top of the clone (where older versions had it).
rm -f "$REPO/DOCTRINE.md"; cp "$NEW/DOCTRINE.md" "$REPO/DOCTRINE.md"

# 6. Report, for you or your AI.
say "DataBrain updated to $(git rev-parse --short HEAD)."
say "Engine folder: $NEW"
[ "${#changed[@]}" -eq 0 ] || say "Your edits carried over: ${changed[*]}"
[ "${#moved[@]}" -eq 0 ] || say "Moved into the engine folder: ${moved[*]}"
say "Index: $rows_after notes, nothing re-indexed."
for h in "${hook_out[@]}"; do say "Startup hook: $h"; done

# Old paths in AI instruction files: printed, not edited. Your AI updates these lines.
old_hits=()
for doc in "$HOME/.claude/CLAUDE.md" "$HOME/.codex/AGENTS.md" ${win_home:+"$(wslpath -u "$win_home")/.claude/CLAUDE.md" "$(wslpath -u "$win_home")/.codex/AGENTS.md"}; do
  [ -f "$doc" ] || continue
  while IFS= read -r hit; do old_hits+=("$doc:$hit"); done < <(grep -nE 'windows/shims|windows/data-brain-wsl\.sh|windows/install-wsl\.sh' "$doc" 2>/dev/null || true)
  [ "$OLD" = "$NEW" ] || while IFS= read -r hit; do old_hits+=("$doc:$hit"); done < <(grep -nF "$OLD/bin/" "$doc" 2>/dev/null || true)
done
if [ "${#old_hits[@]}" -gt 0 ]; then
  say ""
  say "AI instructions that still use old paths (update these lines):"
  printf '  %s\n' "${old_hits[@]}" | sort -u
  say "  Engine scripts are now in: $NEW/bin/ (they work called directly, no shims needed)"
  say "  Windows launcher is now:   $REPO/Downloads/Windows/Terminal version (recommended)/data-brain-wsl.sh"
fi
if [ "${#conflicts[@]}" -gt 0 ]; then
  say ""
  say "NEEDS A LOOK:"
  for c in "${conflicts[@]}"; do say "  $c"; done
  exit 2
fi
say "Doctrine copy (path without spaces, for @-imports): $REPO/DOCTRINE.md"
say "Done. Start a new Claude session to see the startup digest."
