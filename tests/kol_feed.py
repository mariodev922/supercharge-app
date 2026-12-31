"""Read one public news RSS feed. Emit review leads only, never published records."""
from datetime import datetime, timezone
from html import unescape
import json
from pathlib import Path
import re
import runpy
from tempfile import TemporaryDirectory
from urllib.request import Request, urlopen
from xml.etree import ElementTree

collector = runpy.run_path(str(Path(__file__).with_name('collect-kol.py')))
FEED = 'https://solanacompass.com/news/feed.xml'
LIMIT = 2_000_000


def snapshot(data):
    if len(data) > LIMIT or b'<!DOCTYPE' in data:
        raise ValueError('Unexpected feed size or document type')
    items = ElementTree.fromstring(data.decode('utf-8')).findall('./channel/item')
    if not items:
        raise ValueError('Empty or invalid RSS response')
    references = {}
    with TemporaryDirectory() as tmp:
        paths = []
        for i, item in enumerate(items):
            url = item.findtext('link', '').strip()
            if not re.fullmatch(r'https://solanacompass\.com/news/[a-zA-Z0-9_-]+/?', url):
                raise ValueError('Unexpected article URL')
            body = unescape(' '.join(item.itertext()))
            for _, pid in collector['LINK'].findall(body):
                references.setdefault(pid, set()).add(url)
            path = Path(tmp) / f'{i}.rss'
            path.write_text(body, encoding='utf-8')
            paths.append(path)
        leads = collector['collect'](paths)
    for lead in leads:
        pid = lead['post'].rsplit('/', 1)[1]
        del lead['source']
        lead['references'] = sorted(references[pid])
    return dict(feed=FEED, articles=len(items), leads=leads,
                checkedAt=datetime.now(timezone.utc).isoformat())


if __name__ == '__main__':
    with urlopen(Request(FEED, headers={"User-Agent": "SuperchargeRSSReader/1.0 (+https://www.superchargecrypto.com/kol)", "Accept": "application/rss+xml, application/xml"}), timeout=25) as response:
        if response.geturl() != FEED:
            raise ValueError('Unexpected feed redirect')
        result = snapshot(response.read(LIMIT + 1))
    print(json.dumps(result, indent=2))
