#!/usr/bin/env bash
# Back up the MySQL/MariaDB database to a gzipped SQL dump.
# Reads DATABASE_URL, or DB_HOST/DB_PORT/DB_USER/DB_PASSWORD/DB_NAME.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd -P)"

if [ -z "${BACKUP_DIR:-}" ]; then
  echo "ERROR: BACKUP_DIR is required and must point outside the repository/web root" >&2
  exit 1
fi
mkdir -p "$BACKUP_DIR"
BACKUP_ABS="$(cd "$BACKUP_DIR" && pwd -P)"

is_inside() {
  local dir="$1" parent="$2"
  case "$dir" in
    "$parent"|"$parent"/*) return 0 ;;
    *) return 1 ;;
  esac
}
if is_inside "$BACKUP_ABS" "$REPO_ROOT"; then
  echo "ERROR: BACKUP_DIR must not be inside the repository" >&2
  exit 1
fi
for webroot in "$REPO_ROOT/../web-portal" "$REPO_ROOT/../public-site"; do
  if [ -d "$webroot" ]; then
    wr="$(cd "$webroot" && pwd -P)"
    if is_inside "$BACKUP_ABS" "$wr"; then
      echo "ERROR: BACKUP_DIR must not be inside a web root" >&2
      exit 1
    fi
  fi
done
if [ -f "$BACKUP_ABS/index.html" ]; then
  echo "ERROR: BACKUP_DIR must not be a web root" >&2
  exit 1
fi

if [ -n "${DATABASE_URL:-}" ]; then
  DB_FIELDS=()
  while IFS= read -r line; do
    DB_FIELDS+=("$line")
  done < <(node -e '
    const u = new URL(process.env.DATABASE_URL);
    if (u.protocol !== "mysql:" && u.protocol !== "mariadb:") {
      console.error("DATABASE_URL must use mysql:// or mariadb://");
      process.exit(1);
    }
    const decode = (v) => decodeURIComponent(v || "");
    const fields = [
      u.hostname || "localhost",
      u.port || "3306",
      decode(u.username),
      decode(u.password),
      decode(u.pathname.replace(/^\//, "")),
    ];
    if (!fields[4]) {
      console.error("DATABASE_URL must include a database name");
      process.exit(1);
    }
    process.stdout.write(fields.join("\n") + "\n");
  ')
  DB_HOST="${DB_FIELDS[0]:-}"
  DB_PORT="${DB_FIELDS[1]:-3306}"
  DB_USER="${DB_FIELDS[2]:-}"
  DB_PASSWORD="${DB_FIELDS[3]:-}"
  DB_NAME="${DB_FIELDS[4]:-}"
else
  DB_HOST="${DB_HOST:-localhost}"
  DB_PORT="${DB_PORT:-3306}"
  DB_USER="${DB_USER:-}"
  DB_PASSWORD="${DB_PASSWORD:-}"
  DB_NAME="${DB_NAME:-}"
  if [ -z "$DB_USER" ] || [ -z "$DB_NAME" ]; then
    echo "ERROR: set DATABASE_URL or DB_USER/DB_NAME (plus DB_HOST/DB_PORT/DB_PASSWORD)" >&2
    exit 1
  fi
fi

if command -v mysqldump >/dev/null 2>&1; then
  DUMP_BIN="$(command -v mysqldump)"
elif command -v mariadb-dump >/dev/null 2>&1; then
  DUMP_BIN="$(command -v mariadb-dump)"
else
  echo "ERROR: neither mysqldump nor mariadb-dump was found on PATH" >&2
  exit 1
fi

RETENTION_DAYS="${RETENTION_DAYS:-14}"
if ! [[ "$RETENTION_DAYS" =~ ^[0-9]+$ ]]; then
  echo "ERROR: RETENTION_DAYS must be a non-negative integer" >&2
  exit 1
fi

TIMESTAMP="$(date +%Y%m%d-%H%M%S)"
OUT_FILE="$BACKUP_ABS/excel_abrasives-${TIMESTAMP}.sql.gz"
TMP_FILE="${OUT_FILE}.partial.$$"
ERR_FILE="${OUT_FILE}.err.$$"
trap 'rm -f "$TMP_FILE" "$ERR_FILE"' EXIT

if ! MYSQL_PWD="$DB_PASSWORD" "$DUMP_BIN" \
  --single-transaction --quick --routines --triggers --no-tablespaces \
  --default-character-set=utf8mb4 \
  -h "$DB_HOST" -P "$DB_PORT" -u "$DB_USER" "$DB_NAME" \
  2>"$ERR_FILE" | gzip -9 > "$TMP_FILE"; then
  if [ -s "$ERR_FILE" ]; then cat "$ERR_FILE" >&2; fi
  echo "ERROR: database backup failed" >&2
  exit 1
fi

rm -f "$ERR_FILE"
mv "$TMP_FILE" "$OUT_FILE"
trap 'rm -f "$ERR_FILE"' EXIT

find "$BACKUP_ABS" -maxdepth 1 -type f -name 'excel_abrasives-*.sql.gz' \
  -mtime +"$RETENTION_DAYS" -delete

SIZE_BYTES="$(wc -c < "$OUT_FILE" | tr -d '[:space:]')"
printf '%s (%s bytes)\n' "$OUT_FILE" "$SIZE_BYTES"
