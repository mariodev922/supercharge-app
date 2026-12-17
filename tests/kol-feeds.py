"""Run python tests/kol-feeds.py for a read-only RSS review queue.
Pass downloaded RSS files instead for offline use. Never publishes or saves feed text.
Exit 2 means partial coverage, exit 1 means no usable feeds.
A topic feed can contain unrelated assets. Check each post individually.
"""
import html
import json
from pathlib import Path
import runpy
import sys
import subprocess
from urllib.parse import urlsplit
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[1]
collector = runpy.run_path(str(ROOT/'tests/collect-kol.py'))
LINK = collector['LINK']
FEEDS = ('https://dailyhodl.com/tag/solana/feed/',
         'https://www.newsbtc.com/tag/solana/feed/',
         'https://bitcoinist.com/tag/solana/feed/')
LIMIT = 2_000_000


def links(data):
    if len(data) > LIMIT or b'<!DOCTYPE' in data.upper() or b'\0' in data:
        raise ValueError('Unsupported RSS data')
    root = ET.fromstring(data)
    if root.find('channel') is None:
        raise ValueError('Expected RSS channel')
    for item in root.findall('./channel/item'):
        source = (item.findtext('link') or '').strip()
        url = urlsplit(source)
        if url.scheme != 'https' or not url.hostname or url.username is not None:
            continue
        for field in ('description', '{http://purl.org/rss/1.0/modules/content/}encoded'):
            for name, pid in LINK.findall(html.unescape(item.findtext(field) or '')):
                yield name.lower(), pid, source


def queue(batches):
    reviewed = json.loads((ROOT/'tests/reviewed.json').read_text())
    known = collector['processed_ids'](reviewed)
    directory = json.loads((ROOT/'kol-directory.json').read_text())
    handles = {h.lower() for d in directory for h in d['handles']}
    handles.update(r['handle'].lower() for r in reviewed)
    by_id = {}
    for batch in batches:
        for handle, pid, source in batch:
            if pid not in known:
                by_id.setdefault(pid, {}).setdefault(handle, set()).add(source)
    for pid in sorted(by_id, key=int, reverse=True):
        if len(by_id[pid]) != 1:
            continue
        handle, sources = next(iter(by_id[pid].items()))
        yield dict(post=f'https://x.com/{handle}/status/{pid}', articles=sorted(sources),
                   inDirectory=handle in handles, reviewRequired=True)


def read_page(path, offline):
    if offline:
        with open(path, 'rb') as stream:
            return stream.read(LIMIT+1)
    return subprocess.check_output(['curl','-q','-fsSL','--proto','=https',
        '--max-time','20','--max-filesize',str(LIMIT),path])


def main(paths):
    sources = paths or FEEDS
    batches = []
    for source in sources:
        try:
            # Buffer a whole source before merging to discard partial parses.
            batches.append(list(links(read_page(source, bool(paths)))))
        except (OSError, subprocess.CalledProcessError, ValueError, ET.ParseError, LookupError) as exc:
            print(f'Skipped {source}: {type(exc).__name__}', file=sys.stderr)
    print(f'Feeds read: {len(batches)}/{len(sources)}', file=sys.stderr)
    if not batches:
        return 1
    print(json.dumps(list(queue(batches)), indent=2))
    return 0 if len(batches) == len(sources) else 2


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
