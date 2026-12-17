import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {execFileSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'

test('batch exports deduplicate links and suppress private, conflicting and reviewed posts',()=>{
 const dir=mkdtempSync(join(tmpdir(),'queue-'))
 try{
   const id='1000000000000000000'
   writeFileSync(join(dir,'a.html'),[id,id,'1000000000000000001','2132210386073973203'].map(x=>'https://x.com/toly/status/'+x).join(' '))
   writeFileSync(join(dir,'b.xml'),'https://x.com/another/status/1000000000000000001')
   writeFileSync(join(dir,'c.json'),JSON.stringify({includes:{users:[{id:'1',username:'mert',protected:true}]},data:[{author_id:'1',id:'1000000000000000002'}]}))
   const result=JSON.parse(execFileSync('python3',[fileURLToPath(new URL('./collect-kol.py',import.meta.url)),dir]))
   assert.deepEqual(result,[{source:'a.html',post:'https://x.com/toly/status/'+id,reviewRequired:true}])
 }finally{rmSync(dir,{recursive:true,force:true})}
})

test('structured restrictions veto duplicate links regardless of file order',()=>{
 const dir=mkdtempSync(join(tmpdir(),'review-'))
 try{
   const ids=Array.from({length:6},(_,i)=>'100000000000000000'+i)
   const html=join(dir,'links.html'), api=join(dir,'page.json')
   writeFileSync(html,ids.map(id=>'https://x.com/mert/status/'+id).join(' '))
   writeFileSync(api,JSON.stringify({includes:{users:[{id:'1',username:'mert',protected:false},{id:'2',username:'mert',protected:true}]},
     data:ids.map((id,i)=>({id,author_id:i===0?'2':'1',...[
       {},{withheld:{country_codes:['GB']}},{referenced_tweets:[{type:'retweeted'}]},
       {author_id:'unknown'},{text:'$sol $BONK $SOL $100 https://example.org/$BAD'}, {text:'general update'}
     ][i]}))}))
   const run=(...files)=>JSON.parse(execFileSync('python3',[fileURLToPath(new URL('./collect-kol.py',import.meta.url)),...files]))
   for(const files of [[html,api],[api,html]]){
     const plain=run(...files)
     assert.equal(plain.length,2)
     assert.ok(plain.every(row=>row.reviewRequired && !('cashtags' in row)))
     const queue=run('--triage',...files)
     assert.deepEqual(queue.map(r=>r.cashtags),[['BONK','SOL'],[]])
     assert.ok(queue[0].post.endsWith(ids[4]))
     assert.ok(!JSON.stringify(queue).includes('general update'))
   }
 }finally{rmSync(dir,{recursive:true,force:true})}
})
