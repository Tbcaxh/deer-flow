import './notificationAlerts.css';
import {createApp,h,onMounted,onUnmounted,reactive,watch} from 'vue';
import {useRouter} from 'vue-router';
import {api,run} from '../api';
import NotificationAlertList from '../components/NotificationAlertList.vue';
import {openNotification} from './notificationNavigation';
import {mergeNotificationReads} from './notificationReadState';
import {state} from '../store';
import type {Notice} from '../types';

export const NOTIFICATION_ALERT_DURATION=6000;
export interface NotificationAlertItem{id:string;title:string;notice:Notice;open:()=>void;dismiss:()=>void}

// One poller; every new notice has its own lifetime and its own row.
export function useNotificationAlerts(){
  const router=useRouter();
  let timer:ReturnType<typeof setInterval>|undefined;
  let stopWatching:(()=>void)|undefined;
  let generation=0,inFlight=false,initialized=false;
  let seen=new Set<string>();
  let host:HTMLDivElement|undefined,app:ReturnType<typeof createApp>|undefined;
  const alerts=reactive<NotificationAlertItem[]>([]);
  const expiryTimers=new Map<string,ReturnType<typeof setTimeout>>();
  function showNotice(notice:Notice){
    if(!state.me)return;
    const current=generation,userId=state.me.id;
    function dismiss(){
      if(current!==generation || state.me?.id!==userId)return;
      const expiry=expiryTimers.get(notice.id);
      if(expiry!==undefined){clearTimeout(expiry);expiryTimers.delete(notice.id);}
      const index=alerts.findIndex(item=>item.id===notice.id);
      if(index!==-1)alerts.splice(index,1);
    }
    alerts.push({
      id:notice.id,
      title:notice.title,
      notice,
      dismiss,
      open:()=>{
        if(current!==generation || state.me?.id!==userId)return;
        dismiss();
        void run(()=>openNotification(notice,router));
      },
    });
    // Fixed lifetime: mouse hover or later polls do not restart another notice's timer.
    expiryTimers.set(notice.id,setTimeout(dismiss,NOTIFICATION_ALERT_DURATION));
  }
  function reset(){
    generation++;inFlight=false;initialized=false;seen=new Set();
    if(timer!==undefined){clearInterval(timer);timer=undefined;}
    for(const expiry of expiryTimers.values())clearTimeout(expiry);
    expiryTimers.clear();alerts.splice(0);
  }
  async function poll(){
    if(!state.me || inFlight)return;
    const current=generation,userId=state.me.id;
    inFlight=true;
    try{
      const notices=await api<Notice[]>('/notifications');
      if(current!==generation || state.me?.id!==userId)return;
      state.notices=mergeNotificationReads(notices,userId);
      for(const notice of [...state.notices].reverse()){
        if(initialized && !notice.read && !seen.has(notice.id))showNotice(notice);
        seen.add(notice.id);
      }
      initialized=true;
    }catch{
      // Keep the last successful list and retry on the next interval.
    }finally{
      if(current===generation)inFlight=false;
    }
  }
  function becameVisible(){if(document.visibilityState==='visible')void poll();}
  onMounted(()=>{
    host=document.createElement('div');
    host.className='pms-notification-alert-host';document.body.appendChild(host);
    app=createApp({render:()=>h(NotificationAlertList,{items:alerts})});app.mount(host);
    stopWatching=watch(()=>state.me?.id,id=>{
      reset();
      if(id){void poll();timer=setInterval(()=>void poll(),15000);}
    },{immediate:true});
    document.addEventListener('visibilitychange',becameVisible);
  });
  onUnmounted(()=>{
    stopWatching?.();reset();app?.unmount();host?.remove();
    document.removeEventListener('visibilitychange',becameVisible);
  });
}
