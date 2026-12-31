#!/bin/sh
# Restore the database from a backup set created by scripts/backup.sh (ADR-0032).
# Usage: scripts/restore.sh <version-stamp> [target-db-name]
# Env: DB_SERVER, DB_PORT, DB_ADMIN_USER (default sa), DB_ADMIN_PASSWORD (default
#      MSSQL_SA_PASSWORD; never DB_USER/DB_PASSWORD, the app's own login), SOURCE_DB (name used in the
#      backup filenames, default ProjectManager), BACKUP_DIR (the server's folder),
#      BACKUP_SOURCE_DIR (where the gzipped set is, default BACKUP_OUT_DIR or
#      ./backups; copy it back from off-site first if needed).
#
# IMPORTANT: RESTORE reads files from the SQL Server host's own disk, so this
# script must run WHERE $BACKUP_DIR is the server's directory — on the DB host
# itself, or via `docker compose exec mssql` with the set, scripts/ and db/restore/
# copied in (RESTORE-RUNBOOK section 2).
# For an automated in-CI proof of restorability, see scripts/restore-rehearsal.sh.
# Stop the app first and start it afterwards: a calendar sync already running keeps
# what it read before the restore. Full runbook: docs/RESTORE-RUNBOOK.md.
set -eu
umask 077

