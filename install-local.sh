#!/bin/bash
set -eu
cd "$(dirname "$0")"
jar=gitbucket-interlis-plugin.jar
install() {
  local container=$1
  docker cp "build/$jar" "$container:/tmp/$jar"
  docker exec "$container" sh -ec 'cp "/tmp/$1" "$GITBUCKET_HOME/plugins/$1.new"; mv "$GITBUCKET_HOME/plugins/$1.new" "$GITBUCKET_HOME/plugins/$1"' sh "$jar"
}
install "${1:-gitbucket-dev-gitbucket-1}"
