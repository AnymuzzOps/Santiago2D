#!/usr/bin/env bash

geofabrik_url=https://download.geofabrik.de/south-america/chile-latest.osm.pbf

download_geofabrik() {
  local url=$1 destination=$2 timeout=$3 limit=$4 delay status
  for delay in 2 4 0; do
    if curl --fail --silent --show-error --location --proto '=https' --proto-redir '=https' \
      --connect-timeout 15 --max-time "$timeout" --max-filesize "$limit" -o "$destination" "$url"; then
      return 0
    else
      status=$?
    fi
    rm -f "$destination"
    case "$status" in
      5|6|7|18|22|28|35|52|55|56) ;;
      *) return "$status" ;;
    esac
    (( delay > 0 )) || return "$status"
    printf 'Geofabrik: error %s; reintento en %s s (%s).\n' "$status" "$delay" "$url" >&2
    sleep "$delay"
  done
}

verify_geofabrik() {
  local directory=$1 expected
  expected=$(awk 'NR == 1 { print $1 }' "$directory/chile-latest.osm.pbf.md5") || return
  [[ $expected =~ ^[[:xdigit:]]{32}$ ]] || return 1
  printf '%s  %s\n' "$expected" "$directory/chile-latest.osm.pbf" | md5sum --strict --check >&2 || return
  osmium fileinfo -g header.option.osmosis_replication_timestamp "$directory/chile-latest.osm.pbf"
}