validate_ident() {
  case "$1" in
    "" | *[!A-Za-z0-9_]*) echo "ERROR: unsafe SQL identifier '$1'" >&2; exit 1 ;;
  esac
}
validate_version() {
  case "$1" in
    "" | *..* | */* | *\\* | *[!A-Za-z0-9._-]*) echo "ERROR: invalid version stamp '$1'" >&2; exit 1 ;;
  esac
}

VERSION="${1:?usage: restore.sh <version-stamp> [target-db]}"
validate_version "$VERSION"
TARGET_DB="${2:-ProjectManager}"
validate_ident "$TARGET_DB"
SOURCE_DB="${SOURCE_DB:-ProjectManager}"
validate_ident "$SOURCE_DB"
# Checked before anything is touched: without it the restored calendar links cannot be marked.
MARK_SQL="$(dirname "$0")/../db/restore/mark-calendar-links.sql"
[ -f "$MARK_SQL" ] || { echo "ERROR: $MARK_SQL not found; run this script from a full copy of the repository" >&2; exit 1; }
DB_SERVER="${DB_SERVER:-mssql}"
DB_PORT="${DB_PORT:-1433}"
DB_ADMIN_USER="${DB_ADMIN_USER:-sa}"
DB_ADMIN_PASSWORD="${DB_ADMIN_PASSWORD:-${MSSQL_SA_PASSWORD:-}}"
: "${DB_ADMIN_PASSWORD:?DB_ADMIN_PASSWORD (or MSSQL_SA_PASSWORD) is required}"
export SQLCMDPASSWORD="$DB_ADMIN_PASSWORD"
SRC="${BACKUP_SOURCE_DIR:-${BACKUP_OUT_DIR:-backups}}"

BK_DIR="${BACKUP_DIR:-/var/opt/mssql/data}"
case "$BK_DIR" in
  *"'"*|*..*|*"
"*) echo "ERROR: unsafe BACKUP_DIR" >&2; exit 1 ;;
esac

WORK="$(mktemp -d "${TMPDIR:-/tmp}/restore-${VERSION}.XXXXXX")"
SINGLE_USER_SET=0
ACCESS_IF_NOT_REPLACED=MULTI_USER

sqlrun() { sqlcmd -S "tcp:${DB_SERVER},${DB_PORT}" -U "$DB_ADMIN_USER" -C -b -Q "$1"; }

cleanup() {
  if [ "$SINGLE_USER_SET" = 1 ]; then
    sqlrun "IF EXISTS (SELECT 1 FROM sys.databases WHERE name = N'$TARGET_DB' AND state_desc = N'ONLINE' AND user_access_desc = N'SINGLE_USER') ALTER DATABASE [$TARGET_DB] SET $ACCESS_IF_NOT_REPLACED;" 2>/dev/null || true
  fi
  rm -rf "$WORK"
  rm -f "$BK_DIR/$SOURCE_DB-full-$VERSION.bak" "$BK_DIR/$SOURCE_DB-diff-$VERSION.bak" "$BK_DIR/$SOURCE_DB-log-$VERSION.trn"
}
trap cleanup EXIT

# Copy every file of the backup set (full is mandatory, diff/log optional).
for name in "$SOURCE_DB-full-$VERSION.bak.gz" "$SOURCE_DB-diff-$VERSION.bak.gz" "$SOURCE_DB-log-$VERSION.trn.gz"; do
  [ -f "$SRC/$name" ] && [ ! -L "$SRC/$name" ] && cp "$SRC/$name" "$WORK/$name"
done
[ -f "$WORK/$SOURCE_DB-full-$VERSION.bak.gz" ] || { echo "ERROR: full backup for $VERSION not found in $SRC"; exit 1; }
gunzip -f "$WORK"/*.gz

cp "$WORK"/*.bak "$BK_DIR/" || { echo "ERROR: cannot copy backups into $BK_DIR — run this on the DB host (see header)"; exit 1; }
cp "$WORK"/*.trn "$BK_DIR/" 2>/dev/null || true

sqlrun "RESTORE VERIFYONLY FROM DISK = N'$BK_DIR/$SOURCE_DB-full-$VERSION.bak' WITH CHECKSUM;"
if [ -f "$WORK/$SOURCE_DB-diff-$VERSION.bak" ]; then
  sqlrun "RESTORE VERIFYONLY FROM DISK = N'$BK_DIR/$SOURCE_DB-diff-$VERSION.bak' WITH CHECKSUM;"
fi
if [ -f "$WORK/$SOURCE_DB-log-$VERSION.trn" ]; then
  sqlrun "RESTORE VERIFYONLY FROM DISK = N'$BK_DIR/$SOURCE_DB-log-$VERSION.trn' WITH CHECKSUM;"
fi

WAS="$(sqlcmd -S "tcp:${DB_SERVER},${DB_PORT}" -U "$DB_ADMIN_USER" -C -b -h -1 -W -Q "SET NOCOUNT ON; SELECT user_access_desc FROM sys.databases WHERE name = N'$TARGET_DB';" | tr -d '[:space:]')"
[ "$WAS" != RESTRICTED_USER ] || ACCESS_IF_NOT_REPLACED=RESTRICTED_USER
sqlrun "IF EXISTS (SELECT 1 FROM sys.databases WHERE name = N'$TARGET_DB' AND state_desc = N'ONLINE') ALTER DATABASE [$TARGET_DB] SET SINGLE_USER WITH ROLLBACK IMMEDIATE;"
SINGLE_USER_SET=1
if [ -f "$WORK/$SOURCE_DB-diff-$VERSION.bak" ]; then
  sqlrun "RESTORE DATABASE [$TARGET_DB] FROM DISK = N'$BK_DIR/$SOURCE_DB-full-$VERSION.bak' WITH NORECOVERY, REPLACE;"
  if [ -f "$WORK/$SOURCE_DB-log-$VERSION.trn" ]; then
    sqlrun "RESTORE DATABASE [$TARGET_DB] FROM DISK = N'$BK_DIR/$SOURCE_DB-diff-$VERSION.bak' WITH NORECOVERY;"
    sqlrun "RESTORE LOG [$TARGET_DB] FROM DISK = N'$BK_DIR/$SOURCE_DB-log-$VERSION.trn' WITH RECOVERY, RESTRICTED_USER;"
  else
    sqlrun "RESTORE DATABASE [$TARGET_DB] FROM DISK = N'$BK_DIR/$SOURCE_DB-diff-$VERSION.bak' WITH RECOVERY, RESTRICTED_USER;"
  fi
else
  sqlrun "RESTORE DATABASE [$TARGET_DB] FROM DISK = N'$BK_DIR/$SOURCE_DB-full-$VERSION.bak' WITH RECOVERY, REPLACE, RESTRICTED_USER;"
fi
SINGLE_USER_SET=0
sqlrun "IF EXISTS (SELECT 1 FROM sys.databases WHERE name = N'$TARGET_DB' AND user_access_desc = N'SINGLE_USER') ALTER DATABASE [$TARGET_DB] SET RESTRICTED_USER;"
# The restored database stays closed to the app's login until its calendar links are marked, so no
# sync can take the restored to-dos for edits made in the calendar.
if ! sqlcmd -S "tcp:${DB_SERVER},${DB_PORT}" -U "$DB_ADMIN_USER" -C -b -I -d "$TARGET_DB" -i "$MARK_SQL"; then
  echo "ERROR: $TARGET_DB was restored but its calendar links were not marked. It stays in RESTRICTED_USER, so the app cannot use it. Fix the cause, then run this script again." >&2
  exit 1
fi
sqlrun "ALTER DATABASE [$TARGET_DB] SET MULTI_USER;"

echo "Restore of $TARGET_DB from version $VERSION complete."
echo "On a new SQL Server, let the app back in: sh scripts/db-apply.sh --login-only (RESTORE-RUNBOOK section 2)."
