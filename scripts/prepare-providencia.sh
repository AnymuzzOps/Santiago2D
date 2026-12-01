#!/usr/bin/env bash
set -euo pipefail

output=${1:?Indica un directorio para la salida}
mkdir -p "$output"
output=$(cd "$output" && pwd)
tmp=$(mktemp -d)
stage=download
trap 'status=$?; printf "{\"stage\":\"%s\",\"exitCode\":%s}\n" "$stage" "$status" > "$output/ingestion.json"; if (( status != 0 )); then printf "Falló la ingesta OSM en %s (código %s).\n" "$stage" "$status" >&2; fi; rm -rf "$tmp"; exit "$status"' EXIT

url=https://download.geofabrik.de/south-america/chile-latest.osm.pbf
curl_args=(--fail --silent --show-error --location --proto '=https' --proto-redir '=https' --connect-timeout 15 --retry 1)
curl "${curl_args[@]}" --max-time 45 --max-filesize 1024 -o "$tmp/chile-latest.osm.pbf.md5" "$url.md5"
curl "${curl_args[@]}" --max-time 420 --max-filesize 650000000 -o "$tmp/chile-latest.osm.pbf" "$url"

stage=checksum
expected=$(awk 'NR == 1 { print $1 }' "$tmp/chile-latest.osm.pbf.md5")
[[ $expected =~ ^[[:xdigit:]]{32}$ ]]
printf '%s  %s\n' "$expected" "$tmp/chile-latest.osm.pbf" | md5sum --strict --check
snapshot=$(osmium fileinfo -g header.option.osmosis_replication_timestamp "$tmp/chile-latest.osm.pbf")
[[ $snapshot =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}T ]]

stage=extract
# The outer rectangle is larger than the published coverage; smart keeps multipolygon members.
osmium extract --bbox=-70.625,-33.435,-70.584,-33.403 --strategy=smart -S types=multipolygon \
  "$tmp/chile-latest.osm.pbf" -o "$tmp/pilot.osm.pbf"
osmium tags-filter "$tmp/pilot.osm.pbf" a/building a/building:part a/landuse=retail -o "$tmp/areas.osm.pbf"
osmium check-refs --check-relations "$tmp/areas.osm.pbf"
osmium export --geometry-types=polygon --add-unique-id=type_id --stop-on-error "$tmp/areas.osm.pbf" -o "$tmp/pilot.geojson"

stage=prepare
data="$output/public/premium/r1"
node --experimental-strip-types scripts/prepare-premium.mjs "$tmp/pilot.geojson" "$data" "${snapshot:0:10}" "OpenStreetMap · Geofabrik Chile"
node --experimental-strip-types scripts/identify-costanera.mjs "$tmp/pilot.geojson" "$data/buildings.geojson" "$output/costanera.json"
printf '{"download":"%s","replicationTimestamp":"%s","pbfSha256":"%s","pbfMd5":"%s","license":"ODbL-1.0"}\n' \
  "$url" "$snapshot" "$(sha256sum "$tmp/chile-latest.osm.pbf" | cut -d ' ' -f1)" "$expected" > "$data/source.json"
node --experimental-strip-types scripts/check-premium-release.mjs "$data"
stage=complete
