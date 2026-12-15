"""Rebuild after reviewing posts, conflicts, mints and spot market mappings."""
import csv, datetime as dt, hashlib, io, json, pathlib, urllib.request, zipfile
from concurrent.futures import ThreadPoolExecutor
from time import sleep

root = pathlib.Path(__file__).resolve().parents[1]
def get(url):
    for attempt in range(3):
        try:
            return urllib.request.urlopen(url,timeout=25).read()
        except OSError:
            if attempt==2: raise
            sleep(2**attempt)

def archive(key):
    market,day=key
    url=f'https://data.binance.vision/data/spot/daily/klines/{market}/1m/{market}-1m-{day}.zip'
    data=get(url)
    if hashlib.sha256(data).hexdigest()!=get(url+'.CHECKSUM').decode().split()[0]:
        raise ValueError('Checksum mismatch')
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        rows=csv.reader(io.TextIOWrapper(z.open(url.split('/')[-1][:-4]+'.csv')))
        return key,({int(r[0]):float(r[1]) for r in rows if int(r[8])>0},url)

def date_before_listing(t):
    return t < dt.datetime(2025,1,19,8,30,tzinfo=dt.timezone.utc).timestamp()

def build():
    records=json.loads((root/'tests/reviewed.json').read_text())
    keys=set()
    for r in records:
        r['ms']=(int(r['id'])>>22)+1288834974657
        r['anchor']=(r['ms']//60000+1)*60
        r['points']=[]
        for h in (0,1,24,168):
            t=r['anchor']+h*3600
            day=dt.datetime.fromtimestamp(t,dt.timezone.utc).date().isoformat()
            if r['market']=='TRUMPUSDT' and date_before_listing(t):
                r['points'].append(None)
                continue
            key=(r['market'],day)
            keys.add(key)
            r['points'].append((key,t))
    with ThreadPoolExecutor(5) as pool:
        archives=dict(pool.map(archive,sorted(keys)))
    for r in records:
        for i,p in enumerate(r['points']):
            if p:
                key,t=p
                quotes,url=archives[key]
                price=quotes[t*(1000000 if key[1]>='2025-01-01' else 1000)]
                r['points'][i]=dict(price=price,source=url)
    (root/'kol-data.json').write_text(json.dumps(sorted(records,key=lambda r:-r['ms']),indent=2)+'\n')

if __name__=='__main__':
    build()
