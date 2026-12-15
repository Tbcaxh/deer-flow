<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { api, run } from '../api';
interface Config {corp_name:string;corp_id:string;app_key:string;agent_id:string;robot_code:string;public_url:string;secret_configured:boolean;revision:string}
const config = ref<Config>({corp_name:'',corp_id:'',app_key:'',agent_id:'',robot_code:'',public_url:'',secret_configured:false,revision:'0'}), secret = ref(''), busy = ref(false), status = ref('');
const emit = defineEmits<{configured:[value:boolean]}>();
async function load(){ await run(async()=>{config.value=await api<Config>('/settings/dingtalk');secret.value='';}); }
onMounted(load);
async function save(){
  if (!config.value) return;
  busy.value=true;
  await run(async()=>{
    const {secret_configured,...values}=config.value!;
    config.value=await api<Config>('/settings/dingtalk','PATCH',{...values,app_secret:secret.value});
    secret.value='';status.value='配置已保存，修改立即生效';
    emit('configured',Boolean(config.value.app_key && config.value.secret_configured));
  },'钉钉配置已保存');busy.value=false;
}
async function test(){busy.value=true;await run(async()=>{await api('/settings/dingtalk/test','POST',{});status.value='已保存的应用凭证连接成功';},'钉钉凭证连接成功');busy.value=false;}
</script>
<template>
  <el-form v-if="config" label-position="top" class="ding-config-form" autocomplete="off" @submit.prevent>
    <div class="ding-config-grid">
      <el-form-item label="企业名称"><el-input v-model="config.corp_name" placeholder="如：是为科技" maxlength="120" /></el-form-item>
      <el-form-item label="企业标识"><el-input v-model="config.corp_id" placeholder="ding…" /></el-form-item>
      <el-form-item label="应用标识"><el-input v-model="config.app_key" autocomplete="off" /></el-form-item>
      <el-form-item label="应用编号"><el-input v-model="config.agent_id" inputmode="numeric" /></el-form-item>
      <el-form-item label="机器人编码"><el-input v-model="config.robot_code" placeholder="留空时使用应用标识" /></el-form-item>
      <el-form-item label="应用密钥"><el-input v-model="secret" type="password" show-password autocomplete="new-password" :placeholder="config.secret_configured ? '已配置；留空保持不变' : '请输入应用密钥'" /></el-form-item>
    </div>
    <el-form-item label="平台访问地址"><el-input v-model="config.public_url" placeholder="https://你的平台域名" /><span class="hint">用于钉钉卡片的跳转地址，请填写用户可访问的 平台地址。</span></el-form-item>
    <div class="ding-config-actions"><el-button type="primary" :loading="busy" @click="save">保存钉钉配置</el-button><el-button :disabled="busy || !config.secret_configured || !config.app_key" @click="test">测试已保存凭证</el-button></div>
    <p class="hint">应用密钥保存后不回显；留空不会覆盖现有密钥。</p>
    <p v-if="status" class="hint" role="status">{{ status }}</p>
  </el-form>
</template>
<style scoped>
.ding-config-form {margin:16px 0;}
.ding-config-grid {display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:0 16px;}
.ding-config-actions {display:flex;gap:8px;flex-wrap:wrap;}
.ding-config-actions .el-button {margin:0;}
@media(max-width:760px){.ding-config-grid {grid-template-columns:minmax(0,1fr);}}
</style>
