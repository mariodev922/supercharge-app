"""Extract public post IDs from authorised local RSS, HTML or JSON exports.
Run python tests/collect-kol.py files... > candidates.json outside the publish tree.
Review attribution, conflicts, post context, mint and market before updating reviewed.json.
No external requests, private account data, or automatic publication.
"""
from pathlib import Path
import re,json,sys,html
root=Path(__file__).resolve().parents[1]
reviewed=json.loads((root/'tests/reviewed.json').read_text())
known={r['id'] for r in reviewed}
handles={h.lower() for s in json.loads((root/'kol-directory.json').read_text()) for h in s['handles']}
handles.update(r['handle'].lower() for r in reviewed)
links=re.compile(r'https?://(?:(?:www|mobile)\.)?(?:twitter|x)\.com/([a-z0-9_]{1,15})/status/(\d{17,20})(?!\d)',re.I)
result={}
for name in sys.argv[1:]:
    blob=html.unescape(Path(name).read_text().replace(r'\/','/'))
    for h,post in links.findall(blob):
        if post not in known and h.lower() in handles:
            result.setdefault(post,{'source':Path(name).name,'post':'https://x.com/'+h+'/status/'+post,'reviewRequired':True})
print(json.dumps(list(result.values()),indent=2))
