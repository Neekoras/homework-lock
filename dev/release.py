"""Build from Git blobs, never from a potentially dirty directory."""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess
import tempfile
import zipfile


def git(*args):
    return subprocess.check_output(['git', *args])


def build(out, qa):
    revision = git('rev-parse', 'HEAD').decode().strip()
    roots = ['manifest.json', 'src', 'icons', 'fonts']
    if git('status', '--porcelain', '--', *roots):
        raise SystemExit('Uncommitted runtime files: build from a clean revision')
    files = {}
    for entry in git('ls-tree', '-rz', revision, '--', *roots).split(b'\0'):
        if not entry:
            continue
        meta, name = entry.decode().split('\t', 1)
        mode, kind, oid = meta.split()
        if mode != '100644' or kind != 'blob' or '..' in Path(name).parts:
            raise SystemExit(f'Unexpected runtime entry: {name}')
        files[name] = git('cat-file', 'blob', oid)

    manifest = json.loads(files['manifest.json'])
    version = manifest['version']
    if manifest['manifest_version'] != 3 or version != json.loads(Path('package.json').read_bytes())['version']:
        raise SystemExit('Expected MV3 and matching package version')
    required = [manifest['background']['service_worker'], manifest['action']['default_popup'],
                manifest['options_ui']['page'], *manifest['icons'].values()]
    for group in manifest['web_accessible_resources']:
        required.extend(group['resources'])
    if set(required) - files.keys():
        raise SystemExit(f'Missing resources: {set(required) - files.keys()}')

    # Stored entries avoid platform-specific compression differences. ZipInfo
    # defaults to 1980-01-01, independent of checkout time and timezone.
    out.mkdir(parents=True, exist_ok=True)
    archive = out / f'Homework-Lock-{version}.zip'
    with tempfile.TemporaryDirectory(dir=out) as tmp:
        candidate = Path(tmp) / archive.name
        with zipfile.ZipFile(candidate, 'w') as z:
            for name in sorted(files):
                info = zipfile.ZipInfo(name)
                info.create_system = 3
                info.external_attr = 0o100644 << 16
                z.writestr(info, files[name])
        with zipfile.ZipFile(candidate) as z:
            if z.namelist() != sorted(files) or any(z.read(k) != v for k, v in files.items()):
                raise SystemExit('Archive differs from source')
            if qa:
                ext = Path(tmp) / 'extension'
                z.extractall(ext)
                subprocess.run(['node', 'dev/release-qa.mjs', ext, tmp], check=True)
                for name in ('dashboard.png', 'focus.png', 'blocked.png'):
                    (Path(tmp) / name).replace(out / name)
        digest = hashlib.sha256(candidate.read_bytes()).hexdigest()
        candidate.replace(archive)
    print(f'{revision}: {len(files)} files\n{digest}  {archive}')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--qa', action='store_true')
    parser.add_argument('--out', type=Path, default=Path('dist'))
    args = parser.parse_args()
    build(args.out.resolve(), args.qa)
