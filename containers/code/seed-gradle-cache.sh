#!/usr/bin/env bash
# Give a workspace the image's primed Gradle cache, replacing one that came from
# a different image. Everything replaced here can be downloaded again; the
# student's gradle.properties is kept. Prints "changed" or "unchanged".

set -euo pipefail

IMAGE_CACHE="${1:-/opt/frc-gradle-cache}"
GRADLE_HOME="${2:-${HOME}/.gradle}"
STAMP=.coderunner-cache-id

if [[ -d "${GRADLE_HOME}/caches" ]] && cmp -s "${IMAGE_CACHE}/${STAMP}" "${GRADLE_HOME}/${STAMP}"; then
  echo unchanged
  exit 0
fi

mkdir -p "${GRADLE_HOME}"
# No stamp while the copy is in progress: a container killed partway through
# starts over instead of keeping half a cache.
rm -f "${GRADLE_HOME}/${STAMP}"
while IFS= read -r entry; do
  rm -rf "${GRADLE_HOME:?}/${entry}"
  cp -a "${IMAGE_CACHE}/${entry}" "${GRADLE_HOME}/${entry}"
done < <(find "${IMAGE_CACHE}" -mindepth 1 -maxdepth 1 ! -name "${STAMP}" -printf '%f\n')
cp -a "${IMAGE_CACHE}/${STAMP}" "${GRADLE_HOME}/${STAMP}"

echo changed
