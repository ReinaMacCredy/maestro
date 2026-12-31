#!/bin/sh
#   curl -fsSL https://raw.githubusercontent.com/ReinaMacCredy/maestro/main/scripts/install.sh | sh
# Installs maestro, and updates it when run again. Options and environment: install.sh --help
set -eu

case "${1:-}" in
  -h|--help)
    printf '%s\n' \
      'usage: install.sh' \
      '  Put a maestro checkout at the newest release and a maestro command on PATH.' \
      '  Run it again to update. An older maestro (0.131 and before) stays as maestro-legacy.' \
      '  MAESTRO_AGENT_GUIDE 0 skips the Codex and Claude Code guide' \
      '  MAESTRO_REPO        git URL to clone (default: the GitHub repository)' \
      '  MAESTRO_REF         branch or tag to install instead of the newest release' \
      '  MAESTRO_SOURCE_DIR  where the checkout lives (default: ~/.maestro/source)'
    exit 0
    ;;
  "") ;;
  *)
    printf 'maestro install: unknown argument %s (try --help)\n' "$1" >&2
    exit 2
    ;;
esac

REPO="${MAESTRO_REPO:-https://github.com/ReinaMacCredy/maestro.git}"
SOURCE="${MAESTRO_SOURCE_DIR:-$HOME/.maestro/source}"
BIN="$HOME/.local/bin"
BRANCH="maestro-release"

fail() {
  printf 'maestro install: %s\n' "$1" >&2
  exit 1
}

command -v git >/dev/null 2>&1 || fail "git is required."
command -v bun >/dev/null 2>&1 || fail "bun is required: curl -fsSL https://bun.sh/install | bash"
MIN_BUN="1.4.0"
BUN_VERSION="$(bun --version 2>/dev/null | tr -d '[:space:]')"
printf '%s\n%s\n' "$MIN_BUN" "$BUN_VERSION" |
  awk -F. 'NR==1{a=$1*1000000+$2*1000+$3} NR==2{b=$1*1000000+$2*1000+$3} END{exit !(b>=a)}' ||
  fail "bun $BUN_VERSION is too old; maestro needs bun >= $MIN_BUN: curl -fsSL https://bun.sh/install | bash"

# Releases of this maestro are tagged 1.2.3. The v0.x tags belong to the old
# SQLite maestro, whose updater follows only those, so its users stay where
# they are until they run this script. Version order, not string order.
newest_release() {
  git -C "$SOURCE" tag --list |
    awk -F. '/^[0-9]+\.[0-9]+\.[0-9]+$/ {
      value = $1 * 1000000 + $2 * 1000 + $3
      if (value > best) { best = value; tag = $0 }
    } END { if (tag != "") print tag }'
}

FRESH=""
if [ -d "$SOURCE/.git" ]; then
  git -C "$SOURCE" fetch --quiet --tags origin || fail "cannot fetch $REPO into $SOURCE; fix the network or the remote and retry."
elif [ -e "$SOURCE" ]; then
  fail "$SOURCE exists and is not a git checkout; set MAESTRO_SOURCE_DIR."
else
  mkdir -p "$(dirname "$SOURCE")"
  git clone --quiet --no-checkout "$REPO" "$SOURCE" || fail "cannot clone $REPO."
  FRESH=1
fi

REF="${MAESTRO_REF:-$(newest_release)}"
if [ -z "$REF" ]; then
  REF="main"
  printf 'maestro install: %s publishes no release yet; installing %s\n' "$REPO" "$REF"
fi
if git -C "$SOURCE" rev-parse --verify --quiet "refs/remotes/origin/$REF" >/dev/null; then
  TARGET="origin/$REF"
else
  TARGET="$REF"
fi
git -C "$SOURCE" rev-parse --verify --quiet "$TARGET^{commit}" >/dev/null || fail "$REPO has no branch or tag named $REF."

if [ -n "$FRESH" ]; then
  git -C "$SOURCE" checkout --quiet -B "$BRANCH" "$TARGET"
else
  OLD="$(git -C "$SOURCE" rev-parse --short=8 HEAD)"
  if ! git -C "$SOURCE" merge --ff-only --quiet "$TARGET" 2>/dev/null; then
    # A checkout the old updater left on a v0.x release is not an ancestor of
    # this line. Moving the branch loses nothing when the tree is clean and its
    # commit is one the remote publishes under a tag or a branch.
    [ -z "$(git -C "$SOURCE" status --porcelain)" ] &&
      [ -n "$(git -C "$SOURCE" tag --contains HEAD; git -C "$SOURCE" branch -r --contains HEAD)" ] ||
      fail "the checkout at $SOURCE has changes of its own and cannot move to $REF; resolve it or set MAESTRO_SOURCE_DIR."
    git -C "$SOURCE" checkout --quiet -B "$BRANCH" "$TARGET" || fail "cannot check out $REF in $SOURCE."
  fi
