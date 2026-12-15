export function change(row,i){
  const a=row.points[0]?.price,b=row.points[i]?.price
  return [a,b].every(x=>Number.isFinite(x)&&x>0)?100*(b/a-1):null
}
export function ranks(rows){
  const groups=new Map(),result=[]
  for(const row of [...rows].sort((a,b)=>a.ms-b.ms)){
    if(row.kind!=='Independent'||!row.reference||!row.id)continue
    const key=row.handle.toLowerCase()
    if(!groups.has(key))groups.set(key,new Map())
    const tokens=groups.get(key)
    if(!tokens.has(row.mint))tokens.set(row.mint,change(row,2))
  }
  for(const [handle,tokens] of groups){
    const v=[...tokens.values()].filter(Number.isFinite).sort((a,b)=>a-b),n=v.length
    if(n>=3)result.push({handle,n,score:(v[Math.floor(n/2)]+v[Math.floor((n-1)/2)])/2})
  }
  return result.sort((a,b)=>b.score-a.score)
}
