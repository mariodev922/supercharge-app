"""Run manually after editorial checks of author, post, chain, mint and Binance listing."""
import csv, datetime as dt, hashlib, io, json, pathlib, urllib.request, zipfile
from functools import lru_cache

root = pathlib.Path(__file__).resolve().parents[1]
market = 'TRUMPUSDT'
mint = '6p6xgHyF7AeE6TZkSmFsko444wqoP15icUSqi2jfGiPN'
listing = '2025-01-19T08:30:00'
posts = [
 ('GetTrumpMemes','1915079910357402015','Dinner promotion for top token holders','https://www.hsgac.senate.gov/wp-content/uploads/2025-05-06-Letter-from-Sen.-Richard-Blumenthal-to-Fight-Fight-Fight.pdf#page=2'),
 ('realDonaldTrump','1880446012168249386','Official token launch promotion','https://www.banking.senate.gov/wp-content/uploads/media/doc/warren_blumenthal_letter_to_sec_re_trump_memecoin.pdf')
]

@lru_cache(None)
def archive(day):
    url = f'https://data.binance.vision/data/spot/daily/klines/{market}/1m/{market}-1m-{day}.zip'
    data = urllib.request.urlopen(url, timeout=35).read()
    digest = urllib.request.urlopen(url+'.CHECKSUM',timeout=35).read().decode().split()[0]
    if hashlib.sha256(data).hexdigest()!=digest:
        raise ValueError('Checksum mismatch')
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        rows = csv.reader(io.TextIOWrapper(z.open(url.split('/')[-1][:-4]+'.csv')))
        return {int(r[0]):float(r[1]) for r in rows if int(r[8])>0},url

def build():
    result=[]
    for handle,post,title,reference in posts:
        ms=(int(post)>>22)+1288834974657
        anchor=(ms//60000+1)*60
        points=[]
        for h in (0,1,24,168):
            t=anchor+h*3600
            date=dt.datetime.fromtimestamp(t,dt.timezone.utc)
            if date.isoformat() < listing:
                points.append(None)
                continue
            prices,url=archive(date.date())
            points.append(dict(price=prices[t*1000000],source=url))
        result.append(dict(handle=handle,id=post,title=title,reference=reference,kind='Issuer-linked',mint=mint,market=market,ms=ms,anchor=anchor,points=points))
    (root/'kol-data.json').write_text(json.dumps(result,indent=2)+'\n')

if __name__=='__main__':
    build()
