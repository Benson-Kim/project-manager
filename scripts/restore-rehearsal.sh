#!/bin/sh
# Restore rehearsal: prove the latest backup chain is restorable.
# Runs right after scripts/backup.sh in the scheduled backup pipeline:
# restores full -> diff -> log (NORECOVERY chain) into a scratch database on
# the same server (the backup files are still on the server's disk), then
# runs sanity queries. Backups are only real if restores are tested.
#
# Env: DB_SERVER, DB_PORT, DB_ADMIN_USER (default sa), DB_ADMIN_PASSWORD (default
#      MSSQL_SA_PASSWORD; never DB_USER/DB_PASSWORD, the app's own login), DB_NAME, BACKUP_DIR.
set -eu
umask 077

validate_ident() {
  case "$1" in
    "" | *[!A-Za-z0-9_]*) echo "ERROR: unsafe SQL identifier '$1'" >&2; exit 1 ;;
  esac
}

DB_SERVER="${DB_SERVER:-mssql}"
DB_PORT="${DB_PORT:-1433}"
DB_ADMIN_USER="${DB_ADMIN_USER:-sa}"
DB_NAME="${DB_NAME:-ProjectManager}"
validate_ident "$DB_NAME"
REHEARSAL_DB="${REHEARSAL_DB:-${DB_NAME}_Rehearsal}"
validate_ident "$REHEARSAL_DB"
BK_DIR="${BACKUP_DIR:-/var/opt/mssql/data}"
case "$BK_DIR" in
  *"'"*|*..*|*"
"*) echo "ERROR: unsafe BACKUP_DIR" >&2; exit 1 ;;
esac
DB_ADMIN_PASSWORD="${DB_ADMIN_PASSWORD:-${MSSQL_SA_PASSWORD:-}}"
: "${DB_ADMIN_PASSWORD:?DB_ADMIN_PASSWORD (or MSSQL_SA_PASSWORD) is required}"
export SQLCMDPASSWORD="$DB_ADMIN_PASSWORD"

sqlrun() { sqlcmd -S "tcp:${DB_SERVER},${DB_PORT}" -U "$DB_ADMIN_USER" -C -b -Q "$1"; }
sqlval() { sqlcmd -S "tcp:${DB_SERVER},${DB_PORT}" -U "$DB_ADMIN_USER" -C -b -h -1 -W -Q "SET NOCOUNT ON; $1" | tr -d '[:space:]'; }

sqlscratch() { sqlcmd -S "tcp:${DB_SERVER},${DB_PORT}" -U "$DB_ADMIN_USER" -C -b -I -d "$REHEARSAL_DB" "$@"; }

cleanup_rehearsal() {
  sqlrun "IF DB_ID(N'$REHEARSAL_DB') IS NOT NULL BEGIN ALTER DATABASE [$REHEARSAL_DB] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [$REHEARSAL_DB]; END" 2>/dev/null || true
}
trap cleanup_rehearsal EXIT

