import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {change,ranks,checkpointStatus,searchHandle} from '../kol-model.mjs'
const rows=JSON.parse(readFileSync(new URL('../kol-data.json',import.meta.url)))
test('post times and exact price windows',()=>{
 for(const r of rows){
 assert.equal(Number(BigInt(r.id)>>22n)+1288834974657,r.ms)
 assert.equal(Math.floor(r.ms/60000)*60+60,r.anchor)
 r.points.forEach((p,i)=>{if(p)assert.ok(p.price>0&&(r.pool ? Number(new URL(p.source).searchParams.get('before_timestamp'))===r.anchor+[0,3600,86400,604800][i]+59 : p.source.endsWith(new Date((r.anchor+[0,3600,86400,604800][i])*1000).toISOString().slice(0,10)+'.zip')))})
 }
 const sample=rows.find(r=>r.id==='1915079910357402015')
 assert.deepEqual([1,2,3].map(i=>change(sample,i).toFixed(2)),['-1.38','-6.66','-3.60'])
 assert.equal(change(rows.find(r=>r.id==='1880446012168249386'),3),null)
})
test('synthetic units only • earliest per mint, issuer exclusion, median and threshold',()=>{
 const fixture=[1,2,3,4].map(i=>({handle:'test',kind:'Independent',ms:i,mint:i,id:i,reference:true,points:[{price:2},null,{price:i}]}))
 assert.deepEqual(ranks([...fixture,...fixture,{...fixture[0],ms:10,points:[] }]),[{handle:'test',posts:fixture,score:25,n:4,wins:2,rate:50,mean:25}])
 fixture[0].positionDisclosure='position-disclosed'
 assert.equal(ranks(fixture)[0].n,3)
 delete fixture[0].positionDisclosure
 fixture[1].kind='Issuer-linked'
 fixture[2].points=[]
 assert.deepEqual(ranks([...fixture,{...fixture[2],id:99,ms:20,points:[{price:2},null,{price:9}]}]),[])
})
import {summary,repeats} from '../kol-model.mjs'
test('outcomes exclude missing quotes, count flat moves and separate mints',()=>{
 const sample=[1,1,2,4,null].map((price,id)=>({id,points:[{price:2},null,{price}],handle:'example',mint:'a',market:'A'}))
 assert.deepEqual(summary(sample,2),{n:4,wins:1,rate:25,mean:0})
 assert.equal(summary(sample,1).mean,null)
 assert.deepEqual(repeats(sample),[{handle:'example',market:'A',total:4,negative:2}])
 sample[0].mint='b'
 assert.deepEqual(repeats([...sample,sample[1]]),[])
})
test('review trail, directory and unique posts',()=>{
 const list=JSON.parse(readFileSync(new URL('../kol-directory.json',import.meta.url)))
 const accounts=list.flatMap(x=>x.handles.map(v=>v.toLowerCase()))
 assert.ok(new Set(accounts).size>=50)
 const records=JSON.parse(readFileSync(new URL('./reviewed.json',import.meta.url)))
 assert.equal(new Set(rows.map(r=>r.id)).size,records.length)
 for(const item of records){
 const match=rows.find(r=>r.id===item.id)
 for(const key of Object.keys(item))assert.deepEqual(match[key],item[key])
 assert.match(item.handle,/^[a-z0-9_]{1,15}$/i)
 assert.ok(item.reference.startsWith('https://'))
 assert.ok(match.points.every(p=>!p||(item.pool ? new URL(p.source).pathname === '/api/v2/networks/solana/pools/'+item.pool+'/ohlcv/minute' && new URL(p.source).searchParams.get('token') === item.mint : p.source.includes('/'+item.market+'/1m/'))))
 }
})
import {verifiedWallet} from '../kol-model.mjs'
import {generateKeyPairSync,sign} from 'node:crypto'
test('wallet proof binds both the author and the actual public key',async()=>{
 const {privateKey,publicKey}=generateKeyPairSync('ed25519')
 const bytes=publicKey.export({format:'der',type:'spki'}).subarray(-32)
 let n=BigInt('0x'+bytes.toString('hex')),address=''
 while(n){
   address='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'[Number(n%58n)]+address
   n/=58n
 }
 for(const b of bytes){if(b)break;address='1'+address}
 const message='SUPERCHARGE wallet disclosure for @example on Solana: '+address
 const proof={verified:true,proof:'https://x.com/example/status/1000000000000000000',address,signature:sign(null,Buffer.from(message),privateKey).toString('base64')}
 assert.equal(await verifiedWallet('example',proof),true)
 assert.equal(await verifiedWallet('other',proof),false)
 assert.equal(await verifiedWallet('example',{...proof,signature:'bad'}),false)
 assert.equal(await verifiedWallet('example',{...proof,verified:false}),false)
})

