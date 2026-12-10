#!/bin/sh
# Restore uploaded files from a backup set created by scripts/backup.sh (ADR-0032).
# Usage: scripts/restore-files.sh <version-stamp> [target-dir]
# Env: BACKUP_SOURCE_DIR (where the set is, default BACKUP_OUT_DIR or ./backups).
set -eu
umask 077

VERSION="${1:?usage: restore-files.sh <version-stamp> [target-dir]}"
case "$VERSION" in
  "" | *..* | */* | *\\* | *[!A-Za-z0-9._-]*) echo "ERROR: invalid version stamp '$VERSION'" >&2; exit 1 ;;
esac
TARGET="${2:-uploads}"
[ ! -L "$TARGET" ] || { echo "ERROR: target directory $TARGET must not be a symlink" >&2; exit 1; }
SRC="${BACKUP_SOURCE_DIR:-${BACKUP_OUT_DIR:-backups}}"
ARCHIVE="$SRC/uploads-$VERSION.tar.gz"
[ -f "$ARCHIVE" ] && [ ! -L "$ARCHIVE" ] || { echo "ERROR: $ARCHIVE not found or symlink"; exit 1; }

# Reject archives carrying path traversal, absolute names, or non-regular/non-dir entries (symlinks, hardlinks, FIFOs, devices).
if tar tzf "$ARCHIVE" | grep -Eq '(^/|^\.\.$|^\.\./|/\.\./|/\.\.$)'; then
  echo "ERROR: refusing archive with unsafe paths" >&2
  exit 1
fi
if tar tvzf "$ARCHIVE" | grep -Eq '^[^-d]'; then
  echo "ERROR: refusing archive containing symlinks, hardlinks, or special files" >&2
  exit 1
fi

mkdir -p "$TARGET"
tar xzf "$ARCHIVE" -C "$TARGET" --no-same-owner --no-same-permissions

echo "Files restored to $TARGET from version $VERSION."
