#!/usr/bin/env python3
import datetime, pathlib, re, sqlite3

RETENTION = 14
AUTO_BACKUP = re.compile(r'^codesip-\d{8}T\d{6}Z\.sqlite$')

source = pathlib.Path('/var/lib/codesip/codesip.sqlite')
if not source.is_file():
    raise SystemExit('CodeSip database is missing')
folder = pathlib.Path('/var/backups/codesip')
folder.mkdir(mode=0o700, parents=True, exist_ok=True)
target = folder / ('codesip-' + datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%dT%H%M%SZ') + '.sqlite')
with sqlite3.connect('file:' + str(source) + '?mode=ro', uri=True) as src, sqlite3.connect(target) as dst:
    src.backup(dst)
    if dst.execute('PRAGMA quick_check').fetchone()[0] != 'ok':
        raise RuntimeError('Backup verification failed: ' + target.name)
target.chmod(0o600)

# Only prune scheduled snapshots; never touch pre-upgrade codesip-before-*.sqlite backups.
snapshots = sorted(
    [item for item in folder.iterdir() if item.is_file() and AUTO_BACKUP.match(item.name)],
    key=lambda item: item.name,
    reverse=True,
)
removed = 0
for old in snapshots[RETENTION:]:
    old.unlink()
    removed += 1

print('CodeSip database backup completed: ' + target.name + f' (pruned={removed})')
