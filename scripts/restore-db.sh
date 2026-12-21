#!/usr/bin/env bash
# Restore a gzipped SQL dump into TARGET_DATABASE_URL (or TARGET_DATABASE_URL env).
# Refuses non-test/non-restore databases unless --force is passed.
set -euo pipefail

FORCE=0
DUMP_FILE=""
TARGET_URL="${TARGET_DATABASE_URL:-}"
POSITIONAL=0
for arg in "$@"; do
  if [ "$arg" = "--force" ]; then
    FORCE=1
    continue
  fi
  POSITIONAL=$((POSITIONAL + 1))
  if [ "$POSITIONAL" -eq 1 ]; then
    DUMP_FILE="$arg"
  elif [ "$POSITIONAL" -eq 2 ]; then
    TARGET_URL="$arg"
  else
    echo "ERROR: unexpected argument: $arg" >&2
    exit 1
  fi
done

if [ -z "$DUMP_FILE" ] || [ ! -f "$DUMP_FILE" ]; then
  echo "ERROR: usage: restore-db.sh <dump.sql.gz> <TARGET_DATABASE_URL> [--force]" >&2
  exit 1
fi
if [ -z "$TARGET_URL" ]; then
  echo "ERROR: TARGET_DATABASE_URL is required" >&2
  exit 1
fi
if ! command -v mysql >/dev/null 2>&1; then
  echo "ERROR: mysql client not found on PATH" >&2
  exit 1
fi

TARGET_FIELDS=()
while IFS= read -r line; do
  TARGET_FIELDS+=("$line")
done < <(TARGET_URL="$TARGET_URL" node -e '
  const u = new URL(process.env.TARGET_URL);
  if (u.protocol !== "mysql:" && u.protocol !== "mariadb:") {
    console.error("TARGET_DATABASE_URL must use mysql:// or mariadb://");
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
    console.error("TARGET_DATABASE_URL must include a database name");
    process.exit(1);
  }
  process.stdout.write(fields.join("\n") + "\n");
')
DB_HOST="${TARGET_FIELDS[0]:-}"
DB_PORT="${TARGET_FIELDS[1]:-3306}"
DB_USER="${TARGET_FIELDS[2]:-}"
DB_PASSWORD="${TARGET_FIELDS[3]:-}"
DB_NAME="${TARGET_FIELDS[4]:-}"

case "$DB_NAME" in
  *_test|*_restore) ;;
  *)
    if [ "$FORCE" -ne 1 ]; then
      echo "ERROR: refusing to restore into '$DB_NAME': database name must end with _test or _restore (or pass --force)" >&2
      exit 1
    fi
    ;;
esac

ERR_FILE="$(mktemp "${TMPDIR:-/tmp}/ea-restore-err-XXXXXX")"
trap 'rm -f "$ERR_FILE"' EXIT

if ! gunzip -c "$DUMP_FILE" | MYSQL_PWD="$DB_PASSWORD" mysql \
  -h "$DB_HOST" -P "$DB_PORT" -u "$DB_USER" --default-character-set=utf8mb4 "$DB_NAME" 2>"$ERR_FILE"; then
  if [ -s "$ERR_FILE" ]; then cat "$ERR_FILE" >&2; fi
  echo "ERROR: restore failed for $DUMP_FILE into $DB_NAME" >&2
  exit 1
fi

if ! TABLE_COUNT="$(MYSQL_PWD="$DB_PASSWORD" mysql -h "$DB_HOST" -P "$DB_PORT" -u "$DB_USER" \
  -N -B -e "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE() AND table_type = 'BASE TABLE'" "$DB_NAME" 2>/dev/null)"; then
  echo "ERROR: restore completed but table count query failed for $DB_NAME" >&2
  exit 1
fi
printf 'Restored %s into %s: %s tables\n' "$DUMP_FILE" "$DB_NAME" "$TABLE_COUNT"
