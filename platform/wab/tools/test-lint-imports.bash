#!/usr/bin/env bash
set -eu

root=$(git rev-parse --show-toplevel)
fixture=$(mktemp -d)
trap 'rm -rf "$fixture"' EXIT
cd "$fixture"
cp "$root/oxlint.config.mts" .
ln -s "$root/node_modules" node_modules
client=platform/wab/src/wab/client
mkdir -p "$client"

# An unused disable means the boundary stopped reporting the nested value import.
cat > "$client/example.ts" <<'TS'
// oxlint-disable-next-line no-restricted-imports
export { value } from "@/wab/server/nested/module"
export type { Value } from "@/wab/server/nested/module"
TS
cat > "$client/example.test.ts" <<'TS'
export { value } from "@/wab/server/nested/module"
TS

node_modules/.bin/oxlint --report-unused-disable-directives-severity error "$client"
