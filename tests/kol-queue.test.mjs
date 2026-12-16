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
