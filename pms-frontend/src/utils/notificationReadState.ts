import type {Notice} from '../types';
// Reading a notification is monotonic; a GET started before the click may finish later.
const readByUser=new Map<string,Set<string>>();
export function rememberNotificationRead(userId:string,id:string){
  let ids=readByUser.get(userId);
  if(!ids){ids=new Set();readByUser.set(userId,ids);}
  ids.add(id);
}
export function mergeNotificationReads(notices:Notice[],userId?:string):Notice[]{
  const ids=userId?readByUser.get(userId):undefined;
  return notices.map(notice=>ids?.has(notice.id)?{...notice,read:true}:notice);
}
