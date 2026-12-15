<script setup lang="ts">
import { Loading } from "@element-plus/icons-vue";
import ThemePicker from "../components/ThemePicker.vue";
import { ref, onMounted, onBeforeUnmount } from "vue";
import { useRoute, useRouter } from "vue-router";
import { api, run } from "../api";
import { bootstrap,state } from "../store";
import {dingAutoLoginGate,requestDingAuthCode,DingLoginCancelled,isDingTalkClient,dingWebLoginError,type DingSdk} from '../utils/dingLogin';
import { rememberDingTask, taskLoginTarget } from "../utils/taskLoginTarget";
const router=useRouter(),route=useRoute(),username=ref(''),password=ref(''),busy=ref(false),dingBusy=ref(false),
  testAccounts=ref<{id:string;name:string;role:string;source:string}[]>([]),
  ding=ref<{enabled:boolean;corp_id:string}>();
const dingClient=isDingTalkClient(navigator.userAgent);
const loginError=ref('');
let alive=true,attempt=0;
onBeforeUnmount(()=>{alive=false;attempt++;});
async function login(){
  if(busy.value||dingBusy.value)return;
  loginError.value='';
  // 前端输入校验：账号或密码为空直接前台提醒，不发后台请求。
  if(!username.value.trim()){loginError.value='请输入账号';return;}
  if(!password.value){loginError.value='请输入密码';return;}
  attempt++;busy.value=true;
  try{await api('/login','POST',{username:username.value,password:password.value});await bootstrap();await router.replace(taskLoginTarget(route.query.next) ?? '/home');}
  catch(error){
    // 登录失败改为卡片内样式化提示（13700），不再弹出全局 toast。
    const raw=error instanceof Error?error.message:'登录失败，请稍后再试';
    loginError.value=raw.indexOf('无效')>=0?'账号或密码不正确，请确认后重试':raw;
  }
  finally{busy.value=false;}
}
onMounted(()=>{
  loginError.value=dingWebLoginError(route.query.ding_error);
  if(route.query.ding_error){
    const {ding_error,...query}=route.query;
    void router.replace({path:'/login',query});
  }
  // Production auto-login depends on DingTalk configuration, not test shortcuts.
  void run(async()=>{
    const configuration=await api<{enabled:boolean;corp_id:string}>('/ding/config');
    if(!alive)return;
    ding.value=configuration;
    if(!loginError.value&&dingAutoLoginGate.begin({userAgent:navigator.userAgent,enabled:configuration.enabled,corpId:configuration.corp_id,suppressed:state.dingAutoLoginSuppressed}))void dingLogin();
  });
  if (import.meta.env.PROD) return;
  void run(async()=>{const accounts=await api<typeof testAccounts.value>('/test-login');if(alive)testAccounts.value=accounts;});
});
async function quickLogin(id:string){
  if(busy.value||dingBusy.value)return;
  loginError.value='';
  attempt++;busy.value=true;
  try{await run(async()=>{await api('/test-login/'+id,'POST');await bootstrap();await router.replace(taskLoginTarget(route.query.next) ?? '/home');});}
  finally{busy.value=false;}
}
function currentSdk(){return (window as unknown as {dd?:DingSdk}).dd;}
async function loadDingSdk():Promise<DingSdk>{
  const loaded=currentSdk();if(typeof loaded?.ready==='function'&&typeof loaded?.runtime?.permission?.requestAuthCode==='function')return loaded;
  return new Promise((resolve,reject)=>{
    let script=document.querySelector<HTMLScriptElement>('#ding-sdk');
    const created=!script;
    if(!script){script=document.createElement('script');script.id='ding-sdk';script.src='https://g.alicdn.com/dingding/dingtalk-jsapi/3.0.12/dingtalk.open.js';}
    const element=script;
    const cleanup=()=>{clearTimeout(timer);element.removeEventListener('load',success);element.removeEventListener('error',failure);};
    const failure=()=>{cleanup();element.remove();reject(new Error('钉钉组件加载失败，请重试或使用账号登录'));};
    const success=()=>{const sdk=currentSdk();if(typeof sdk?.ready!=='function'||typeof sdk?.runtime?.permission?.requestAuthCode!=='function'){failure();return;}cleanup();resolve(sdk);};
    const timer=setTimeout(failure,15000);
    element.addEventListener('load',success,{once:true});element.addEventListener('error',failure,{once:true});
    if(created)document.head.append(element);
  });
}
async function dingLogin(){
  if(busy.value||dingBusy.value||!ding.value?.enabled||!ding.value.corp_id)return;
  loginError.value='';
  const token=++attempt,isCurrent=()=>alive&&token===attempt;
  let redirecting=false;
  dingBusy.value=true;
  try{
    if(!dingClient){
      const {url}=await api<{url:string}>('/ding/web/start','POST',{});
      if(isCurrent()){rememberDingTask(route.query.next);window.location.assign(url);redirecting=true;}
      return;
    }
    const sdk=await loadDingSdk();if(!isCurrent())return;
    const code=await requestDingAuthCode(sdk,ding.value.corp_id,isCurrent);if(!isCurrent())return;
    await api('/ding/login','POST',{code});if(!isCurrent())return;
    await bootstrap();if(isCurrent())await router.replace(taskLoginTarget(route.query.next) ?? '/home');
  }catch(error){if(isCurrent()&&!(error instanceof DingLoginCancelled))await run(async()=>{throw error;});}
  finally{if(token===attempt&&!redirecting)dingBusy.value=false;}
}
</script>
<template>
  <div class="login">
    <div class="login-theme"><ThemePicker /></div>
    <aside class="login-visual" aria-hidden="true">
      <div class="login-visual-top">
        <div class="login-visual-brand"><b class="logo">P</b><span>PMS · 项目协同平台</span></div>
        <h1>把协作<br />落在每一步。</h1>
        <p>面向全公司的项目协同平台：项目、任务、迭代与交付记录汇聚在一个工作空间，让团队始终对齐同一份进度。</p>
        <ul class="login-points">
          <li><i />项目全周期视图：列表 · 看板 · 甘特图 · 日历</li>
          <li><i />任务状态与字段按业务自定义</li>
          <li><i />企业统计与经营分析实时汇总</li>
        </ul>
      </div>
      <div class="login-visual-foot">© 2026 江苏是为科技有限公司 · 内部协同平台</div>
    </aside>
    <section class="login-card">
      <div class="brand"><b class="logo">P</b><span>项目协同</span></div>
      <h1>欢迎回来</h1>
      <p class="muted">使用公司账号登录，进入你的项目工作空间。</p>
      <el-alert v-if="loginError" :title="loginError" type="error" :closable="false" show-icon class="login-error" />
      <el-form label-position="top" :disabled="dingBusy || busy" @submit.prevent="login"
        ><el-form-item label="账号" required
          ><el-input v-model="username" autocomplete="username" /></el-form-item
        ><el-form-item label="密码" required
          ><el-input
            v-model="password"
            type="password"
            show-password
            autocomplete="current-password" /></el-form-item
        ><el-button type="primary" native-type="submit" :loading="busy" :disabled="dingBusy"
          >登录工作空间 →</el-button
        ></el-form
      ><el-button
        v-if="ding?.enabled && ding.corp_id"
        class="ding-login-button"
        :loading="dingBusy"
        :disabled="busy || dingBusy"
        @click="dingLogin"
        >{{ dingClient ? '钉钉免登' : '钉钉扫码登录' }}</el-button
      >
      <p v-if="dingClient && dingBusy" class="ding-login-status" role="status">
        <el-icon class="is-loading" aria-hidden="true"><Loading /></el-icon>
        <span>正在使用钉钉身份登录…</span>
      </p>
      <div v-if="testAccounts.length" class="test-logins">
        <p class="hint">测试快捷登录</p>
        <el-button
          v-for="a in testAccounts"
          :key="a.id"
          :disabled="busy || dingBusy"
          @click="quickLogin(a.id)"
          >{{ a.source === 'dingtalk' ? '钉钉' : '本地' }} · {{ a.name }}</el-button
        >
      </div>
      <p class="hint" style="margin: 25px 0 0">
        初始登录信息请联系系统管理员。
      </p>
    </section>
  </div>
</template>
<style scoped>
.ding-login-button {margin-top:16px;}
.ding-login-status {display:flex;align-items:center;gap:8px;margin:8px 0 0;font-size:14px;line-height:22px;}
.login-error {margin-bottom:16px;border-radius:8px;}
</style>
