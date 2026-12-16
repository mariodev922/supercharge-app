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

def archive(key):
    market,day=key
    url=f'https://data.binance.vision/data/spot/daily/klines/{market}/1m/{market}-1m-{day}.zip'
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

def dex_point(pool, mint, timestamp):
    address = re.compile(r'[1-9A-HJ-NP-Za-km-z]{32,44}')
    if not address.fullmatch(pool) or not address.fullmatch(mint):
        raise ValueError('Invalid reviewed Solana pool or mint')
    query = urllib.parse.urlencode(dict(
        aggregate=1, before_timestamp=timestamp+59, limit=2,
        currency='usd', token=mint, include_empty_intervals='false',
    ))
    url = f'https://api.geckoterminal.com/api/v2/networks/solana/pools/{pool}/ohlcv/minute?{query}'
    payload = json.loads(get(url))
    meta = payload['meta']
    if mint not in (meta['base']['address'], meta['quote']['address']):
        raise ValueError(f'Reviewed mint {mint} is absent from pool {pool}')
    for minute, opening, _high, _low, _close, volume in payload['data']['attributes']['ohlcv_list']:
        if minute == timestamp and isfinite(opening) and opening > 0 and volume > 0:
            return dict(price=opening, source=url)
    return None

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
    build()
