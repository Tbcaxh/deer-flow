export const CURRENT_VIEWER = '@me';
export function isPersonnelField(key:string):boolean {
  return ['owner','created_by','participants'].includes(key);
}
type Person={id:string;name:string};
export function personnelFilterValue(value:string,multiple:boolean,users:Person[]):string|string[] {
  const resolve=(token:string)=>{
    const matches=users.filter(user=>user.name===token);
    return users.some(user=>user.id===token)||token===CURRENT_VIEWER?token:matches.length===1?matches[0]!.id:token;
  };
  return multiple?value.split(/[、,，;\n]/).map(token=>resolve(token.trim())).filter(Boolean):resolve(value);
}
// Resolve the saved viewer token for each evaluation, so shared views follow their viewer.
export function matchPersonnelFilter(original:unknown,operator:string,value:string,viewerId:string|undefined,users:Person[]):boolean {
  const actual=(Array.isArray(original)?original:[original]).filter(id=>id!==null&&id!==undefined&&id!=='').map(String);
  if(operator==='empty')return !actual.length;
  if(operator==='filled')return !!actual.length;
  const tokens=(['in','notin'].includes(operator)?value.split(/[、,，;\n]/):[value]).map(token=>token.trim()).filter(Boolean);
  const found=tokens.some(token=>{
    if(token===CURRENT_VIEWER)return !!viewerId&&actual.includes(viewerId);
    if(actual.includes(token))return true;
    if(users.some(user=>user.id===token))return false;
    // Keep historical name-based filters usable without confusing equal display names with IDs.
    return actual.some(id=>{const name=users.find(user=>user.id===id)?.name;return !!name&&(['contains','notcontains'].includes(operator)?name.includes(token):name===token);});
  });
  if(['ne','notin','notcontains'].includes(operator))return !found;
  return found;
}
