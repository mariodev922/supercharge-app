import {change,ranks} from './kol-model.mjs'
const $=s=>document.querySelector(s), input=$('input'), key='sc.kol.watch.1'
const valid=s=>/^[a-z0-9_]{1,15}$/i.test(s)
const url=h=>'/kol?x='+encodeURIComponent(h)
const link=h=>'<a href="'+url(h)+'">@'+h+'</a>'
const pct=v=>v===null?'—':(v>0?'+':'')+v.toFixed(2)+'%'
const date=ms=>new Date(ms).toISOString().slice(0,19).replace('T',' ')+' UTC'
const labels=['Start','1h','24h','7d']
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;')
let rows=[],watched=new Map()
try{watched=new Map(JSON.parse(localStorage.getItem(key)||'[]').filter(([h,v])=>valid(h)&&Array.isArray(v)))}catch{}
function graph(r){
  const vs=labels.map((_,i)=>change(r,i))
  if(vs[0]===null)return '<p>No starting quote. The post predates this market listing.</p>'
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
function card(r){
 const base='/?token='+r.mint+'&chain=solana#'
 return '<article><div class="row">'+link(r.handle)+'<small>'+date(r.ms)+'</small></div><h3>'+esc(r.title)+'</h3><strong>'+esc(r.market)+' · '+esc(r.kind)+'</strong>'+
 graph(r)+'<div class="stats">'+[1,2,3].map(i=>{
 const v=change(r,i)
 return '<div><small>'+labels[i]+'</small><b style="color:'+(v===null?'inherit':v<0?'#ff9baf':'#67efda')+'">'+pct(v)+'</b></div>'
 }).join('')+'</div><div class="row"><a href="https://x.com/'+r.handle+'/status/'+r.id+'">Original X post ↗</a><a href="'+esc(r.reference)+'">Evidence PDF ↗</a></div>'+
 '<details><summary>Check prices and Solana mint</summary>Baseline minute · '+date(r.anchor*1000)+'<br>'+r.points.map((p,i)=>labels[i]+' · '+(p?'<a href="'+esc(p.source)+'">'+p.price+' USDT · ZIP</a>':'Unavailable')).join('<br>')+'<p><code>'+r.mint+'</code></p></details>'+
 '<nav>'+[['riskScanner','Risk scanner'],['holderAnalysis','Holders'],['walletMap','Wallet map']].map(([id,name])=>'<a href="'+base+id+'">'+name+'</a>').join('')+'</nav></article>'
}
function watch(){
 $('#watchlist').innerHTML=[...watched.keys()].map(h=>link(h)+'<br>').join('')
 $('#alerts').innerHTML=[...watched].map(([h,ids])=>{
 const n=rows.filter(r=>r.handle.toLowerCase()===h&&!ids.includes(r.id)).length
 return n?'<div>'+link(h)+' · '+n+' new reviewed <button data-read="'+h+'">Mark read</button></div>':''
 }).join('')
}
function render(){
 const h=(new URLSearchParams(location.search).get('x')||'').toLowerCase()
 const group=rows.filter(r=>!h||r.handle.toLowerCase()===h)
 input.value=valid(h)?h:''
 $('#status').textContent=''
 const wallet=group.find(r=>r.wallet?.proof?.startsWith('https://')&&/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(r.wallet.address))?.wallet
 $('#feed').innerHTML=h&&!group.length?'<h2>No reviewed posts found</h2><p>Coverage is limited. This says nothing about the account’s activity.</p><a href="/kol">All posts</a>':
 (h?'<div class="row"><h2>@'+group[0].handle+'</h2><nav><button id="share">Share report</button><button id="follow">'+(watched.has(h)?'Unwatch':'Watch')+'</button></nav></div><p>Wallet · '+(wallet?'<a href="'+esc(wallet.proof)+'">'+wallet.address+' ↗</a>':'No verified public link on file')+'</p><a href="/kol">← All posts</a>':'<h2>Promotion history · '+rows.length+'</h2>')+group.map(card).join('')
 if($('#follow'))$('#follow').onclick=()=>update(h,watched.has(h))
 if($('#share'))$('#share').onclick=async()=>{
   try{if(navigator.share)await navigator.share({title:'SUPERCHARGE · @'+h,url:location.href})
   else{await navigator.clipboard.writeText(location.href);$('#status').textContent='Link copied'}}
   catch(e){if(e.name!=='AbortError')$('#status').textContent=location.href}
 }
 watch()
}
function update(h,remove){
 const next=new Map(watched)
 if(remove)next.delete(h)
 else next.set(h,rows.filter(r=>r.handle.toLowerCase()===h).map(r=>r.id))
 try{localStorage.setItem(key,JSON.stringify([...next]))}catch{$('#status').textContent='Browser storage unavailable.';return}
 watched=next
 render()
}
$('#alerts').onclick=e=>{if(e.target.dataset.read)update(e.target.dataset.read,false)}
$('form').onsubmit=e=>{
 e.preventDefault()
 const h=input.value.trim().replace(/^@/,'')
 if(h&&!valid(h)){$('#status').textContent='Enter an X handle with letters, numbers or underscores.';return}
 location.assign(h?url(h):'/kol')
}
try{
 const response=await fetch('/kol-data.json',{cache:'no-store'})
 if(!response.ok)throw Error()
 rows=await response.json()
 if(!rows.every(r=>valid(r.handle)&&/^\d+$/.test(r.id)&&/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(r.mint)&&r.reference.startsWith('https://')&&r.points.every(p=>!p||p.source.startsWith('https://data.binance.vision/'))))throw Error()
 const names=[...new Set(rows.map(r=>r.handle))]
 $('#names').innerHTML=names.map(h=>'<option value="'+h+'"></option>').join('')
 $('#picks').innerHTML='<small>Reviewed accounts · </small>'+names.map(link).join(' ')
 $('#board').innerHTML=ranks(rows).map((r,i)=>'<p>'+(i+1)+'. '+link(r.handle)+' · '+pct(r.score)+' · '+r.n+' tokens</p>').join('')||'<b>No qualifying accounts yet</b>'
 render()
}catch{$('#status').textContent='Unable to load reviewed records. Please refresh.'}
