#!/usr/bin/env bash
set -euo pipefail

output=${1:?Indica un directorio para la salida}
mkdir -p "$output"
output=$(cd "$output" && pwd)
tmp=$(mktemp -d)
stage=download
trap 'status=$?; printf "{\"stage\":\"%s\",\"exitCode\":%s}\n" "$stage" "$status" > "$output/ingestion.json"; if (( status != 0 )); then printf "Falló la ingesta OSM en %s (código %s).\n" "$stage" "$status" >&2; fi; rm -rf "$tmp" "${pending:-$tmp}"; exit "$status"' EXIT

source scripts/geofabrik-chile.sh
cache=${OSM_EXTRACT_CACHE:-"$tmp/chile"}
pbf="$cache/chile-latest.osm.pbf"

if [[ -d $cache ]]; then
  stage=cache-verification
  snapshot=$(verify_geofabrik "$cache")
  [[ $snapshot =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}T ]]
else
  mkdir -p "$(dirname "$cache")"
  pending=$(mktemp -d "${cache}.pending.XXXXXXXX")
  download_geofabrik "$geofabrik_url.md5" "$pending/chile-latest.osm.pbf.md5" 45 1024
  download_geofabrik "$geofabrik_url" "$pending/chile-latest.osm.pbf" 420 650000000
  stage=checksum
  snapshot=$(verify_geofabrik "$pending")
  [[ $snapshot =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}T ]]
  # A concurrent writer may already have published a complete snapshot.
  if ! mv -T "$pending" "$cache"; then
    snapshot=$(verify_geofabrik "$cache")
    [[ $snapshot =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}T ]]
  fi
fi
expected=$(awk 'NR == 1 { print $1 }' "$pbf.md5")

stage=extract
# The outer rectangle is larger than the published coverage; smart keeps multipolygon members.
osmium extract --bbox=-70.625,-33.435,-70.584,-33.403 --strategy=smart -S types=multipolygon \
  "$pbf" -o "$tmp/pilot.osm.pbf"
osmium tags-filter "$tmp/pilot.osm.pbf" a/building a/building:part a/landuse=retail -o "$tmp/areas.osm.pbf"
osmium check-refs --check-relations "$tmp/areas.osm.pbf"
osmium export --geometry-types=polygon --add-unique-id=type_id --stop-on-error "$tmp/areas.osm.pbf" -o "$tmp/pilot.geojson"

stage=prepare
data="$output/public/premium/r1"
node --experimental-strip-types scripts/prepare-premium.mjs "$tmp/pilot.geojson" "$data" "${snapshot:0:10}" "OpenStreetMap · Geofabrik Chile"
node --experimental-strip-types scripts/identify-costanera.mjs "$tmp/pilot.geojson" "$data/buildings.geojson" "$output/costanera.json"
printf '{"download":"%s","replicationTimestamp":"%s","pbfSha256":"%s","pbfMd5":"%s","license":"ODbL-1.0"}\n' \
  "$geofabrik_url" "$snapshot" "$(sha256sum "$pbf" | cut -d ' ' -f1)" "$expected" > "$data/source.json"
node --experimental-strip-types scripts/check-premium-release.mjs "$data"
stage=complete
