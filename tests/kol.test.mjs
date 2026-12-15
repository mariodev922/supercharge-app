import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {change,ranks} from '../kol-model.mjs'
const rows=JSON.parse(readFileSync(new URL('../kol-data.json',import.meta.url)))
test('post times and exact price windows',()=>{
 for(const r of rows){
 assert.equal(Number(BigInt(r.id)>>22n)+1288834974657,r.ms)
 assert.equal(Math.floor(r.ms/60000)*60+60,r.anchor)
 r.points.forEach((p,i)=>{if(p)assert.ok(p.price>0&&p.source.endsWith(new Date((r.anchor+[0,3600,86400,604800][i])*1000).toISOString().slice(0,10)+'.zip'))})
 }
 const sample=rows.find(r=>r.id==='1915079910357402015')
 assert.deepEqual([1,2,3].map(i=>change(sample,i).toFixed(2)),['-1.38','-6.66','-3.60'])
 assert.equal(change(rows.find(r=>r.id==='1880446012168249386'),3),null)
})
test('synthetic units only • earliest per mint, issuer exclusion, median and threshold',()=>{
 const fixture=[1,2,3,4].map(i=>({handle:'test',kind:'Independent',ms:i,mint:i,id:i,reference:true,points:[{price:2},null,{price:i}]}))
 assert.deepEqual(ranks([...fixture,...fixture,{...fixture[0],ms:10,points:[] }]),[{handle:'test',score:25,n:4}])
 fixture[1].kind='Issuer-linked'
 fixture[2].points=[]
 assert.deepEqual(ranks(fixture),[])
})
