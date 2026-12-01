#!/usr/bin/env bash
set -euo pipefail

output=${1:?Directorio de salida}
artifact=${PREMIUM_ARTIFACT_ID:?ID del artifact}
sha=${PREMIUM_EXPECTED_SHA256:?SHA-256 del GeoJSON}
[[ $artifact =~ ^[0-9]+$ && $sha =~ ^[a-f0-9]{64}$ ]]
mkdir -p "$output"
zip=$(mktemp)
trap 'rm -f "$zip"' EXIT
gh api "repos/$GITHUB_REPOSITORY/actions/artifacts/$artifact/zip" > "$zip"
release="$output/public/premium/r1"
mkdir -p "$release"
# Extract only the reviewed input files. Evidence from previous runs is never reused.
for file in buildings.geojson inventory.json source.json; do
  unzip -p "$zip" "public/premium/r1/$file" > "$release/$file"
done
printf '%s  %s\n' "$sha" "$release/buildings.geojson" | sha256sum --strict --check
node --experimental-strip-types scripts/check-premium-release.mjs "$release"
if unzip -p "$zip" costanera.json > "$output/costanera.json"; then :; else rm -f "$output/costanera.json"; fi
printf '{"reusedArtifactId":"%s","geojsonSha256":"%s"}\n' "$artifact" "$sha" > "$output/ingestion.json"
