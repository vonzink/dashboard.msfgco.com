#!/usr/bin/env bash
# The checks a pull request needs, run on this machine. Mirrors home's rule 9 (no GitHub Actions).
#
#   scripts/ci-local.sh                 # check HEAD against origin/main
#   scripts/ci-local.sh --base main     # check HEAD against another ref
#   scripts/ci-local.sh --all           # run everything, whatever changed
#   scripts/ci-local.sh --post          # also record the verdict on the commit in GitHub (status "ci-local")
#
# What the repo can run: backend `npm ci`, `npm run lint`, `npm test` (vitest, unit tests only), and
# `node build.js` (the front-end fingerprint build; it writes the git-ignored dist/ folder).
# Not run here: tests/integration/** (needs a disposable MySQL), tests/frontend/*.browser.cjs (needs the
# website's Playwright). Run those by hand when you change the website editor; see CLAUDE.md.
#
# A diff that touches only docs/, a .md file at the repo root, LICENSE or .gitignore passes without a run.
# It checks a COMMIT: it refuses to run with uncommitted changes to tracked files.
# One heavy run at a time on this machine (home rule 6).
set -uo pipefail

cd "$(git rev-parse --show-toplevel)"

BASE="origin/main"; ALL=false; POST=false
while [ $# -gt 0 ]; do
  case "$1" in
    --base) BASE="${2:?--base needs a ref}"; shift 2 ;;
    --all)  ALL=true; shift ;;
    --post) POST=true; shift ;;
    -h|--help) sed -n '2,15p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "unknown argument: $1" >&2; exit 2 ;;
  esac
done

SHA="$(git rev-parse HEAD)"; SHORT="$(git rev-parse --short HEAD)"
if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  echo "tracked files have uncommitted changes. This checks a commit; commit first." >&2
  git status --short --untracked-files=no | head -10 >&2
  exit 2
fi

run=false
if $ALL; then
  run=true; FILES="(all requested)"
else
  git rev-parse --verify --quiet "$BASE" >/dev/null || { echo "no such ref: $BASE (fetch it first)" >&2; exit 2; }
  FILES="$(git diff --name-only "$(git merge-base "$BASE" HEAD)" HEAD)"
  while IFS= read -r f; do
    [ -n "$f" ] || continue
    case "$f" in
      docs/*|LICENSE|.gitignore) ;;   # documentation: passes without a run
      */*) run=true ;;                # anything else in a folder, including a .md inside backend/
      *.md) ;;                        # a .md at the repo root
      *) run=true ;;
    esac
  done <<< "$FILES"
fi

OUT=".ci-local/$SHORT"; mkdir -p "$OUT"
echo "checking $SHORT against $BASE; changed files: $(printf '%s\n' "$FILES" | grep -c .); run=$run; logs: $OUT/"

declare -a SUMMARY=(); FAILED=false
run_suite() {   # name, log, command...
  local name="$1" log="$2"; shift 2; local t; t=$(date +%s)
  echo "  $name..."
  if "$@" > "$log" 2>&1; then SUMMARY+=("pass $name ($(( $(date +%s) - t ))s)"); return 0; fi
  SUMMARY+=("FAIL $name ($(( $(date +%s) - t ))s), see $log"); FAILED=true; return 1
}

if $run; then
  # Pre-check: another heavy run on this machine makes results unreliable (home rule 6).
  if pgrep -fl '[v]itest' >/dev/null 2>&1 || pgrep -fl '[c]i-local' | grep -v "$$" >/dev/null 2>&1; then
    echo "another heavy run is active (vitest or ci-local). Wait for it." >&2; exit 2
  fi
  run_suite "backend install" "$OUT/install.log" bash -c 'cd backend && npm ci' || true
  if $FAILED; then SUMMARY+=("not run: lint, tests, front-end build (install failed)")
  else
    run_suite "backend lint" "$OUT/lint.log" bash -c 'cd backend && npm run lint' || true
    run_suite "backend tests" "$OUT/test.log" bash -c 'cd backend && npm test' || true
    COUNTS="$(sed 's/\x1b\[[0-9;]*m//g' "$OUT/test.log" | grep -E '^ *(Test Files|Tests) ' | tail -2 | sed 's/^ *//; s/  */ /g' | paste -sd ';' -)"
    [ -n "$COUNTS" ] && SUMMARY+=("  $COUNTS")
    run_suite "front-end build (node build.js)" "$OUT/build.log" node build.js || true
  fi
else
  SUMMARY+=("nothing to run: only documentation changed")
fi

echo; echo "ci-local: $SHORT against $BASE"; printf '  %s\n' "${SUMMARY[@]}"
if $FAILED; then STATE=failure; VERDICT=FAILED; else STATE=success; VERDICT=PASSED; fi
echo "  verdict: $VERDICT"
printf 'ci-local %s %s against %s at %s\n' "$VERDICT" "$SHA" "$BASE" "$(date -u +%FT%TZ)" > "$OUT/verdict.txt"

if $POST; then
  REPO="$(gh repo view --json nameWithOwner -q .nameWithOwner 2>/dev/null || true)"
  if [ -z "$REPO" ]; then echo "  --post: could not name the repository; nothing recorded" >&2
  else
    DESC="$(printf '%s' "${SUMMARY[*]}" | tr -s ' ' | cut -c1-135)"
    if gh api "repos/$REPO/statuses/$SHA" -f state="$STATE" -f context="ci-local" -f description="$DESC" >/dev/null 2>&1; then
      echo "  recorded on $SHORT in $REPO as ci-local: $STATE"
    else echo "  --post: GitHub refused the status; nothing recorded" >&2; fi
  fi
fi
$FAILED && exit 1
exit 0
