"""Run python tests/kol-feeds.py for a read-only RSS review queue.
Pass downloaded RSS files instead for offline use. Never publishes or saves feed text.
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
LINK = runpy.run_path(str(ROOT/'tests/collect-kol.py'))['LINK']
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


def queue(pages):
    reviewed = json.loads((ROOT/'tests/reviewed.json').read_text())
    known = {r['id'] for r in reviewed}
    directory = json.loads((ROOT/'kol-directory.json').read_text())
    handles = {h.lower() for d in directory for h in d['handles']}
    handles.update(r['handle'].lower() for r in reviewed)
    by_id = {}
    for page in pages:
        for handle, pid, source in links(page):
            if pid not in known:
                by_id.setdefault(pid, {}).setdefault(handle, set()).add(source)
    for pid in sorted(by_id, key=int, reverse=True):
        if len(by_id[pid]) != 1:
            continue
        handle, sources = next(iter(by_id[pid].items()))
        yield dict(post=f'https://x.com/{handle}/status/{pid}', articles=sorted(sources),
                   inDirectory=handle in handles, reviewRequired=True)


def pages(paths):
    for path in paths or FEEDS:
        if paths:
            with open(path,'rb') as stream:
                yield stream.read(LIMIT+1)
        else:
            yield subprocess.check_output(['curl','-q','-fsSL','--proto','=https',
                '--max-time','20','--max-filesize',str(LIMIT),path])


if __name__ == '__main__':
    print(json.dumps(list(queue(pages(sys.argv[1:]))), indent=2))
