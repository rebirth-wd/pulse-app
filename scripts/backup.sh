#!/usr/bin/env bash
# Nightly database backup (D48). Dumps the database with pg_dump, encrypts the dump with AES-256 before it
# touches the disk, then proves the file can be decrypted and read back.
#
#   DATABASE_URL_MIGRATIONS  owner-role URL of the database to back up
#   BACKUP_PASSPHRASE        at least 32 characters; the only thing that can open the file
#   PG_BIN                   optional: directory holding pg_dump and pg_restore (must match the server's major version)
#
# Usage: scripts/backup.sh <output-file>          Restore steps: docs/BACKUPS.md
set -euo pipefail

out="${1:?usage: backup.sh <output-file>}"
: "${DATABASE_URL_MIGRATIONS:?DATABASE_URL_MIGRATIONS is not set}"
: "${BACKUP_PASSPHRASE:?BACKUP_PASSPHRASE is not set}"
if [ "${#BACKUP_PASSPHRASE}" -lt 32 ]; then
  echo "BACKUP_PASSPHRASE must be at least 32 characters" >&2
  exit 1
fi
bin="${PG_BIN:+$PG_BIN/}"
# Neon: dump over the direct connection, not the pooler (pg_dump needs session features).
url="${DATABASE_URL_MIGRATIONS/-pooler./.}"
cipher=(-aes-256-cbc -pbkdf2 -iter 600000 -md sha256 -pass env:BACKUP_PASSPHRASE)

"${bin}pg_dump" --format=custom --no-owner --dbname="$url" | openssl enc "${cipher[@]}" -salt -out "$out"

# Prove it: the file must decrypt and pg_restore must be able to list its tables.
tables="$(openssl enc -d "${cipher[@]}" -in "$out" | "${bin}pg_restore" --list | grep -c ' TABLE DATA ' || true)"
if [ "$tables" -lt 1 ]; then
  echo "backup check failed: no table data found in the dump" >&2
  exit 1
fi
echo "backup ok: $(wc -c < "$out") bytes, data for $tables tables"
