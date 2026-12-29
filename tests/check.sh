#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cp="build/gitbucket-interlis-plugin.jar:build/gb/WEB-INF/lib/*"
javac -cp "$cp" -d "$tmp" tests/Integration.java
java -ea -cp "$tmp:$cp" ili.Integration "$tmp/repository"
