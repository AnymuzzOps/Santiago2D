import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

function simulateDownload(t, exitCode, failures) {
  const dir = mkdtempSync(join(tmpdir(), 'geofabrik-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return spawnSync('bash', ['-c', `
    source scripts/geofabrik-chile.sh
    attempts=0
    sleep() { echo "wait $1"; }
    curl() {
      while [[ $1 != -o ]]; do shift; done
      attempts=$((attempts + 1))
      [[ ! -e $2 ]] || return 99
      printf 'download bytes' > "$2"
      if (( attempts <= $FAILURES )); then return "$CURL_ERROR"; fi
    }
    download_geofabrik "$geofabrik_url" "$OUTPUT" 45 1024
    result=$?
    echo "attempts $attempts"
    [[ ! -e $OUTPUT ]] || echo "file exists"
    exit "$result"
  `], { encoding: 'utf8', env: { ...process.env, OUTPUT: join(dir, 'extract'), FAILURES: failures, CURL_ERROR: exitCode } });
}

test('retries curl code 7 with progressive waits and discards each partial download', (t) => {
  const result = simulateDownload(t, 7, 2);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, 'wait 2\nwait 4\nattempts 3\nfile exists\n');
});

test('returns the original connectivity error after three failed attempts', (t) => {
  const result = simulateDownload(t, 7, 3);
  assert.equal(result.status, 7);
  assert.equal(result.stdout, 'wait 2\nwait 4\nattempts 3\n');
});

test('fails immediately for a nonretryable download size error', (t) => {
  const result = simulateDownload(t, 63, 3);
  assert.equal(result.status, 63);
  assert.equal(result.stdout, 'attempts 1\n');
});

test('verifies a cached extract offline and rejects modified bytes before reading OSM metadata', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'geofabrik-cache-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const result = spawnSync('bash', ['-eu', '-o', 'pipefail', '-c', `
    source scripts/geofabrik-chile.sh
    curl() { exit 99; }
    osmium() { printf '2026-11-30T21:26:17Z'; }
    pbf="$CACHE/chile-latest.osm.pbf"
    printf 'test bytes' > "$pbf"
    md5sum "$pbf" > "$pbf.md5"
    [[ $(verify_geofabrik "$CACHE") == '2026-11-30T21:26:17Z' ]]
    printf 'corruption' >> "$pbf"
    osmium() { echo 'Unexpected metadata call'; }
    verify_geofabrik "$CACHE"
  `], { encoding: 'utf8', env: { ...process.env, CACHE: dir } });
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, /computed checksum did NOT match/);
});
