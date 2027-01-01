#!/usr/bin/env bash
set -u
fail=0
CANH="$PWD/do-trang-mon/canh.txt"
list() { grep "^$1/" "$CANH" | sed "s#^$1/##"; }
for d in apps/web apps/miniapp packages/app-core packages/design-tokens; do
  echo "== $d"; (cd "$d" && pnpm exec vitest run $(list "$d")) || fail=1
done
echo "== apps/api"; (cd apps/api && pnpm exec jest --runTestsByPath $(list apps/api)) || fail=1
echo "== scripts"; node --test $(grep '^scripts/' do-trang-mon/canh.txt) || fail=1
echo "CANH_KET_QUA=$fail"
exit $fail
