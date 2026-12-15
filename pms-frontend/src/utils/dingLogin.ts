export interface DingSdk {
  ready: (callback:()=>void)=>void;
  runtime: {permission:{requestAuthCode:(options:{corpId:string;onSuccess:(result:{code:string})=>void;onFail:()=>void})=>void}};
}
export function isDingTalkClient(userAgent:string){return /\bDingTalk\b/i.test(userAgent);}
export function dingWebLoginError(value:unknown){
  const messages:Record<string,string>={
    state:'钉钉登录已过期或校验失败，请重新扫码登录。',
    denied:'已取消钉钉登录，可重新扫码或使用账号登录。',
    account:'此钉钉账号尚未同步、已停用或未获准登录，请联系管理员。',
    unavailable:'钉钉登录暂时不可用，请重试或联系管理员检查应用配置。',
  };
  return typeof value==='string' ? (Object.hasOwn(messages,value) ? messages[value] : messages.unavailable) : '';
}
// This gate lives only in the current document. Reopening the workbench entry
// loads a fresh document; a manual logout must not cause an immediate loop.
export function createDingAutoLoginGate(){
  let attempted=false;
  return {begin(options:{userAgent:string;enabled:boolean;corpId:string;suppressed:boolean}){
    if(attempted||options.suppressed||!options.enabled||!options.corpId||!isDingTalkClient(options.userAgent))return false;
    attempted=true;return true;
  }};
}
export const dingAutoLoginGate=createDingAutoLoginGate();
export class DingLoginCancelled extends Error {}
export function requestDingAuthCode(sdk:DingSdk,corpId:string,active:()=>boolean,timeoutMs=15000):Promise<string>{
  return new Promise((resolve,reject)=>{
    let settled=false,requested=false;
    const finish=(error:Error|null,code='')=>{if(settled)return;settled=true;clearTimeout(timer);error?reject(error):resolve(code);};
    const current=()=>{if(active())return true;finish(new DingLoginCancelled());return false;};
    const timer=setTimeout(()=>finish(new Error('钉钉免登超时，请重试或使用账号登录')),timeoutMs);
    try{
      sdk.ready(()=>{
        if(settled||requested||!current())return;
        requested=true;
        try{sdk.runtime.permission.requestAuthCode({corpId,onSuccess:result=>{if(settled||!current())return;finish(result.code?null:new Error('钉钉未返回免登码'),result.code);},onFail:()=>finish(new Error('钉钉免登失败，请检查应用配置'))});}
        catch(error){finish(error instanceof Error?error:new Error('钉钉免登失败'));}
      });
    }catch(error){finish(error instanceof Error?error:new Error('钉钉免登失败'));}
  });
}
