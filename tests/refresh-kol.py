"""Refresh missing price checkpoints for reviewed posts."""
import csv, datetime as dt, hashlib, io, json, pathlib, re, tempfile, urllib.error, urllib.parse, urllib.request, zipfile
from concurrent.futures import ThreadPoolExecutor
from math import isfinite
from time import sleep

root = pathlib.Path(__file__).resolve().parents[1]
def get(url):
    for attempt in range(3):
        try:
            return urllib.request.urlopen(url,timeout=25).read()
        except urllib.error.HTTPError as error:
            if attempt == 2 or (error.code != 429 and not 500 <= error.code <= 599):
                raise
            retry_after = error.headers.get('Retry-After', '')
            delay = int(retry_after) if retry_after.isdecimal() else 2**attempt
            if delay > 30:
                raise
            sleep(delay)
        except OSError:
            if attempt==2: raise
            sleep(2**attempt)

def archive_url(key):
    market,day=key
    if not re.fullmatch('[A-Z0-9]+', market): raise ValueError('Invalid market')
    return f'https://data.binance.vision/data/spot/daily/klines/{market}/1m/{market}-1m-{day}.zip'

def archive(key):
    url=archive_url(key)
    try:
        data=get(url)
    except urllib.error.HTTPError as error:
        if error.code != 404:
            raise
        return key,({},url)
    if hashlib.sha256(data).hexdigest()!=get(url+'.CHECKSUM').decode().split()[0]:
        raise ValueError('Checksum mismatch')
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        rows=csv.reader(io.TextIOWrapper(z.open(url.split('/')[-1][:-4]+'.csv')))
        return key,({int(r[0]):float(r[1]) for r in rows if int(r[8])>0},url)

def date_before_listing(t):
    return t < dt.datetime(2025,1,19,8,30,tzinfo=dt.timezone.utc).timestamp()

def dex_url(pool, mint, timestamp):
    address = re.compile(r'[1-9A-HJ-NP-Za-km-z]{32,44}')
    if not address.fullmatch(pool) or not address.fullmatch(mint):
        raise ValueError('Invalid reviewed Solana pool or mint')
    query = urllib.parse.urlencode(dict(
        aggregate=1, before_timestamp=timestamp+59, limit=2,
        currency='usd', token=mint, include_empty_intervals='false',
    ))
    return f'https://api.geckoterminal.com/api/v2/networks/solana/pools/{pool}/ohlcv/minute?{query}'

def dex_point(pool, mint, timestamp):
    url = dex_url(pool, mint, timestamp)
    payload = json.loads(get(url))
    meta = payload['meta']
    if mint not in (meta['base']['address'], meta['quote']['address']):
        raise ValueError(f'Reviewed mint {mint} is absent from pool {pool}')
    for minute, opening, _high, _low, _close, volume in payload['data']['attributes']['ohlcv_list']:
        if minute == timestamp and positive(opening) and positive(volume):
            return dict(price=opening, source=url)
    return None

def positive(value):
    return type(value) in (int, float) and isfinite(value) and value > 0

