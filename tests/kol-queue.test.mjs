import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {execFileSync,spawnSync} from 'node:child_process'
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

test('RSS leads retain articles, suppress conflicts and exclude reviewed posts',()=>{
 const dir=mkdtempSync(join(tmpdir(),'kol-feed-'))
 try{
   const item=(slug,user,id)=>'<item><link>https://example.org/'+slug+'</link><description><![CDATA[https://x.com/'+user+'/status/'+id+']]></description></item>'
   const a='1000000000000000000', b='1000000000000000001'
   const file=join(dir,'sample.rss')
   writeFileSync(file,'<rss><channel>'+item('one','mert',a)+item('two','MERT',a)+item('two','mert',b)+item('three','other',b)+item('four','alicharts','2102150990908584190')+'</channel></rss>')
   const records=JSON.parse(execFileSync('python3',[fileURLToPath(new URL('./kol-feeds.py',import.meta.url)),file]))
   assert.deepEqual(records,[{post:'https://x.com/mert/status/'+a,articles:['https://example.org/one','https://example.org/two'],inDirectory:true,reviewRequired:true}])
 }finally{rmSync(dir,{recursive:true,force:true})}
})

test('feed outages are distinguished from a successful empty review queue',()=>{
 const dir=mkdtempSync(join(tmpdir(),'kol-health-'))
 try{
   const run=(script,...paths)=>spawnSync('python3',[fileURLToPath(new URL(script,import.meta.url)),...paths],{encoding:'utf8'})
   const valid=join(dir,'valid.xml'), broken=join(dir,'broken.xml')
   const rss=id=>'<rss><channel><item><link>https://example.org/story</link><description>https://x.com/Bluntz_Capital/status/'+id+'</description></item></channel></rss>'
   writeFileSync(valid,rss('2041462741547053407'))
   writeFileSync(broken,'<rss>')
   const empty=run('./kol-feeds.py',valid)
   assert.equal(empty.status,0)
   assert.deepEqual(JSON.parse(empty.stdout),[])
   assert.deepEqual(JSON.parse(run('./collect-kol.py',valid).stdout),[])
   const failed=run('./kol-feeds.py',broken)
   assert.equal(failed.status,1)
   assert.equal(failed.stdout,'')
   writeFileSync(valid,rss('1000000000000000000'))
   for(const files of [[valid,broken],[broken,valid]]){
     const partial=run('./kol-feeds.py',...files)
     assert.equal(partial.status,2)
     assert.match(partial.stderr,/Feeds read: 1\/2/)
     assert.equal(JSON.parse(partial.stdout).length,1)
     assert.ok(JSON.parse(partial.stdout)[0].reviewRequired)
   }
 }finally{rmSync(dir,{recursive:true,force:true})}
})

test('private queue retains evidence across runs and quarantines changed attribution',()=>{
 const dir=mkdtempSync(join(tmpdir(),'kol-history-'))
 try{
   const file=join(dir,'page.xml'),state=join(dir,'queue.sqlite')
   const run=(user,slug,...args)=>{
     writeFileSync(file,'<rss><channel><item><link>https://example.org/'+slug+'</link><description>https://x.com/'+user+'/status/1000000000000000000</description></item></channel></rss>')
     return JSON.parse(execFileSync('python3',[fileURLToPath(new URL('./kol-feeds.py',import.meta.url)),'--state',state,...args,file]))
   }
   assert.deepEqual(run('mert','a'),{new:1,updated:0,pending:1,conflicts:0})
   assert.equal(run('MERT','a').new,0)
   const more=run('mert','b','--show')
   assert.equal(more.updated,1)
   assert.equal(more.review[0].articles.length,2)
   assert.equal(run('another','c').conflicts,1)
   assert.deepEqual(run('mert','a','--show').review,[])
 }finally{rmSync(dir,{recursive:true,force:true})}
})
