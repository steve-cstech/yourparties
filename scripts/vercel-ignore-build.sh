#!/bin/sh
# Vercel's "Ignored Build Step" (vercel.json `ignoreCommand`).
# Exit 0 = skip this build, exit 1 = build.
#
# Skips a PREVIEW build when every file changed is one the web build never
# reads: the Expo app (mobile/, already left out by .vercelignore), docs/ and
# Markdown outside src/ and public/. Production (the deploy hook from deploy.yml) always builds, and so
# does anything this script can't work out — skipping is the exception.

[ "$VERCEL_ENV" = "preview" ] || exit 1

base=""
# The last commit this branch built, if the clone has it.
if [ -n "$VERCEL_GIT_PREVIOUS_SHA" ] && git cat-file -e "${VERCEL_GIT_PREVIOUS_SHA}^{commit}" 2>/dev/null; then
  base="$VERCEL_GIT_PREVIOUS_SHA"
# Otherwise (a branch's first build) the point where it left main.
elif git fetch --quiet --depth=100 origin main 2>/dev/null; then
  base=$(git merge-base HEAD FETCH_HEAD 2>/dev/null)
fi
if [ -z "$base" ]; then
  echo "ignore-build: no base commit to compare with; building"
  exit 1
fi

# --no-renames: a moved file lists its old path too, so moving a web file
# into docs/ or mobile/ still counts as a web change.
changed=$(git diff --name-only --no-renames "$base" HEAD) || exit 1
if [ -z "$changed" ]; then
  echo "ignore-build: no changed files since $base; building"
  exit 1
fi

# Markdown counts only outside src/ and public/, which the build may read.
web=$(printf '%s\n' "$changed" | awk '!/^(mobile|docs)\// && !(/\.md$/ && !/^(src|public)\//)')
if [ -n "$web" ]; then
  echo "ignore-build: web files changed since $base; building"
  exit 1
fi

echo "ignore-build: only app/docs files changed since $base; skipping preview build"
exit 0
