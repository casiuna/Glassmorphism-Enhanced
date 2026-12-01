#!/usr/bin/env python3
"""Build the four native release assets locally. No publishing or server access."""
import gzip
import hashlib
import io
import json
import re
import shutil
import subprocess
import sys
import tarfile
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'test-results/release'
VERSION = re.compile(r'[0-9]+\.[0-9]+\.[0-9]+')
FORBIDDEN = re.compile(rb'trial[-._ ]node|single[-._ ]node|trial[-._ ]scope|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}', re.I)
TRAFFIC = ('komari-plugin.json', 'script.js', 'counter.cjs')


def identity(meta, short=None):
    assert VERSION.fullmatch(meta['version']) and (short is None or meta['short'] == short)
    assert not FORBIDDEN.search(json.dumps(meta).encode()), 'unexpected node-specific manifest'
    return meta['version']


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    def git(*args):
        return subprocess.check_output(['git', *args], cwd=ROOT, text=True).strip()
    head, short = git('rev-parse', 'HEAD'), git('rev-parse', '--short', 'HEAD')
    dirty = bool(git('status', '--porcelain=v1'))
    subprocess.run([sys.executable, str(ROOT / 'scripts/package-route.py')], cwd=ROOT, check=True, stdout=subprocess.DEVNULL)
    source = ROOT / f'komari-theme-Glassmorphism-build-{short}.zip'
    with zipfile.ZipFile(source) as z:
        meta = json.loads(z.read('komari-theme.json'))
        assert meta == json.loads((ROOT / 'komari-theme.json').read_text()) and meta['name'] == 'Glassmorphism Enhanced'
        version = identity(meta, 'Enhanced')
        build = json.loads(z.read('dist/BUILD.json'))
        assert (build['version'], build['commit'], build['dirty']) == (version, head, dirty)
        dist = {p.relative_to(ROOT).as_posix(): p for p in (ROOT / 'dist').rglob('*') if p.is_file()}
        assert set(dist) == {n for n in z.namelist() if n.startswith('dist/') and not n.endswith('/')}
        assert z.testzip() is None
        for name, file in dist.items():
            data = z.read(name)
            assert data == file.read_bytes(), name
            if name.endswith(('.js', '.html')):
                assert b'trial-scope' not in data, name
    assets = {'theme': OUT / f'Glassmorphism-Enhanced-v{version}.zip'}
    shutil.copyfile(source, assets['theme'])
    for kind, folder, stem, manifest, short_id, extension in [
        ('route', 'enhanced-route-probe', 'enhanced-route-probe', 'komari-plugin.json', 'enhanced-route-probe', 'zip'),
        ('helper', 'helper', 'enhanced-route-helper', 'helper-version.json', None, 'tar.gz'),
        ('traffic', 'enhanced-traffic-cycle', 'enhanced-traffic-cycle', 'komari-plugin.json', 'enhanced-traffic-cycle', 'zip'),
    ]:
        directory = ROOT / 'companion' / folder
        meta = json.loads((directory / manifest).read_text())
        v = identity(meta, short_id)
        archive = OUT / f'{stem}-{v}.{extension}'
        if kind == 'traffic':
            with zipfile.ZipFile(archive, 'w', zipfile.ZIP_DEFLATED) as z:
                for name in TRAFFIC:
                    data = (directory / name).read_bytes()
                    assert not FORBIDDEN.search(data), name
                    info = zipfile.ZipInfo(name, (2026, 1, 1, 0, 0, 0))
                    info.external_attr = 0o100644 << 16
                    info.compress_type = zipfile.ZIP_DEFLATED
                    z.writestr(info, data)
        if extension == 'zip':
            with zipfile.ZipFile(archive) as z:
                assert z.testzip() is None and json.loads(z.read(manifest)) == meta
                assert not any(FORBIDDEN.search(n.encode()) for n in z.namelist())
                if kind == 'traffic':
                    assert set(z.namelist()) == set(TRAFFIC)
        else:
            with tarfile.open(archive) as tar:
                member = tar.extractfile(f'{stem}-{v}/{manifest}')
                assert member is not None and json.load(member) == meta
                assert not any(FORBIDDEN.search(n.encode()) for n in tar.getnames())
        assets[kind] = archive
    records = {kind: {'file': p.name, 'sha256': hashlib.sha256(p.read_bytes()).hexdigest(), 'bytes': p.stat().st_size} for kind, p in assets.items()}
    report = {'version': version, 'komari': '1.6.0', 'commit': head, 'dirty': dirty, 'published': False, 'artifacts': records}

    # Keep one public .zip for Komari's theme-market fallback.
    companion = OUT / f'Glassmorphism-Enhanced-Components-v{version}.tar.gz'
    files = {p.name: p.read_bytes() for key, p in assets.items() if key != 'theme'}
    files['SHA256SUMS'] = ''.join(f'{hashlib.sha256(data).hexdigest()}  {name}\n' for name, data in sorted(files.items())).encode()
    with companion.open('wb') as stream, gzip.GzipFile(filename='', mode='wb', fileobj=stream, mtime=0) as wrapped, tarfile.open(fileobj=wrapped, mode='w') as tar:
        for name, data in sorted(files.items()):
            info = tarfile.TarInfo(name)
            info.mode = 0o644
            info.size = len(data)
            tar.addfile(info, io.BytesIO(data))
    with tarfile.open(companion) as tar:
        assert sorted(tar.getnames()) == sorted(files)
        for name, data in files.items():
            member = tar.extractfile(name)
            assert member is not None and member.read() == data
    report['companionBundle'] = {'file': companion.name, 'sha256': hashlib.sha256(companion.read_bytes()).hexdigest(), 'bytes': companion.stat().st_size}
    public_assets = [records['theme'], report['companionBundle']]
    (OUT / 'SHA256SUMS-native').write_text(''.join(f"{row['sha256']}  {row['file']}\n" for row in public_assets))
    (OUT / 'native-artifacts.json').write_text(json.dumps(report, indent=2) + '\n')
    print(json.dumps(report, indent=2))


if __name__ == '__main__':
    main()
