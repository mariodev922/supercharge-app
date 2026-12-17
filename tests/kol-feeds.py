"""Run python tests/kol-feeds.py for a read-only RSS review queue.
Pass downloaded RSS files instead for offline use. Never publishes or saves feed text.
Exit 2 means partial coverage, exit 1 means no usable feeds.
Use --state /private/path/leads.sqlite outside the checkout for incremental review.
Default output with state is counts only. Use --show locally to inspect pending links.
A topic feed can contain unrelated assets. Check each post individually.
"""
import argparse
import os
import sqlite3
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


def incremental(path, batches, show):
    path = Path(path).resolve()
    if path.is_relative_to(ROOT):
        raise ValueError('Keep the review database outside the repository')
    reviewed = json.loads((ROOT/'tests/reviewed.json').read_text())
    known = collector['processed_ids'](reviewed)
    os.umask(0o077)
    if path.exists() and (path.stat().st_mode & 0o077 or path.stat().st_nlink != 1):
        raise ValueError('Review database must be a private file')
    with sqlite3.connect(path) as db:
        db.execute('BEGIN IMMEDIATE')
        db.execute('CREATE TABLE IF NOT EXISTS leads (pid TEXT, handle TEXT, article TEXT, PRIMARY KEY(pid,handle,article))')
        db.executemany('DELETE FROM leads WHERE pid=?', [(pid,) for pid in known])
        def snapshot():
            return {r['post']: r for r in queue([db.execute('SELECT handle,pid,article FROM leads')])}
        before = snapshot()
        db.executemany('INSERT OR IGNORE INTO leads VALUES (?,?,?)',
                       ((pid, handle, article) for batch in batches
                        for handle, pid, article in batch if pid not in known))
        after = snapshot()
        result = dict(new=len(after.keys()-before.keys()),
                      updated=sum(after[k]!=before[k] for k in after.keys() & before.keys()),
                      pending=len(after),
                      conflicts=db.execute('SELECT count(*) FROM (SELECT pid FROM leads GROUP BY pid HAVING count(DISTINCT handle)>1)').fetchone()[0])
        if show:
            result['review'] = list(after.values())
        return result


def main(paths, state=None, show=False):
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
    print(json.dumps(incremental(state, batches, show) if state else list(queue(batches)), indent=2))
    return 0 if len(batches) == len(sources) else 2


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--state')
    parser.add_argument('--show', action='store_true')
    parser.add_argument('paths', nargs='*')
    args = parser.parse_args()
    sys.exit(main(args.paths, args.state, args.show))
