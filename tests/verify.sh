#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
./build.sh
tests/check.sh
(cd viewer && node standalone.cjs)
if [[ ${1:-} == gitbucket ]]; then
  for port in 8081 8080; do
    (cd viewer && GITBUCKET_URL=http://localhost:$port node test.cjs)
  done
fi
