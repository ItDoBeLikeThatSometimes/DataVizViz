#!/usr/bin/env bash
# Stream the official MusicBrainz full export and keep only the tables the genre
# dataset needs (a few MB). The 7 GB archive is never stored on disk.
# Usage: scripts/fetch_musicbrainz_dump.sh [EXPORT_DIR]   e.g. 20261121-002203 (default: LATEST)
set -euo pipefail
cd "$(dirname "$0")/.."
BASE="https://data.metabrainz.org/pub/musicbrainz/data/fullexport"
EXPORT="${1:-$(curl -sf "$BASE/LATEST")}"
OUT="data/musicbrainz/raw"
mkdir -p "$OUT"
curl -sf "$BASE/$EXPORT/SHA256SUMS" | grep 'mbdump.tar.bz2$' > "$OUT/expected.sha256"
curl -sfL "https://raw.githubusercontent.com/metabrainz/musicbrainz-server/master/admin/sql/CreateTables.sql" -o "$OUT/CreateTables.sql"
curl -sfL "$BASE/$EXPORT/mbdump.tar.bz2" | tee >(sha256sum > "$OUT/actual.sha256") | tar -xjf - -C "$OUT" --ignore-failed-read \
  COPYING README TIMESTAMP SCHEMA_SEQUENCE REPLICATION_SEQUENCE \
  mbdump/genre mbdump/genre_alias mbdump/genre_alias_type mbdump/l_genre_genre mbdump/link mbdump/link_type \
  mbdump/l_area_genre mbdump/area mbdump/area_type
sleep 2
[ "$(cut -d' ' -f1 "$OUT/expected.sha256")" = "$(cut -d' ' -f1 "$OUT/actual.sha256")" ] && echo "Checksum OK ($EXPORT)" || { echo "Checksum MISMATCH" >&2; exit 1; }