# Latest backup set on the server for this DB.
STAMP="$(sqlval "SELECT TOP 1 REPLACE(REPLACE(b.name,'$DB_NAME-full-',''),'.bak','') FROM (SELECT physical_device_name AS name FROM msdb.dbo.backupmediafamily) b WHERE b.name LIKE '%$DB_NAME-full-%' ORDER BY b.name DESC;")"
STAMP="$(basename "$STAMP")"
case "$STAMP" in
  "" | *..* | */* | *\\* | *[!A-Za-z0-9._-]*) echo "ERROR: no valid backup stamp found on server" >&2; exit 1 ;;
esac
echo "Rehearsing restore of backup set $STAMP into [$REHEARSAL_DB]"

FULL="$BK_DIR/${DB_NAME}-full-$STAMP.bak"
DIFF="$BK_DIR/${DB_NAME}-diff-$STAMP.bak"
LOG="$BK_DIR/${DB_NAME}-log-$STAMP.trn"

sqlrun "RESTORE VERIFYONLY FROM DISK = N'$FULL' WITH CHECKSUM;"
sqlrun "RESTORE VERIFYONLY FROM DISK = N'$DIFF' WITH CHECKSUM;"
sqlrun "RESTORE VERIFYONLY FROM DISK = N'$LOG' WITH CHECKSUM;"
sqlrun "IF DB_ID(N'$REHEARSAL_DB') IS NOT NULL BEGIN ALTER DATABASE [$REHEARSAL_DB] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [$REHEARSAL_DB]; END"
sqlrun "RESTORE DATABASE [$REHEARSAL_DB] FROM DISK = N'$FULL' WITH NORECOVERY, \
  MOVE '$DB_NAME'     TO N'$BK_DIR/${REHEARSAL_DB}.mdf', \
  MOVE '${DB_NAME}_log' TO N'$BK_DIR/${REHEARSAL_DB}_log.ldf', REPLACE;"
sqlrun "RESTORE DATABASE [$REHEARSAL_DB] FROM DISK = N'$DIFF' WITH NORECOVERY;"
sqlrun "RESTORE LOG [$REHEARSAL_DB] FROM DISK = N'$LOG' WITH RECOVERY;"
# The step every restore ends with, proved here against a real server on one unmarked connection
# and link.
sqlscratch -Q "SET NOCOUNT ON;
IF NOT EXISTS (SELECT 1 FROM app.CalendarConnection)
    INSERT INTO app.CalendarConnection (UserId, Provider, EncryptedRefreshToken, TimeZone)
    SELECT TOP 1 UserId, N'google', 0x01, N'UTC' FROM auth.[User];
IF NOT EXISTS (SELECT 1 FROM app.CalendarEventLink)
    INSERT INTO app.CalendarEventLink (CalendarConnectionId, TodoItemId, ExternalEventId, PushedHash)
    SELECT TOP 1 c.CalendarConnectionId, t.TodoItemId, N'rehearsal', REPLICATE('a', 64)
    FROM app.CalendarConnection AS c CROSS JOIN app.TodoItem AS t;
UPDATE app.CalendarConnection SET SyncToken = N'rehearsal';
UPDATE app.CalendarEventLink SET ETag = N'rehearsal', PushedHash = REPLICATE('a', 64);"
sqlscratch -i "$(dirname "$0")/../db/restore/mark-calendar-links.sql"
# links:unmarked links:connections still holding a change token
MARKED="$(sqlscratch -h -1 -W -Q "SET NOCOUNT ON; SELECT CONCAT(COUNT(*), ':', SUM(CASE WHEN PushedHash = REPLICATE('0', 64) AND ETag IS NULL THEN 0 ELSE 1 END), ':', (SELECT COUNT(*) FROM app.CalendarConnection WHERE SyncToken IS NOT NULL)) FROM app.CalendarEventLink;" | tr -d '[:space:]')"
case "$MARKED" in
  [1-9]*:0:0) echo "Sanity: calendar links marked ($MARKED)" ;;
  0::0) echo "NOTE: no user and to-do to link, so the calendar marking was not checked" ;;
  *) echo "ERROR: calendar links not marked ($MARKED)"; exit 1 ;;
esac

# Sanity checks: DB online, schema + data present.
STATE="$(sqlval "SELECT state_desc FROM sys.databases WHERE name = N'$REHEARSAL_DB';")"
[ "$STATE" = "ONLINE" ] || { echo "ERROR: rehearsal DB state=$STATE"; exit 1; }
MIGS="$(sqlval "SELECT COUNT(*) FROM [$REHEARSAL_DB].app.SchemaMigrations;")"
STATUSES="$(sqlval "SELECT COUNT(*) FROM [$REHEARSAL_DB].app.ActivityStatus;")"
echo "Sanity: state=ONLINE migrations=$MIGS activity statuses=$STATUSES"
[ "$MIGS" -ge 1 ] && [ "$STATUSES" -ge 4 ] || { echo "ERROR: sanity counts too low"; exit 1; }

sqlrun "DROP DATABASE [$REHEARSAL_DB];"
echo "Restore rehearsal PASSED for backup set $STAMP."
