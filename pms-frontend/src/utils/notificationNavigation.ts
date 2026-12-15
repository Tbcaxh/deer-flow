import type {Router} from 'vue-router';
import type {Notice} from '../types';
import {api} from '../api';
import {state} from '../store';
import {rememberNotificationRead} from './notificationReadState';

export function notificationTarget(notice:Notice){
  return notice.project_id?'/project/'+notice.project_id+(notice.task_id?'?task='+notice.task_id:''):'/notifications';
}
const pending=new Map<string,Promise<unknown>>();
export async function openNotification(notice:Notice,router:Pick<Router,'push'>){
  const userId=state.me?.id;
  if(!userId)return;
  if(!notice.read){
    const key=userId+':'+notice.id;
    let request=pending.get(key);
    if(!request){
      request=api('/notifications/'+encodeURIComponent(notice.id)+'/read','POST');
      pending.set(key,request);
    }
    try{await request;}finally{if(pending.get(key)===request)pending.delete(key);}
  }
  if(state.me?.id!==userId)return;
  rememberNotificationRead(userId,notice.id);
  notice.read=true;
  for(const current of state.notices)if(current.id===notice.id)current.read=true;
  await router.push(notificationTarget(notice));
}
