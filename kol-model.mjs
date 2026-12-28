export function tokenSymbol(row){
  return row.market.split('/')[0].trim().replace(/USDT$/,'')
}

export function matchingTokens(rows,value){
  const symbol=value.replace(/^\$/,'').toUpperCase()
  const tokens=new Map()
  for(const row of rows){
    if(row.mint===value||tokenSymbol(row)===symbol)tokens.set(row.mint,row)
  }
  return [...tokens.values()]
}

export function searchHandle(input){
  const value=input.trim()
  const handle=/^@?([a-z0-9_]{1,15})$/i.exec(value)
  if(handle)return handle[1]
  try{
    const url=new URL(value)
    if(url.protocol!=='https:'||url.port||url.username||url.password||
       !/^(?:(?:www|mobile)\.)?(?:x|twitter)\.com$/i.test(url.hostname))return null
    if(/^\/i\//i.test(url.pathname))return null
    return /^\/([a-z0-9_]{1,15})(?:\/status\/[0-9]{17,20})?\/?$/i.exec(url.pathname)?.[1]??null
  }catch{return null}
}
export function change(row,i){
  const a=row.points[0]?.price,b=row.points[i]?.price
  return [a,b].every(x=>Number.isFinite(x)&&x>0)?100*(b/a-1):null
}
export function checkpointStatus(row,index,now=Date.now()){
  if(row.points[index])return 'priced'
  const offset=[0,3600,86400,604800][index]
  return (row.anchor+offset+60)*1000>now?'pending':'unavailable'
}
export function rankingSamples(rows){
  const groups=new Map()
  for(const row of [...rows].sort((a,b)=>a.ms-b.ms)){
    const key=row.handle.toLowerCase()
    if(!groups.has(key))groups.set(key,{seen:new Set(),posts:[],excluded:[]})
    const {seen,posts,excluded}=groups.get(key)
    let reason
    if(row.positionDisclosure==='position-disclosed')reason='Position disclosed'
    else if(row.kind!=='Independent')reason=row.kind||'Unclassified post'
    else if(!row.reference||!row.id)reason='Missing evidence'
    else if(seen.has(row.mint))reason='Earlier eligible post for this token'
    else{
      seen.add(row.mint)
      if(!Number.isFinite(change(row,2)))reason='24h return unavailable'
    }
    if(reason)excluded.push({row,reason})
    else posts.push(row)
  }
  return groups
}
export function ranks(rows){
  const result=[]
  for(const [handle,{posts}] of rankingSamples(rows)){
    const v=posts.map(row=>change(row,2)).sort((a,b)=>a-b),n=v.length
    if(n>=3)result.push({handle,posts,...summarizeReturns(v),score:(v[Math.floor(n/2)]+v[Math.floor((n-1)/2)])/2})
  }
  return result.sort((a,b)=>b.score-a.score)
}

// Descriptive post outcomes include repeats. Independent rankings use distinct mints.
export function summary(rows,window){
  return summarizeReturns(rows.map(r=>change(r,window)).filter(Number.isFinite))
}
function summarizeReturns(sample){
  const n=sample.length,wins=sample.filter(v=>v>0).length
  return {n,wins,rate:n?100*wins/n:null,mean:n?sample.reduce((a,b)=>a+b,0)/n:null}
}
export function repeats(rows){
  const byMint=new Map()
  for(const r of rows){
    if(r.kind==="Market commentary")continue
    const key=r.handle.toLowerCase()+':'+r.mint
    if(!byMint.has(key))byMint.set(key,new Map())
    byMint.get(key).set(r.id,r)
  }
  return [...byMint.values()].flatMap(group=>{
    const posts=[...group.values()],negative=posts.filter(r=>change(r,2)<0).length
    return negative>=2?[{handle:posts[0].handle,market:posts[0].market,negative,total:summary(posts,2).n}]:[]
  })
}

// An editor must also confirm the account published the signature at the cited post.
export async function verifiedWallet(handle,wallet){
  if(wallet?.verified!==true||!/^https:\/\/x\.com\/\w{1,15}\/status\/\d{17,20}$/.test(wallet.proof)||
     wallet.proof.split('/')[3].toLowerCase()!==handle.toLowerCase()||
     !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(wallet.address))return false
  try{
    const alphabet='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
    let number=0n
    for(const digit of wallet.address)number=number*58n+BigInt(alphabet.indexOf(digit))
    const bytes=[]
    while(number){bytes.unshift(Number(number%256n));number/=256n}
    bytes.unshift(...Array(wallet.address.match(/^1*/)[0].length).fill(0))
    if(bytes.length!==32)return false
    const key=await crypto.subtle.importKey('raw',Uint8Array.from(bytes),'Ed25519',false,['verify'])
    const message='SUPERCHARGE wallet disclosure for @'+handle.toLowerCase()+' on Solana: '+wallet.address
    return await crypto.subtle.verify('Ed25519',key,Uint8Array.from(atob(wallet.signature),c=>c.charCodeAt(0)),new TextEncoder().encode(message))
  }catch{return false}
}

// A post can cover more than one mint. Keep each price window separate.
export function watchSnapshot(rows){
 const keys=new Set(['windows-v1'])
 for(const row of rows){
   keys.add(row.id)
   for(const i of [1,2,3])if(Number.isFinite(change(row,i)))keys.add(row.id+':'+row.mint+':'+i)
 }
 return [...keys]
}
export function watchChanges(rows,seen){
 const previous=new Set(seen),updates=new Map()
 for(const row of rows){
   const fresh=!previous.has(row.id)
   const windows=previous.has('windows-v1')&&!fresh?[1,2,3].filter(i=>
     Number.isFinite(change(row,i))&&!previous.has(row.id+':'+row.mint+':'+i)):[]
   if(fresh||windows.length)updates.set(row.id,{fresh,windows:[...new Set([...(updates.get(row.id)?.windows||[]),...windows])]})
 }
 return [...updates].map(([id,value])=>({id,...value}))
}
export function postLookup(value){
 const handle=searchHandle(value)
 if(!handle||!value.includes('/'))return null
 const id=/\/status\/(\d{17,20})\/?$/i.exec(new URL(value).pathname)?.[1]
 return id?{handle,id}:null
}

export function snapshotCoverage(rows,now=Date.now()){
  let post=null,quote=null,baselines=0
  for(const r of rows){
    if(!Number.isSafeInteger(r.ms)||r.ms<=0||r.ms>now)continue
    post=Math.max(post,r.ms)
    if(!Number.isSafeInteger(r.anchor)||r.anchor*1000<=r.ms)continue
    for(const [i,offset] of [0,3600,86400,604800].entries()){
      const time=(r.anchor+offset)*1000
      const price=r.points[i]?.price
      if(time>now||!Number.isFinite(price)||price<=0)continue
      quote=Math.max(quote,time)
      if(i===0)baselines++
    }
  }
  return {post,quote,baselines}
}
