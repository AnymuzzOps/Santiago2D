#!/usr/bin/env bash
set -euo pipefail

output=${1:?Directorio de salida}
run=${PREMIUM_RUN_ID:-}
artifact=${PREMIUM_ARTIFACT_ID:-}
sha=${PREMIUM_EXPECTED_SHA256:-}
[[ -n $run || -n $artifact ]] || { echo 'Indica una ejecución o un artifact.' >&2; exit 1; }
[[ -z $run || $run =~ ^[1-9][0-9]*$ ]]
[[ -z $artifact || $artifact =~ ^[1-9][0-9]*$ ]]
[[ -z $sha || $sha =~ ^[a-f0-9]{64}$ ]]

api="repos/${GITHUB_REPOSITORY:?Repositorio de origen}/actions"
if [[ -z $artifact ]]; then
  artifact=$(gh api --paginate "$api/runs/$run/artifacts?per_page=100" | jq -ser --arg run "$run" '
    [.[].artifacts[] | select(.expired == false and
      (.name | test("^providencia-(premium|data)-" + $run + "-[0-9]+$")))] |
    ([.[] | select(.name | startswith("providencia-data-"))] | if length > 0 then . else null end) // .
    | if length == 1 then .[0].id else error("Se requiere un único artifact vigente; indica reuse_artifact_id si hay varios.") end')
fi

metadata=$(gh api "$api/artifacts/$artifact")
digest=$(jq -er --arg run "$run" --arg artifact "$artifact" '
  select((.id | tostring) == $artifact and .expired == false and
    .workflow_run.repository_id != null and .workflow_run.repository_id == .workflow_run.head_repository_id and
    (.workflow_run.id | type == "number") and ($run == "" or (.workflow_run.id | tostring) == $run))
  | .digest | select(type == "string" and test("^sha256:[a-f0-9]{64}$"))' <<< "$metadata") ||
  { echo 'Artifact vencido, de otro origen o sin un SHA-256 de GitHub verificable.' >&2; exit 1; }

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
gh api "$api/artifacts/$artifact/zip" > "$tmp/data.zip"
printf '%s  %s\n' "${digest#sha256:}" "$tmp/data.zip" | sha256sum --strict --check

path=public/premium/r1
mkdir -p "$tmp/$path"
for file in buildings.geojson inventory.json source.json; do
  unzip -p "$tmp/data.zip" "$path/$file" > "$tmp/$path/$file"
done
actual=$(sha256sum "$tmp/$path/buildings.geojson" | cut -d ' ' -f1)
if [[ -n $sha && $sha != "$actual" ]]; then
  echo 'El SHA-256 del GeoJSON no coincide con el esperado.' >&2
  exit 1
fi
node --experimental-strip-types scripts/check-premium-release.mjs "$tmp/$path"

mkdir -p "$output/public/premium"
# Replace the data directory so an earlier validation cannot survive a new recovery.
rm -f "$output/$path/validation.json"
mkdir -p "$output/$path"
cp "$tmp/$path/"* "$output/$path/"
rm -f "$output/costanera.json"
if unzip -Z1 "$tmp/data.zip" | grep -Fx 'costanera.json' >/dev/null; then
  unzip -p "$tmp/data.zip" costanera.json > "$output/costanera.json"
fi
jq '{reusedArtifactId: .id, sourceRunId: .workflow_run.id, sourceCommit: .workflow_run.head_sha,
  archiveDigest: .digest, geojsonSha256: $sha}' --arg sha "$actual" <<< "$metadata" > "$output/ingestion.json"
