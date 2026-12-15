<template><el-avatar :size="size" class="user-avatar"><img v-if="user?.avatar_url&&!failed" :src="user.avatar_url" :alt="user.name+'的头像'" referrerpolicy="no-referrer" loading="lazy" decoding="async" @error="failed=true"/><span v-else>{{initial}}</span></el-avatar></template>
<script setup lang="ts">
import {ref,watch,computed} from 'vue';
const props=withDefaults(defineProps<{user?:{name:string;avatar_url?:string|null};size?:number}>(),{size:28});
const failed=ref(false);watch(()=>props.user?.avatar_url,()=>failed.value=false);
// 头像只取姓名中的一个字，避免与右侧完整姓名重复显示。
const initial=computed(()=>{const name=(props.user?.name||'').trim();if(!name)return '用';return /[\u4e00-\u9fa5]/.test(name)?name.slice(-1):name.slice(0,1).toUpperCase();});
</script>
<style scoped>.user-avatar{flex:none;background:var(--el-color-primary-light-9);color:var(--el-color-primary);font-size:13px;font-weight:600;letter-spacing:0;border:1px solid color-mix(in srgb,var(--el-color-primary) 14%,transparent);vertical-align:middle}.user-avatar img{width:100%;height:100%;object-fit:cover}</style>
