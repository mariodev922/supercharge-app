"""Build a review queue from authorised public RSS, HTML or JSON exports.

Run python tests/collect-kol.py files-or-directories... > candidates.json outside the publish tree.
For X API search exports request expansions=author_id, user.fields=protected
and tweet.fields=author_id,referenced_tweets,withheld. Save each response page
as a separate JSON file. Review attribution, conflicts, context, mint and market
before adding a candidate to reviewed.json.
"""
import html
import json
from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parents[1]
HANDLE = re.compile(r'[a-z0-9_]{1,15}', re.I | re.ASCII)
POST_ID = re.compile(r'[0-9]{17,20}')
LINK = re.compile(
    r'https?://(?:(?:www|mobile)\.)?(?:twitter|x)\.com/'
    r'([a-z0-9_]{1,15})/status/([0-9]{17,20})(?![0-9])',
    re.I | re.ASCII,
)


def public_api_posts(payload):
    users = {
        user['id']: user['username']
        for user in payload.get('includes', {}).get('users', [])
        if user.get('protected') is False and isinstance(user.get('id'), str)
        and isinstance(user.get('username'), str)
    }
    for post in payload.get('data') or []:
        handle = users.get(post.get('author_id'))
        post_id = post.get('id')
        if not handle or not HANDLE.fullmatch(handle) or not isinstance(post_id, str):
            continue
        if post.get('withheld') or any(
            reference.get('type') == 'retweeted'
            for reference in post.get('referenced_tweets', [])
        ):
            continue
        yield handle, post_id


def exported_posts(blob):
    try:
        payload = json.loads(blob)
    except json.JSONDecodeError:
        payload = None
    if isinstance(payload, dict) and ('includes' in payload or ('data' in payload and 'meta' in payload)):
        # Structured X pages use author metadata only, including when no public author matches.
        yield from public_api_posts(payload)
        return
    yield from LINK.findall(html.unescape(blob.replace(r'\/', '/')))


def collect(paths):
    reviewed = json.loads((ROOT/'tests/reviewed.json').read_text())
    known = {row['id'] for row in reviewed}
    directory = json.loads((ROOT/'kol-directory.json').read_text())
    handles = {handle.lower() for source in directory for handle in source['handles']}
    handles.update(row['handle'].lower() for row in reviewed)
    candidates = {}
    authors = {}
    for path in paths:
        for handle, post_id in exported_posts(path.read_text(encoding='utf-8-sig')):
            authors.setdefault(post_id,set()).add(handle.lower())
            if post_id not in known and handle.lower() in handles and POST_ID.fullmatch(post_id):
                candidates.setdefault(post_id, {
                    'source': path.name, 'post': f'https://x.com/{handle}/status/{post_id}',
                    'reviewRequired': True,
                })
    # A URL is a lead only. Suppress conflicting author assignments even
    # when one of the two handles is outside the tracked directory.
    return [candidate for pid,candidate in candidates.items() if len(authors[pid])==1]


if __name__ == '__main__':
    def inputs():
        for path in map(Path, sys.argv[1:]):
            if path.is_dir():
                for item in sorted(path.rglob('*')):
                    if item.is_file() and not item.is_symlink() and item.suffix.lower() in {'.json','.rss','.xml','.html','.htm'}:
                        yield item
            else:
                yield path
    print(json.dumps(collect(inputs()), indent=2))