def audit(records, rows, now, verify=False):
    """Read-only checks. --verify also compares every stored open to its original minute."""
    expected = {r['id']: r for r in records}
    if len(expected) != len(records) or len(rows) != len(records) or set(expected) != {r['id'] for r in rows}:
        raise ValueError('Duplicate or mismatched reviewed IDs')
    jobs = []
    missing = []
    for row in rows:
        pid = row['id']
        ms = (int(pid) >> 22) + 1288834974657
        anchor = (ms // 60000 + 1) * 60
        if (row != dict(expected[pid], ms=ms, anchor=anchor, points=row['points'])
                or not isinstance(row['points'], list) or len(row['points']) != 4):
            raise ValueError(f'{pid}: review or checkpoint mismatch')
        for h, point in zip((0, 1, 24, 168), row['points']):
            t = anchor + h * 3600
            label = f'{pid} +{h}h'
            if point is None:
                missing.append(label)
                continue
            day = dt.datetime.fromtimestamp(t, dt.timezone.utc).date().isoformat()
            key = None if 'pool' in row else (row['market'], day)
            url = archive_url(key) if key else dex_url(row['pool'], row['mint'], t)
            if (t + 60 > now.timestamp() or point['source'] != url or not positive(point['price'])
                    or key and key[0] == 'TRUMPUSDT' and date_before_listing(t)):
                raise ValueError(f'{label}: invalid price, time or source')
            jobs.append((label, key, t, point['price'], row))
    if verify:
        with ThreadPoolExecutor(5) as pool:
            archives = dict(pool.map(archive, sorted({j[1] for j in jobs if j[1]})))
        for label, key, t, price, row in jobs:
            if key:
                actual = archives[key][0].get(t * (1000000 if key[1] >= '2025-01-01' else 1000))
            else:
                actual = (dex_point(row['pool'], row['mint'], t) or {}).get('price')
            if price != actual:
                raise ValueError(f'{label}: source unavailable or price mismatch')
    return dict(posts=len(rows), stored=len(jobs), missing=missing, pricesRechecked=verify)

def build(now=None):
    now = dt.datetime.now(dt.timezone.utc) if now is None else now
    records=json.loads((root/'tests/reviewed.json').read_text())
    output=root/'kol-data.json'
    previous={}
    if output.exists():
        previous={row['id']:row for row in json.loads(output.read_text())}
    keys=set()
    pending_archives=[]
    dex_cache={}
    for r in records:
        r['ms']=(int(r['id'])>>22)+1288834974657
        r['anchor']=(r['ms']//60000+1)*60
        cached=previous.get(r['id'],{})
        same_market=all(cached.get(field)==r.get(field) for field in ('mint','pool','market','anchor'))
        r['points']=list(cached['points']) if same_market else [None]*4
        for index,h in enumerate((0,1,24,168)):
            t=r['anchor']+h*3600
            if r['points'][index] is not None or t+60 > now.timestamp():
                continue
            if 'pool' in r:
                key=(r['pool'],r['mint'],t)
                if key not in dex_cache:
                    dex_cache[key]=dex_point(*key)
                r['points'][index]=dex_cache[key]
                continue
            day=dt.datetime.fromtimestamp(t,dt.timezone.utc).date().isoformat()
            # Daily spot archives cannot contain today's complete UTC session yet.
            if day >= now.date().isoformat() or r['market']=='TRUMPUSDT' and date_before_listing(t):
                continue
            key=(r['market'],day)
            keys.add(key)
            pending_archives.append((r,index,key,t))
    with ThreadPoolExecutor(5) as pool:
        archives=dict(pool.map(archive,sorted(keys)))
    for row,index,key,t in pending_archives:
        quotes,url=archives[key]
        price=quotes.get(t*(1000000 if key[1]>='2025-01-01' else 1000))
        if price and isfinite(price) and price > 0:
            row['points'][index]=dict(price=price,source=url)
    audit(json.loads((root/"tests/reviewed.json").read_text()), records, now)
    result=json.dumps(sorted(records,key=lambda row:-row['ms']),indent=2)+'\n'
    with tempfile.NamedTemporaryFile(mode='w', encoding='utf-8', dir=root, delete=False) as temp:
        temporary=pathlib.Path(temp.name)
        try:
            temp.write(result)
            temp.close()
            temporary.replace(output)
        finally:
            temporary.unlink(missing_ok=True)

if __name__=='__main__':
    import argparse
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--audit', action='store_true', help='Read-only offline coverage and provenance checks')
    parser.add_argument('--verify', action='store_true', help='Read-only historical price comparison with providers')
    args = parser.parse_args()
    if args.audit or args.verify:
        print(json.dumps(audit(json.loads((root/'tests/reviewed.json').read_text()),
                               json.loads((root/'kol-data.json').read_text()),
                               dt.datetime.now(dt.timezone.utc), args.verify), indent=2))
    else:
        build()
