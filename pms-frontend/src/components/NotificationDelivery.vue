<script setup lang="ts">
import {ref,reactive,onMounted} from 'vue';
import {api,run} from '../api';
import {deliveryStatusNames} from '../utils/labels';
import {formatDate,state} from '../store';
import type {Outbox} from '../types';
const rows=ref<Outbox[]>([]),busy=ref(false),offset=ref(0),dates=ref<string[]>([]);
const filters=reactive({q:'',status:'',project_id:'',channel:''});
async function load(reset=false){if(reset)offset.value=0;busy.value=true;await run(async()=>{const params=new URLSearchParams({...filters,offset:String(offset.value),limit:'100'});if(dates.value?.length===2){params.set('start',dates.value[0]+'T00:00:00');params.set('end',dates.value[1]+'T23:59:59');}rows.value=await api('/outbox?'+params)});busy.value=false;}
function reset(){Object.assign(filters,{q:'',status:'',project_id:'',channel:''});dates.value=[];load(true);}
onMounted(()=>load());
</script>
<template><section class="panel"><div class="section-head"><h2>通知发送记录</h2><el-button :loading="busy" @click="load()">刷新</el-button></div><p class="hint">“已受理”表示钉钉已接收请求；超时或中断不自动重发。</p>
<div class="delivery-filters"><el-input v-model="filters.q" placeholder="搜索通知或备注" clearable @keyup.enter="load(true)"/><el-select v-model="filters.status" placeholder="全部状态" clearable><el-option v-for="(name,key) in deliveryStatusNames" :key="key" :value="key" :label="name"/></el-select><el-select v-model="filters.project_id" placeholder="全部项目" clearable filterable><el-option v-for="p in state.projects" :key="p.id" :value="p.id" :label="p.name"/></el-select><el-select v-model="filters.channel" placeholder="全部通道" clearable><el-option label="群卡片" value="group"/><el-option label="个人消息" value="personal"/></el-select><el-date-picker v-model="dates" type="daterange" value-format="YYYY-MM-DD" start-placeholder="开始日期" end-placeholder="结束日期"/><el-button type="primary" :loading="busy" @click="load(true)">筛选</el-button><el-button @click="reset">重置</el-button></div>
<el-table :data="rows" v-loading="busy"><el-table-column prop="title" label="通知" min-width="280"/><el-table-column label="状态" width="140"><template #default="{row}">{{deliveryStatusNames[row.status]||'其他状态'}}</template></el-table-column><el-table-column label="通道" width="100"><template #default="{row}">{{row.chat_id?'群卡片':'个人消息'}}</template></el-table-column><el-table-column label="时间" width="180"><template #default="{row}">{{formatDate(row.created_at)}}</template></el-table-column><el-table-column prop="error" label="备注" min-width="180"/></el-table><div class="toolbar"><el-button :disabled="offset===0||busy" @click="offset-=100;load()">上一页</el-button><span>第 {{offset/100+1}} 页</span><el-button :disabled="rows.length<100||busy" @click="offset+=100;load()">下一页</el-button></div></section></template>
<style scoped>.delivery-filters{display:flex;gap:12px;flex-wrap:wrap;margin:18px 0;}.delivery-filters>.el-input,.delivery-filters>.el-select{width:190px;flex:none;}.delivery-filters :deep(.el-date-editor){flex:none;width:300px;max-width:100%;}.toolbar{margin-top:16px;}</style>
