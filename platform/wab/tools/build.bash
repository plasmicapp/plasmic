#!/usr/bin/env bash

set -e

NO_ESLINT=1 NO_TYPECHECK=1 NODE_OPTIONS="--max-old-space-size=12288 --max_old_space_size=12288" \
  pnpm exec react-scripts build
