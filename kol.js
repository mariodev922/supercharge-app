import {snapshotCoverage,rankingSamples,watchSnapshot,watchChanges,postLookup,change,ranks,summary,repeats,verifiedWallet,checkpointStatus,searchHandle,matchingTokens,tokenSymbol} from './kol-model.mjs?v=13'
const $=s=>document.querySelector(s), input=$('input'), key='sc.kol.watch.1'
const valid=s=>/^[a-z0-9_]{1,15}$/i.test(s)
const url=h=>'/kol?x='+encodeURIComponent(h)
const link=h=>'<a href="'+url(h)+'">@'+h+'</a>'
const pct=v=>v===null?'—':(v>0?'+':'')+v.toFixed(2)+'%'
const rate=v=>v===null?'—':v.toFixed(2)+'%'
const date=ms=>new Date(ms).toISOString().slice(0,19).replace('T',' ')+' UTC'
const labels=['Start','1h','24h','7d']
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;')
let names=[],rows=[],watched=new Map(),leaderboard=[]
try{watched=new Map(JSON.parse(localStorage.getItem(key)||'[]').filter(([h,v])=>valid(h)&&Array.isArray(v)))}catch{}
function quoteDetails(r,i){
  const time=(r.anchor+[0,3600,86400,604800][i])*1000
  const point=r.points[i]
  let value
  if(point)value='<a href="'+esc(point.source)+'">'+point.price+(r.pool?' USD · GeckoTerminal':' USDT · Binance ZIP')+'</a>'
  else if(checkpointStatus(r,i)==='pending')value='Pending · minute closes '+date(time+60000)
  else if(r.market==='TRUMPUSDT' && time<Date.UTC(2025,0,19,8,30))value='Before Binance spot listing'
  else value=r.pool?'No verified quote for this pool and minute':'No verified quote for this minute'
  return '<p><strong>'+labels[i]+'</strong> · '+date(time)+'<br>'+value+'</p>'
}
function coverageGaps(){
  const gaps=rows.filter(r=>r.points.some(p=>!p))
  if(!gaps.length)return ''
  return '<details><summary>Missing or pending prices · '+gaps.length+' posts</summary>'+gaps.map(r=>{
    const absent=labels.filter((_,i)=>checkpointStatus(r,i)==='unavailable')
    const pending=labels.filter((_,i)=>checkpointStatus(r,i)==='pending')
    return '<p><a href="'+url(r.handle)+'&post='+r.id+'">@'+esc(r.handle)+' · '+esc(r.market)+'</a><br>'+
      [absent.length?'Unavailable · '+absent.join(', '):'',pending.length?'Pending · '+pending.join(', '):''].filter(Boolean).join('<br>')+'</p>'
  }).join('')+'</details>'
}
function graph(r){
  const vs=labels.map((_,i)=>change(r,i))
  if(checkpointStatus(r,0)==='pending')return '<p>The baseline minute is pending.</p>'
  if(vs[0]===null)return '<p>'+(
    r.points.slice(1).some(Boolean)?'A later price is available, but the starting price is missing. No return can be calculated.':
    'No verified starting price. Returns are unavailable until the baseline minute can be priced.'
  )+'</p>'
  const hi=Math.max(...vs,1),lo=Math.min(...vs,-1)
  const y=v=>18+84*(hi-v)/(hi-lo)
  let s='<svg viewBox="0 0 340 134" role="img" aria-label="Percentage change from the starting price at each checkpoint"><path stroke="#405874" stroke-dasharray="4 4" d="M24 '+y(0)+'h292"/>'
  vs.forEach((v,i)=>{
    const x=26+i*96
    s+='<text x="'+x+'" y="126" text-anchor="middle" fill="#b0bfd6" font-size="12">'+labels[i]+'</text>'
    if(v===null)return
    if(i&&vs[i-1]!==null)s+='<path stroke="#65d4ff" stroke-width="3" d="M'+(x-96)+' '+y(vs[i-1])+'L'+x+' '+y(v)+'"/>'
    s+='<circle cx="'+x+'" cy="'+y(v)+'" r="5" fill="#73f1df"/>'
  })
  return s+'</svg>'
}
const positionLabels={
 'position-disclosed':'Author disclosed a position',
 'no-active-position-reported':'Author reported no active position'
}
function card(r){
 const base='/?token='+r.mint+'&chain=solana#'
 const position=Object.hasOwn(positionLabels,r.positionDisclosure)?positionLabels[r.positionDisclosure]:''
 const disclosure=position?'<p class="note">'+position+'</p>':''
 return '<article id="post-'+r.id+'"><div class="row">'+link(r.handle)+'<small>'+date(r.ms)+'</small></div><h3>'+esc(r.title)+'</h3><strong><a href="/kol?mint='+r.mint+'">'+esc(r.market)+'</a> · '+esc(r.kind)+'</strong>'+disclosure+
 graph(r)+'<div class="stats">'+[1,2,3].map(i=>{
 const v=change(r,i)
 const display=v===null && checkpointStatus(r,i)==='pending'?'Pending':pct(v)
 return '<div><small>'+labels[i]+'</small><b style="color:'+(v===null?'inherit':v<0?'#ff9baf':'#67efda')+'">'+display+'</b></div>'
 }).join('')+'</div><div class="row"><a href="https://x.com/'+r.handle+'/status/'+r.id+'">Original X post ↗</a><a href="'+esc(r.reference)+'">Source ↗</a></div>'+
 '<details><summary>Check prices and Solana mint</summary>'+labels.map((_,i)=>quoteDetails(r,i)).join('')+'<p><code>'+r.mint+'</code></p></details>'+
 '<nav><a href="'+url(r.handle)+'&post='+r.id+'">Post report</a>'+[['riskScanner','Risk scanner'],['holderAnalysis','Holders'],['walletMap','Wallet map']].map(([id,name])=>'<a href="'+base+id+'">'+name+'</a>').join('')+'</nav></article>'
}
let watchRows=[],checking=false,lastCheck=0
const interval=5*60*1000
function validateWatchRows(data){
 if(!Array.isArray(data)||!data.length||!data.every(r=>typeof r.handle==='string'&&valid(r.handle)&&
   typeof r.reference==='string'&&r.reference.startsWith('https://')&&(!r.pool||/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(r.pool))&&
   typeof r.id==='string'&&/^\d{17,20}$/.test(r.id)&&typeof r.title==='string'&&
   typeof r.mint==='string'&&/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(r.mint)&&
   Array.isArray(r.points)&&r.points.length===4&&r.points.every(p=>p===null||
   (Number.isFinite(p.price)&&p.price>0&&typeof p.source==='string'&&
   (r.pool?p.source.startsWith('https://api.geckoterminal.com/api/v2/networks/solana/pools/'+r.pool+'/ohlcv/minute?'):p.source.startsWith('https://data.binance.vision/'))))))throw Error()
 return data
}
async function checkWatches(manual=false){
 if(!watched.size||checking||document.hidden||(!manual&&Date.now()-lastCheck<interval))return
 checking=true
 lastCheck=Date.now()
 const button=$('#check-watches'),status=$('#watch-status')
 button.disabled=true
 status.textContent='Checking reviewed posts…'
 const controller=new AbortController()
 const timeout=setTimeout(()=>controller.abort(),15000)
 try{
   const response=await fetch('/kol-data.json',{cache:'no-store',signal:controller.signal})
   if(!response.ok)throw Error()
   watchRows=validateWatchRows(await response.json())
   watch()
   status.textContent='Alerts checked · '+date(Date.now())+($('#alerts').childElementCount?' · Open a post for the latest report.':' · No unread updates.')
 }catch{
   status.textContent='Check failed. Previous alerts retained. Try again.'
 }finally{
   clearTimeout(timeout)
   button.disabled=false
   checking=false
 }
}
function watch(){
 $('#watch-controls').hidden=!watched.size
 $('#watchlist').innerHTML=[...watched.keys()].map(h=>link(h)+'<br>').join('')
 $('#alerts').innerHTML=[...watched].map(([h,ids])=>{
 const group=watchRows.filter(r=>r.handle.toLowerCase()===h)
 const updates=watchChanges(group,ids)
 if(!ids.includes('windows-v1')){
   // Establish a baseline for old watches without acknowledging unread posts.
   watched.set(h,watchSnapshot(group.filter(r=>ids.includes(r.id))))
   try{localStorage.setItem(key,JSON.stringify([...watched]))}catch{}
 }
 if(!updates.length)return ''
 return '<details open><summary>@'+h+' · '+updates.length+' updated</summary>'+
   updates.map(({id,fresh,windows})=>{
     const post=group.find(r=>r.id===id)
     return '<p><a href="'+url(h)+'&post='+id+'">'+esc(post.title)+'</a><br>'+
       (fresh?'New reviewed post':'Returns available · '+windows.map(i=>labels[i]).join(' / '))+'</p>'
   }).join('')+'<button data-read="'+h+'">Mark read</button></details>'
 }).join('')
}
function metrics(group){
 const measured=group.filter(r=>r.kind!=='Market commentary')
 const note=group.length===measured.length?'':'<p class="note">General market commentary stays in the history but is excluded from these calculations. '+measured.length+' posts remain.</p>'

 const windows=[1,2,3].map(i=>{
   const {n,wins,rate:winRate,mean}=summary(measured,i)
   return '<tr><td>'+labels[i]+'</td><td>'+(n?wins+'/'+n:'—')+'</td><td>'+rate(winRate)+'</td><td>'+pct(mean)+'</td></tr>'
 }).join('')
 return '<article><strong>POST OUTCOMES</strong><h2>'+group.length+' reviewed '+(group.length===1?'post':'posts')+'</h2>'+note+'<table><thead><tr><th>After</th><th>Up / priced</th><th>Win rate</th><th>Avg. change</th></tr></thead><tbody>'+windows+'</tbody></table><p>These figures include repeat posts and bullish commentary. Win rate is the share of priced posts followed by a gain. Average change weights every priced post equally. Flat prices count as non-wins. Repeats can overlap.</p>'+
 repeats(group).map(r=>'<p class="note">'+link(r.handle)+' · '+esc(r.market)+' fell over 24h after '+r.negative+' of '+r.total+' priced posts about this token. This does not establish cause.</p>').join('')+'</article>'
}
function rankingEvidence(handle,group){
 const {posts,excluded}=rankingSamples(group).get(handle)
 const rank=leaderboard.findIndex(entry=>entry.handle===handle)
 const title=rank<0?'Unranked · '+posts.length+' of 3 required tokens':
   'Rank #'+(rank+1)+' · '+pct(leaderboard[rank].score)+' median at 24h'
 const postLink=row=>'<a href="#post-'+row.id+'">'+esc(row.market)+' · '+date(row.ms).slice(0,10)+'</a>'
 return '<article id="ranking-evidence"><strong>24H LEADERBOARD</strong><h2>'+title+'</h2>'+
 '<p>Only the earliest eligible independent call per token counts. A 24h return is required for at least three distinct tokens.</p>'+
 (posts.length?'<table aria-label="Eligible calls"><thead><tr><th>Market and date</th><th>24h return</th></tr></thead><tbody>'+
 posts.map(row=>'<tr><th scope="row">'+postLink(row)+'</th><td>'+pct(change(row,2))+'</td></tr>').join('')+'</tbody></table>':'')+
 (excluded.length?'<details><summary>Why '+excluded.length+(excluded.length===1?' post was':' posts were')+' excluded</summary>'+
 excluded.map(({row,reason})=>'<p>'+postLink(row)+'<br>'+esc(reason)+'</p>').join('')+'</details>':'')+'</article>'
}
const unconfirmed=new Set()
function walletPanel(handle,group){
 const wallets=new Map()
 for(const {wallet} of group)if(wallet&&!wallets.has(wallet.address))wallets.set(wallet.address,wallet)
 const cards=[...wallets.values()].map(w=>'<section style="overflow-wrap:anywhere"><code>'+w.address+'</code><p><a href="'+esc(w.proof)+'">Public disclosure ↗</a> · <a href="https://solscan.io/account/'+w.address+'">Solscan ↗</a></p><button data-wallet="'+w.address+'">Check recent activity</button><p role="status" aria-live="polite"></p></section>').join('')
 return '<article><strong>Wallet transparency</strong>'+
 (cards?'<p>Signed disclosures · '+wallets.size+'. A signature shows control at signing time. Activity alone cannot establish why a transaction happened.</p>'+cards:unconfirmed.has(handle.toLowerCase())?'':'<p>No verified public link on file</p>')+
 (unconfirmed.has(handle.toLowerCase())?'<p>Some disclosures could not be verified in this browser. Those addresses are hidden.</p>':'')+
 '<details><summary>How to disclose a wallet</summary><p>Only for the owner of @'+esc(handle)+'. Enter a public Solana address to prepare the exact message locally. This page never connects to your wallet. Never enter a private key or seed phrase.</p>'+
 '<label>Public Solana address<input id="public-key" style="width:100%;box-sizing:border-box" autocomplete="off" spellcheck="false" autocapitalize="none"></label><p id="proof-text" style="overflow-wrap:anywhere" role="status"></p><button type="button" id="copy-proof" style="display:none" hidden>Copy message</button><span id="copy-result" role="status"></span>'+
 '<p>Check the handle and address before signing a plain text message in your own wallet. Never approve a transaction for this. Publishing the message and Base64 signature on your X account publicly links your identity and wallet. Inclusion requires manual review.</p></details></article>'
}
function bindWallets(handle){
 for(const button of document.querySelectorAll('[data-wallet]')){
   button.onclick=async()=>{
     button.disabled=true
     try{await activity(button.dataset.wallet,button.nextElementSibling)}
     finally{button.disabled=false}
   }
 }
 const field=$('#public-key')
 if(!field)return
 const output=$('#proof-text'),copy=$('#copy-proof'),result=$('#copy-result')
 field.oninput=()=>{
   const address=field.value.trim()
   let size=0
   if(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(address)){
     let n=0n
     for(const digit of address)n=n*58n+BigInt('123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'.indexOf(digit))
     size=address.match(/^1*/)[0].length
     while(n){size++;n/=256n}
   }
   result.textContent=''
   copy.hidden=size!==32;copy.style.display=copy.hidden?'none':'inline-block'
   output.textContent=size===32?'SUPERCHARGE wallet disclosure for @'+handle.toLowerCase()+' on Solana: '+address:address?'Check the public address.':''
 }
 copy.onclick=async()=>{
   if(copy.hidden)return
   const message=output.textContent
   try{await navigator.clipboard.writeText(message);if(output.textContent===message)result.textContent=' Copied'}
   catch{result.textContent=' Select the message above to copy it.'}
 }
}
async function activity(address,out){
 out.textContent='Checking recent activity…'
 try{
   const res=await fetch('/api/wallet-activity?wallet='+encodeURIComponent(address))
   const data=await res.json()
   if(!res.ok||!data.ok||data.wallet!==address||!Array.isArray(data.transactions))throw Error()
   out.textContent=data.transactions.length?'Recent transactions':'No recent transactions returned.'
   for(const tx of data.transactions.slice(0,5)){
     if(!/^[1-9A-HJ-NP-Za-km-z]{64,90}$/.test(tx.signature))throw Error()
     const a=document.createElement('a')
     a.href='https://solscan.io/tx/'+tx.signature
     a.textContent=(tx.timestamp?date(tx.timestamp*1000):'Time unavailable')+' · '+tx.status+' ↗'
     out.append(document.createElement('br'),a)
   }
 }catch{out.textContent='Wallet activity unavailable. Try again later.'}
}
function compareToken(posts){
 const groups=new Map()
 for(const row of posts){
   if(row.kind==='Market commentary')continue
   const key=row.kind+'|'+row.handle.toLowerCase()
   if(!groups.has(key))groups.set(key,[])
   groups.get(key).push(row)
 }
 if(groups.size<2)return ''
 const sections=[...groups.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([,group])=>{
   const first=group[0]
   const cells=[1,2,3].map(i=>{
     const values=group.map(row=>change(row,i)).filter(Number.isFinite).sort((a,b)=>a-b)
     const n=values.length,mid=Math.floor(n/2)
     const median=n?(n%2?values[mid]:(values[mid-1]+values[mid])/2):null
     return '<td>'+pct(median)+'<br><small>'+n+'/'+group.length+' priced</small></td>'
   }).join('')
   return '<section style="margin-top:1rem;overflow-wrap:anywhere"><strong>'+link(first.handle)+'</strong> · '+esc(first.kind)+
    '<table style="width:100%;table-layout:fixed" aria-label="Median price changes for @'+esc(first.handle)+' '+esc(first.kind)+'"><thead><tr><th>1h</th><th>24h</th><th>7d</th></tr></thead><tbody><tr>'+cells+'</tr></tbody></table>'+
    '<details><summary>See source posts ('+group.length+')</summary>'+group.map(row=>'<p><a href="#post-'+row.id+'">'+date(row.ms).slice(0,10)+' · '+esc(row.title)+'</a></p>').join('')+'</details></section>'
 }).join('')
 return '<article id="token-comparison"><h2>Compare accounts</h2><p>Median token price change after each account’s posts, grouped by post type. General market commentary is excluded. Each fraction shows how many posts have prices for that window.</p><p class="note">Posts cover different dates and may overlap. A single post shows one outcome. These figures cannot tell us what followers earned.</p>'+sections+'</article>'
}
function tokenReport(mint){
 const posts=rows.filter(row=>row.mint===mint)
 const back='<a href="/kol">← All posts</a>'
 if(!posts.length){
   $('#feed').innerHTML='<h2>No reviewed posts for this mint</h2>'+back
   return
 }
 const symbol=tokenSymbol(posts[0])
 input.value='$'+symbol
 const accounts=new Set(posts.map(row=>row.handle.toLowerCase()))
 $('#feed').innerHTML='<div class="row"><h2>$'+esc(symbol)+'</h2><button id="share">Share report</button></div>'+
   '<p>'+accounts.size+' reviewed '+(accounts.size===1?'account':'accounts')+'</p><code>'+mint+'</code><p>'+back+'</p>'+
   metrics(posts)+compareToken(posts)+posts.map(card).join('')
 $('#share').onclick=()=>shareReport('$'+symbol)
}

