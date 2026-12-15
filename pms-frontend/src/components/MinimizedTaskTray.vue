<script setup lang="ts">
import {watch} from 'vue';
import {useRouter} from 'vue-router';
import {Close} from '@element-plus/icons-vue';
import {state} from '../store';
import {minimizedTasks,removeMinimizedTask,type MinimizedTask} from '../utils/minimizedTasks';
const router=useRouter();
watch(()=>state.me?.id,()=>minimizedTasks.splice(0));
async function restore(task:MinimizedTask){await router.push({path:'/project/'+task.projectId,query:{tab:'list',task:task.id}});removeMinimizedTask(task.id);}
</script>
<template><aside v-if="state.me && minimizedTasks.length" class="minimized-task-tray" aria-label="最小化的任务"><div v-for="task in minimizedTasks" :key="task.id" class="minimized-task"><el-button text :title="task.title" :aria-label="'恢复任务：'+task.title" @click="restore(task)">{{task.title}}</el-button><el-button text :icon="Close" :aria-label="'关闭最小化任务：'+task.title" @click="removeMinimizedTask(task.id)"/></div></aside></template>
<style scoped>
.minimized-task-tray{position:fixed;right:16px;bottom:16px;z-index:1998;display:flex;gap:8px;max-width:calc(100vw - 32px);overflow-x:auto;padding:4px;background:var(--el-bg-color);border:1px solid var(--el-border-color);border-radius:4px;box-shadow:var(--el-box-shadow-light)}
.minimized-task{display:flex;align-items:center;flex:none;max-width:240px;border-right:1px solid var(--el-border-color-light)}
.minimized-task>.el-button{margin:0;height:32px;min-width:32px;font-weight:400}.minimized-task>.el-button:first-child{min-width:0;max-width:200px;justify-content:flex-start}.minimized-task :deep(.el-button>span){display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
</style>