test('future checkpoints are pending and elapsed gaps are unavailable',()=>{
 const row={anchor:1000,points:[{price:2},null,null,null]}
 assert.equal(checkpointStatus(row,0,2000000),'priced')
 assert.equal(checkpointStatus(row,1,4659999),'pending')
 assert.equal(checkpointStatus(row,1,4660000),'unavailable')
 assert.equal(checkpointStatus(row,3,4660000),'pending')
 assert.equal(change(row,3),null)
})

test('KOL search reads pasted profile and post links',()=>{
 assert.equal(searchHandle(' @AltcoinSherpa '),'AltcoinSherpa')
 assert.equal(searchHandle('https://x.com/AltcoinSherpa?s=21'),'AltcoinSherpa')
 assert.equal(searchHandle('https://mobile.twitter.com/Bluntz_Capital/status/2033667406972039447?s=46'),'Bluntz_Capital')
 for(const input of ['https://x.com.example.net/Bluntz_Capital','https://user@x.com/mert','https://x.com/i/status/2033667406972039447','https://x.com/mert/status/no-id','@invalid-name']){
   assert.equal(searchHandle(input),null)
 }
})

import {matchingTokens} from '../kol-model.mjs'
test('token lookup groups repeated posts by case-sensitive mint and keeps ticker collisions separate',()=>{
 const first={market:'BONKUSDT',mint:'Abc'}
 const other={market:'BONK / SOL',mint:'abc'}
 const sample=[first,other,first]
 assert.deepEqual(matchingTokens(sample,'$bonk'),[first,other])
 assert.deepEqual(matchingTokens(sample,'Abc'),[first])
 assert.deepEqual(matchingTokens(sample,'@BONK'),[])
})

import {watchChanges,watchSnapshot,postLookup} from '../kol-model.mjs'
test('post URLs keep exact IDs and require a supported host',()=>{
 const id=rows[0].id
 assert.deepEqual(postLookup('https://x.com/abc/status/'+id+'?s=20'),{handle:'abc',id})
 for(const v of ['abc','https://x.com/abc','https://example.org/abc/status/'+id])assert.equal(postLookup(v),null)
})
test('watch migrations, unread posts and newly measured returns',()=>{
 const row=rows.find(r=>r.points.every(Boolean))
 const partial={...row,points:[...row.points.slice(0,2),null,null]}
 assert.deepEqual(watchChanges([row],[row.id]),[])
 assert.deepEqual(watchChanges([row],watchSnapshot([partial])),[{id:row.id,fresh:false,windows:[2,3]}])
 assert.deepEqual(watchChanges([row,row],watchSnapshot([])),[{id:row.id,fresh:true,windows:[]}])
 assert.deepEqual(watchChanges([row],watchSnapshot([row])),[])
 assert.deepEqual(watchChanges([{...row,points:[null,...row.points.slice(1)]}],watchSnapshot([partial])),[])
})

test('neutral market observations cannot trigger repeated decline flags or rankings',()=>{
 const neutral=rows.filter(r=>r.kind==='Market commentary')
 assert.ok(neutral.length>=2)
 assert.deepEqual(repeats(neutral),[])
 assert.deepEqual(ranks(neutral),[])
})

import {rankingSamples} from '../kol-model.mjs'
test('ranking explanations account for every review and match ranked posts',()=>{
 const samples=rankingSamples(rows)
 for(const [handle,sample] of samples){
   const all=rows.filter(r=>r.handle.toLowerCase()===handle)
   assert.deepEqual([...sample.posts,...sample.excluded.map(e=>e.row)].map(r=>r.id).sort(),all.map(r=>r.id).sort())
   const ranked=ranks(rows).find(r=>r.handle===handle)
   assert.equal(Boolean(ranked),sample.posts.length>=3)
   if(ranked)assert.deepEqual(ranked.posts,sample.posts)
 }
})
test('later winners never replace an unpriced earlier eligible call',()=>{
 const row=rows.find(r=>r.kind==='Independent'&&Number.isFinite(change(r,2)))
 const early={...row,ms:row.ms-1,points:[null,null,null,null]}
 const sample=rankingSamples([row,early]).get(row.handle.toLowerCase())
 assert.equal(sample.posts.length,0)
 assert.deepEqual(sample.excluded.map(e=>e.reason),['24h return unavailable','Earlier eligible post for this token'])
})

import {snapshotCoverage} from '../kol-model.mjs'
test('latest recorded quote is independent of post order and missing baseline',()=>{
 const a={ms:1000,anchor:60,points:[null,null,null,{price:2}]}
 const b={ms:61000,anchor:120,points:[{price:1},null,null,null]}
 assert.deepEqual(snapshotCoverage([b,a],604860000),{post:61000,quote:604860000,baselines:1})
 assert.deepEqual(snapshotCoverage([a,b],130000),{post:61000,quote:120000,baselines:1})
})
test('unknown dates stay unknown and invalid quotes do not advance coverage',()=>{
 assert.deepEqual(snapshotCoverage([],1000),{post:null,quote:null,baselines:0})
 assert.deepEqual(snapshotCoverage([{ms:1,anchor:60,points:[{price:0},null,null,null]}],90000),
  {post:1,quote:null,baselines:0})
})