function render(){
 const params=new URLSearchParams(location.search)
 if(params.has('mint')){
   $('#status').textContent=''
   tokenReport(params.get('mint'))
   watch()
   return
 }
 const h=(params.get('x')||'').toLowerCase()
 const group=rows.filter(r=>!h||r.handle.toLowerCase()===h)
 input.value=valid(h)?h:''
 $('#status').textContent=''
 const known=names.find(name=>name.toLowerCase()===h)
 if(params.has('post')){
   const id=params.get('post')
   const posts=known&&/^\d{17,20}$/.test(id)?group.filter(row=>row.id===id):[]
   const back=known?'<a href="'+url(known)+'">All posts by @'+known+'</a>':'<a href="/kol">All reviewed posts</a>'
   $('#feed').innerHTML=posts.length?
     '<div class="row"><h2>Post report</h2><button id="share">Share report</button></div>'+back+posts.map(card).join(''):
     '<h2>Post outside our reviewed sample</h2><p>We have no record matching both this account and post ID.</p>'+back
   if(posts.length)$('#share').onclick=()=>shareReport('@'+known+' · post report')
   watch()
   return
 }

 $('#feed').innerHTML=h&&!known?'<h2>No reviewed posts found</h2><p>Coverage is limited. This says nothing about the account’s activity.</p><a href="/kol">All posts</a>':
 (h?'<div class="row"><h2>@'+known+'</h2><nav><button id="share">Share report</button><button id="follow">'+(watched.has(h)?'Unwatch':'Watch')+'</button></nav></div>'+walletPanel(known,group)+'<a href="/kol">← All posts</a>'+(group.length?rankingEvidence(h,group)+metrics(group):'<p>No reviewed posts yet. You can watch this handle for updates.</p>'):'<h2>Public post history · '+rows.length+'</h2>')+group.map(card).join('')
 if(h&&known)bindWallets(known)
 if($('#follow'))$('#follow').onclick=()=>update(h,watched.has(h))
 if($('#share'))$('#share').onclick=()=>shareReport('@'+h)
 watch()
}
async function shareReport(label){
   try{if(navigator.share)await navigator.share({title:'SUPERCHARGE · '+label,url:location.href})
   else{await navigator.clipboard.writeText(location.href);$('#status').textContent='Link copied'}}
   catch(e){if(e.name!=='AbortError')$('#status').textContent=location.href}
}
function update(h,remove){
 const next=new Map(watched)
 if(remove)next.delete(h)
 else next.set(h,watchSnapshot(watchRows.filter(r=>r.handle.toLowerCase()===h)))
 try{localStorage.setItem(key,JSON.stringify([...next]))}catch{$('#status').textContent='Browser storage unavailable.';return}
 watched=next
 $('#watch-status').textContent=''
 if(remove||!$('#alerts').querySelector('[data-read="'+h+'"]'))render()
 else watch()
}
$('#alerts').onclick=e=>{if(e.target.dataset.read)update(e.target.dataset.read,false)}
$('form').onsubmit=e=>{
 e.preventDefault()
 const value=input.value.trim()
 const post=postLookup(value)
 if(post){location.assign(url(post.handle)+'&post='+post.id);return}
 const tokens=matchingTokens(rows,value)
 if(tokens.length===1){
   location.assign('/kol?mint='+tokens[0].mint)
   return
 }
 if(tokens.length>1){
   $('#status').innerHTML='Choose a Solana mint'+tokens.map(row=>'<br><a href="/kol?mint='+row.mint+'"><code>'+row.mint+'</code></a>').join('')
   return
 }
 if(value.startsWith('$')||/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value)){
   $('#status').textContent='No reviewed posts for this token.'
   return
 }
 const h=searchHandle(value)
 if(value&&!h){$('#status').textContent='Enter an X username or paste an X profile or post link.';return}
 location.assign(h?url(h):'/kol')
}
try{
 const response=await fetch('/kol-data.json',{cache:'no-store'})
 if(!response.ok)throw Error()
 rows=validateWatchRows(await response.json())
 for(const row of rows)if(row.wallet&&!await verifiedWallet(row.handle,row.wallet)){unconfirmed.add(row.handle.toLowerCase());delete row.wallet}
 const {post,quote,baselines}=snapshotCoverage(rows)
 const day=ms=>ms?date(ms).slice(0,10):'unavailable'
 const snapshot=$('#snapshot')
 snapshot.textContent='Reviewed history (UTC) · Latest post '+day(post)+' · Latest recorded price '+day(quote)+
   ' · Starting prices '+baselines+' / '+rows.length+'. Collection time unknown. Alert checks only read published data.'
 snapshot.hidden=false
 const directory=await fetch('/kol-directory.json',{cache:'no-store'}).then(r=>r.json())
 names=[...new Map([...directory.flatMap(source=>source.handles),...rows.map(r=>r.handle)].filter(valid).map(h=>[h.toLowerCase(),h])).values()].sort((a,b)=>a.localeCompare(b))
 $('#coverage summary').textContent='Browse '+names.length+' accounts · '+new Set(rows.map(r=>r.handle.toLowerCase())).size+' with reviewed posts'
 $('#directory').innerHTML=names.map(h=>{
   const n=rows.filter(r=>r.handle.toLowerCase()===h.toLowerCase()).length
   return '<a href="'+url(h)+'">@'+h+'<small>'+(n?n+' reviewed':'Watch only')+'</small></a>'
 }).join('')
 $('#names').innerHTML=names.map(h=>'<option value="'+h+'"></option>').join('')
 const symbols=[...new Set(rows.map(tokenSymbol))].sort()
 $('#names').innerHTML+=symbols.map(symbol=>'<option value="$'+esc(symbol)+'"></option>').join('')
 $('#picks').innerHTML='<small>Reviewed accounts · </small>'+[...new Set(rows.map(r=>r.handle))].slice(0,4).map(link).join(' ')
 $('#picks').innerHTML+='<br><small>Tokens · </small>'+[...new Map(rows.map(row=>[row.mint,row])).values()].map(row=>
   '<a href="/kol?mint='+row.mint+'">$'+esc(tokenSymbol(row))+'</a>').join(' ')
 $('#price-coverage').innerHTML='<table aria-label="Reviewed posts with a measured return"><thead><tr><th scope="col">Window</th><th scope="col">Posts priced</th></tr></thead><tbody>'+
 [1,2,3].map(i=>'<tr><th scope="row">'+labels[i]+'</th><td>'+summary(rows,i).n+' / '+rows.length+'</td></tr>').join('')+'</tbody></table>'+coverageGaps()
 $('#repeat-outcomes').innerHTML=repeats(rows).map(outcome=>
   '<p>'+link(outcome.handle)+' · '+esc(outcome.market)+' was down at 24h after '+outcome.negative+' of '+outcome.total+' priced posts.</p>'
 ).join('')||'<p>No repeated declines in the reviewed sample.</p>'
 leaderboard=ranks(rows)
 $('#board').innerHTML=leaderboard.map((r,i)=>
   '<div class="rank-entry"><h3>'+(i+1)+'. '+link(r.handle)+'</h3><span>'+r.n+' tokens</span>'+
   '<dl><div><dt>Median</dt><dd>'+pct(r.score)+'</dd></div>'+
   '<div><dt>Average</dt><dd>'+pct(r.mean)+'</dd></div>'+
   '<div><dt>Win rate</dt><dd>'+rate(r.rate)+' ('+r.wins+'/'+r.n+')</dd></div></dl></div>'
 ).join('')||'<b>No qualifying accounts yet</b>'
 watchRows=rows
 lastCheck=Date.now()
 const info=$('#watchlist').previousElementSibling
 info.textContent=info.textContent.replace('Reload this page to check on this browser.', 'Alerts check every five minutes while this tab is visible. Open a post to see its latest report.')
 $('#alerts').insertAdjacentHTML('afterend','<div id="watch-controls" hidden><button type="button" id="check-watches">Check watches now</button> <p role="status" id="watch-status"></p></div>')
 $('#check-watches').onclick=()=>checkWatches(true)
 render()
 setInterval(()=>checkWatches(),30000)
 document.addEventListener('visibilitychange',()=>checkWatches())
 window.addEventListener('storage',event=>{
   if(event.key!==key)return
   try{watched=new Map(JSON.parse(event.newValue||'[]').filter(([h,v])=>valid(h)&&Array.isArray(v)))}catch{return}
   watch()
   const button=$('#follow')
   if(button)button.textContent=watched.has((new URLSearchParams(location.search).get('x')||'').toLowerCase())?'Unwatch':'Watch'
 })
}catch{$('#status').textContent='Unable to load reviewed records. Please refresh.'}
