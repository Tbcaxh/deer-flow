<script setup lang="ts">
import {ref} from 'vue';
import UserAvatar from './UserAvatar.vue';
import {api,run} from '../api';
import {refresh} from '../store';
import type {User} from '../types';
const props=defineProps<{user:Partial<User>}>();const busy=ref(false);
const emit=defineEmits<{updated:[url:string]}>();
async function upload(event:Event){const input=event.target as HTMLInputElement,file=input.files?.[0];if(!file||!props.user.id)return;busy.value=true;await run(async()=>{const body=new FormData();body.append('file',file);const r=await api<{avatar_url:string}>('/users/'+props.user.id+'/avatar','POST',body);emit('updated',r.avatar_url);await refresh()},'头像已更新');input.value='';busy.value=false}
</script>
<template><div class="avatar-upload"><UserAvatar :user="{name:user.name||'用户',avatar_url:user.avatar_url}" :size="56"/><span v-if="user.ding_id" class="hint">由钉钉同步头像</span><label v-else-if="user.id" class="avatar-upload-label">{{busy?'正在上传…':'上传头像'}}<input type="file" accept="image/png,image/jpeg,image/webp" :disabled="busy" @change="upload"/></label><span v-else class="hint">创建用户后可上传头像</span></div></template>
<style scoped>.avatar-upload{display:flex;align-items:center;gap:14px}.avatar-upload-label{position:relative;color:var(--el-color-primary);cursor:pointer}.avatar-upload-label input{position:absolute;inset:0;opacity:0;width:100%;cursor:pointer}</style>
