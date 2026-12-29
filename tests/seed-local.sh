#!/bin/bash
# Synthetic data only, restricted to the local Docker preview. Never overwrite existing branches.
set -eu
cd "$(dirname "$0")"
origin="http://127.0.0.1:${PORT:-8080}"
auth=mira:demo-user-password
repo=mira/interlis-viewer-demo
if curl -fs -u "$auth" "$origin/api/v3/repos/$repo" >/dev/null; then exit 0; fi
curl -fsS -u "$auth" -H 'Content-Type: application/json' -d '{"name":"interlis-viewer-demo","private":false,"description":"Synthetic INTERLIS viewer fixtures","auto_init":false}' "$origin/api/v3/user/repos" >/dev/null
dir=$(mktemp -d)
cp models/*.ili "$dir"
cd "$dir"
git init -q -b main
git add *.ili
git -c user.name=Demo -c user.email=demo@example.invalid commit -qm "Synthetic tree inventory"
git -c credential.helper= -c http.extraHeader="Authorization: Basic $(printf %s "$auth" | base64)" push "$origin/git/$repo.git" main
