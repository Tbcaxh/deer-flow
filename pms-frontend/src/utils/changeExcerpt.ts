/** Keep the changed part visible instead of showing the same leading 160 characters twice. */
export function activityExcerpt(before:string,after:string,limit=160):[string,string] {
  if(Math.max(before.length,after.length)<=limit)return [before,after];
  let prefix=0,suffix=0;
  while(prefix<Math.min(before.length,after.length)&&before[prefix]===after[prefix])prefix++;
  while(suffix<Math.min(before.length,after.length)-prefix&&before[before.length-suffix-1]===after[after.length-suffix-1])suffix++;
  const start=Math.max(0,prefix-32);
  function excerpt(value:string){
    const end=suffix>32?value.length-suffix+32:value.length;
    let result=value.slice(start,end);
    if(result.length>limit)result=result.slice(0,limit-37)+'…'+result.slice(-36);
    return (start?'…':'')+result+(end<value.length?'…':'');
  }
  return [excerpt(before),excerpt(after)];
}
