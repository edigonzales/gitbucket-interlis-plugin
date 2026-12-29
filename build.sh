#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p build/tools build/gb build/classes viewer/src/generated
fetch() {
  test -f "$1" || curl -fLsS --retry 2 "$2" -o "$1"
  echo "$3  $1" | shasum -a 256 -c -
}
for name in scala-compiler scala-reflect; do
  sha=2f15891fcae7aad30a3892194fb2abb6224cf7ce5d2bd90fba7f1c48682fca21
  if [[ $name == scala-reflect ]]; then sha=6935ff1982b2ac93d695f15aa66921be2f602921277afe002f018fd8c7d6e29b; fi
  fetch build/tools/$name.jar "https://repo.maven.apache.org/maven2/org/scala-lang/$name/2.13.18/$name-2.13.18.jar" "$sha"
done
fetch build/gitbucket.war https://github.com/gitbucket/gitbucket/releases/download/4.48.0/gitbucket.war bbd08775a5a19d51a4358f481fb16eceecb992b2b0c83bfac414e54717310359
test -f build/gb/WEB-INF/lib/gitbucket_2.13-4.48.0.jar || (cd build/gb && jar xf ../gitbucket.war WEB-INF/lib)
sdk="${INTERLIS_LIB:-build/pinned}"
if [[ -z ${INTERLIS_LIB:-} ]]; then
  mkdir -p "$sdk"
  while read -r sha file; do
    case "$file" in
      interlis-compiler-*|interlis-model-*) number=90 ;;
      interlis-workspace-*|interlis-repository-*) number=35 ;;
      interlis-projection-*) number=6 ;;
      antlr4-*) fetch "$sdk/$file" "https://repo.maven.apache.org/maven2/org/antlr/antlr4-runtime/4.13.2/$file" "$sha"; continue ;;
      *) exit 1 ;;
    esac
    module=${file%-0.2.0-SNAPSHOT.jar}
    fetch "$sdk/$file" "https://jars.sogeo.services/snapshots/guru/interlis/$module/0.2.0-SNAPSHOT/$module-0.2.0-20261225.201631-$number.jar" "$sha"
  done < sdk.sha256
fi
sdk=$(cd "$sdk" && pwd)
(cd "$sdk" && shasum -a 256 interlis-{compiler,model,workspace,repository,projection}-0.2.0-SNAPSHOT.jar antlr4-runtime-4.13.2.jar) > build/sdk.sha256
gb=build/gb/WEB-INF/lib
rm -rf build/classes
mkdir -p build/classes/ili/assets
for lib in "$sdk"/interlis-{compiler,model,workspace,repository,projection}-0.2.0-SNAPSHOT.jar "$sdk"/antlr4-runtime-4.13.2.jar; do
  (cd build/classes && jar xf "$lib")
done
rm -f build/classes/module-info.class build/classes/META-INF/MANIFEST.MF
for file in diagram-document.ts diagram-{document,options}-1.0.schema.json; do
  cp "build/classes/guru/interlis/projection/$file" viewer/src/generated/
done
if [[ ${1:-} != backend ]]; then
  (cd viewer && { test -d node_modules || npm ci --no-audit; } && npm run build && npm run check)
fi
cp -R viewer/build/. build/classes/ili/assets/
cp -R plugin/src/main/resources/. build/classes/
cp LICENSE LICENSE-compiler build/sdk.sha256 build/classes/ili/
cp="$gb/*:build/classes"
javac --release 25 -cp "$cp" -d build/classes plugin/src/main/java/ili/*.java
java -cp "build/tools/*:$cp" scala.tools.nsc.Main -usejavacp -d build/classes plugin/src/main/scala/*.scala
jar cf build/gitbucket-interlis-plugin.jar -C build/classes .