fi
NEW="$(git -C "$SOURCE" rev-parse --short=8 HEAD)"
[ "$NEW" = "$(git -C "$SOURCE" rev-parse --short=8 "$TARGET^{commit}")" ] || REF="$REF, with the checkout ahead of it"

mkdir -p "$BIN"
SHIM="$BIN/maestro"
if [ -L "$SHIM" ] || { [ -e "$SHIM" ] && [ ! -f "$SHIM" ]; }; then
  fail "refusing to replace linked or non-regular $SHIM"
fi
LEGACY=""
if [ -f "$SHIM" ] && [ -d "$HOME/.maestro/runtime/src/kernel" ] && grep -q '\.maestro/runtime' "$SHIM"; then
  # The shim of 0.131 and before runs the copy in ~/.maestro/runtime (src/kernel
  # is the old code; an old update from a branch checkout leaves this maestro
  # there instead). Keep the old one reachable: its stores are still in SQLite
  # until maestro migrate has run.
  [ -L "$BIN/maestro-legacy" ] || [ -e "$BIN/maestro-legacy" ] || cp "$SHIM" "$BIN/maestro-legacy"
  LEGACY=1
fi
quoted="$(printf '%s' "$SOURCE/bin/maestro.ts" | sed "s/'/'\\\\''/g")"
tmp="$(mktemp "$BIN/.maestro.XXXXXXXX")"
printf '#!/bin/sh\nexec bun '"'"'%s'"'"' "$@"\n' "$quoted" > "$tmp"
chmod 755 "$tmp"
mv "$tmp" "$SHIM"

if [ -n "$FRESH" ] || [ -n "$LEGACY" ]; then
  printf 'maestro %s (%s) installed at %s\n' "$REF" "$NEW" "$SOURCE"
elif [ "$OLD" = "$NEW" ]; then
  printf 'maestro %s (%s) is up to date\n' "$REF" "$NEW"
else
  printf 'maestro %s: %s -> %s\n' "$REF" "$OLD" "$NEW"
fi
if [ -n "$LEGACY" ]; then
  printf '%s\n' \
    'An older maestro was found. It still runs as maestro-legacy, and its stores are untouched.' \
    'This maestro keeps plain files instead: work, decision, hooks and skills are gone.' \
    'See what moving would do:  maestro migrate --all' \
    'Then move:                 maestro migrate --all --apply'
fi

case ":$PATH:" in
  *":$BIN:"*) ;;
  *) printf 'maestro install: add %s to PATH to run maestro\n' "$BIN" ;;
esac

if [ "${MAESTRO_AGENT_GUIDE:-1}" != 0 ] && [ -f "$SOURCE/src/lifecycle.ts" ]; then
  "$SHIM" guide --apply || fail "guide update incomplete; retry with maestro guide --apply."
  exit 0
fi

# 1.1.0 predates the guide command.
add_agent_guide() {
  dir=$1
  file=$dir/$2
  case "$dir" in /*) ;; *) return 0 ;; esac
  [ -d "$dir" ] || return 0
  if [ -L "$dir" ] || [ -L "$file" ]; then
    printf 'maestro install: skipped linked path %s\n' "$file"
    return 0
  fi
  if [ -e "$file" ]; then
    [ -f "$file" ] && [ -r "$file" ] && [ -w "$file" ] || return 0
    [ -n "$(find "$file" -prune -links 1 -print)" ] || return 0
    if grep -Ei 'maestro:guide|maestro (project|why|verify|record)([[:space:]]|$)' "$file" >/dev/null; then
      return 0
    elif [ "$?" -ne 1 ]; then
      return 0
    fi
  fi
  (
    umask 077
    prefix=''
    if [ -s "$file" ]; then prefix='\n\n'; fi
    {
      printf '%b' "$prefix"
      cat <<'GUIDE'
<!-- maestro:guide -->
Use `maestro why <file>` or `maestro project <domain>` for context, `maestro impact` for revision changes and `maestro verify <query>` for reported evidence. Check sources and scope. Preview missing decisions or lessons with `maestro record`. Save only authorized, shareable material. See `maestro help`.
<!-- /maestro:guide -->
GUIDE
    } >> "$file"
  ) && printf 'maestro install: added agent guide to %s\n' "$file"
}

if [ "${MAESTRO_AGENT_GUIDE:-1}" != 0 ] && [ -f "$SOURCE/src/project.ts" ]; then
  add_agent_guide "${CODEX_HOME:-$HOME/.codex}" AGENTS.md || printf 'maestro install: could not add Codex guide\n' >&2
  add_agent_guide "${CLAUDE_CONFIG_DIR:-$HOME/.claude}" CLAUDE.md || printf 'maestro install: could not add Claude guide\n' >&2
fi
