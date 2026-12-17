"""Build a review queue from authorised public RSS, HTML or JSON exports.

Run python tests/collect-kol.py files-or-directories... > candidates.json outside the publish tree.
For X API search exports request expansions=author_id, user.fields=protected,withheld
and tweet.fields=author_id,referenced_tweets,withheld. Save each response page
as a separate JSON file. Review attribution, conflicts, context, mint and market
before adding a candidate to reviewed.json.
Use --triage for review hints from original public API post text. These
are literal matches only. No raw text or wallet attribution is exported.
"""
import html
import json
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parents[1]
HANDLE = re.compile(r'[a-z0-9_]{1,15}', re.I | re.ASCII)
POST_ID = re.compile(r'[0-9]{17,20}')
LINK = re.compile(
    r'https?://(?:(?:www|mobile)\.)?(?:twitter|x)\.com/'
    r'([a-z0-9_]{1,15})/status/([0-9]{17,20})(?![0-9])',
    re.I | re.ASCII,
)


def public_api_posts(payload, blocked, hints):
    includes = payload.get('includes')
    if not isinstance(includes, dict) or not isinstance(includes.get('users'), list):
        includes = {"users": []}
    users = {}
    for user in includes['users']:
        if not isinstance(user, dict) or not isinstance(user.get('id'), str):
            continue
        uid, name = user['id'], user.get('username')
        if not uid or not isinstance(name, str) or not HANDLE.fullmatch(name) or (
            user.get('protected') is not False or user.get('withheld')
        ):
            users[uid] = None
        elif uid not in users:
            users[uid] = name
        elif (users[uid] or '').lower() != name.lower():
            users[uid] = None

    data = payload.get('data')
    if isinstance(data, dict):
        data = [data]
    for post in data if isinstance(data, list) else []:
        if not isinstance(post, dict):
            continue
        post_id = post.get('id')
        if not isinstance(post_id, str) or not POST_ID.fullmatch(post_id):
            continue
        uid = post.get('author_id')
        handle = users.get(uid) if isinstance(uid, str) else None
        refs = post.get('referenced_tweets', [])
        if not handle or post.get('withheld') or not isinstance(refs, list) or any(
            not isinstance(ref, dict) or ref.get('type') not in ('quoted', 'replied_to')
            for ref in refs
        ):
            blocked.add(post_id)
            continue
        if hints is not None and isinstance(post.get('text'), str):
            # Never infer a promotion or mint from linked content or a ticker.
            body = re.sub(r'https?://\S+', '', post['text'], flags=re.I)
            tags = re.findall(r'(?<!\w)\$([A-Za-z][A-Za-z0-9]{0,14})(?!\w)', body)
            hints.setdefault(post_id, set()).update(tag.upper() for tag in tags)
        yield handle, post_id


def exported_posts(blob, blocked=None, hints=None):
    if blocked is None:
        blocked = set()
    try:
        payload = json.loads(blob)
    except json.JSONDecodeError:
        payload = None
    data = payload.get('data') if isinstance(payload, dict) else None
    rows = data if isinstance(data, list) else [data]
    if isinstance(payload, dict) and ('includes' in payload or (
        'data' in payload and ('meta' in payload or any(
            isinstance(row, dict) and ('author_id' in row or 'text' in row)
            for row in rows
        ))
    )):
        # Structured X pages use author metadata only, including when no public author matches.
        yield from public_api_posts(payload, blocked, hints)
        return
    yield from LINK.findall(html.unescape(blob.replace(r'\/', '/')))


def processed_ids(reviewed):
    # Apply editorial decisions to exact posts only, never entire accounts.
    exclusions = json.loads((ROOT/'tests/kol-exclusions.json').read_text())
    if not isinstance(exclusions, dict) or any(
        not POST_ID.fullmatch(pid) or not isinstance(reason, str) or not reason.strip()
        for pid, reason in exclusions.items()
    ):
        raise ValueError('Invalid KOL exclusion list')
    known = {row['id'] for row in reviewed}
    if known.intersection(exclusions):
        raise ValueError('Resolve conflicting review decisions before collection')
    return known.union(exclusions)


def collect(paths, triage=False):
    blocked = set()
    hints = {} if triage else None
    reviewed = json.loads((ROOT/'tests/reviewed.json').read_text())
    known = processed_ids(reviewed)
    directory = json.loads((ROOT/'kol-directory.json').read_text())
    handles = {handle.lower() for source in directory for handle in source['handles']}
    handles.update(row['handle'].lower() for row in reviewed)
    candidates = {}
    authors = {}
    for path in paths:
        for handle, post_id in exported_posts(path.read_text(encoding='utf-8-sig'), blocked, hints):
            authors.setdefault(post_id,set()).add(handle.lower())
            if post_id not in known and handle.lower() in handles and POST_ID.fullmatch(post_id):
                candidates.setdefault(post_id, {
                    'source': path.name, 'post': f'https://x.com/{handle}/status/{post_id}',
                    'reviewRequired': True,
                })
    # A URL is a lead only. Suppress conflicting author assignments even
    # when one of the two handles is outside the tracked directory.
    queue = []
    for pid, candidate in candidates.items():
        if pid in blocked or len(authors[pid]) != 1:
            continue
        if triage:
            candidate['cashtags'] = sorted(hints.get(pid, ()))
        queue.append(candidate)
    if triage:
        queue.sort(key=lambda row: (not row['cashtags'], -int(row['post'].rsplit('/', 1)[1])))
    return queue


if __name__ == '__main__':
    import argparse
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--triage", action="store_true")
    parser.add_argument("paths", nargs="*")
    args = parser.parse_args()
    def inputs():
        for path in map(Path, args.paths):
            if path.is_dir():
                for item in sorted(path.rglob('*')):
                    if item.is_file() and not item.is_symlink() and item.suffix.lower() in {'.json','.rss','.xml','.html','.htm'}:
                        yield item
            else:
                yield path
    print(json.dumps(collect(inputs(), args.triage), indent=2))
