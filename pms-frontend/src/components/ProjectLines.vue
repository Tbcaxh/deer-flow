<script setup lang="ts">
import {vSortDrop,moveAtBoundary} from "../utils/sortDrop";
import { ref, watch, computed } from 'vue';
import { ArrowUp, ArrowDown, Delete, Plus } from '@element-plus/icons-vue';
import type { Project } from '../types';
import { api, run } from '../api';
const props = defineProps<{ project: Project }>(), emit = defineEmits<{ (e: 'saved'): void }>();
const rows = ref<{ id?: string; name: string; milestone_ids: string[] }[]>([]), dragging = ref(-1), busy = ref(false);
watch(() => props.project, p => { rows.value = JSON.parse(JSON.stringify(p.lines || [])); }, { immediate: true });
const milestones = computed(() => props.project.tasks.filter(t => t.is_milestone));
function move(from: number, to: number) {
  if (from < 0 || to < 0 || from === to || to >= rows.value.length) return;
  const [row] = rows.value.splice(from, 1);
  rows.value.splice(to, 0, row!);
}
function drop(index:number,after=false){if(dragging.value>=0)rows.value=moveAtBoundary(rows.value,rows.value[dragging.value]!,rows.value[index]!,after);dragging.value=-1;}
async function save() {
  if (busy.value) return;
  busy.value = true;
  try {
    await run(async () => {
      await api('/projects/' + props.project.id + '/lines', 'PATCH', { _version: props.project._version, lines: rows.value });
      emit('saved');
    }, '计划线已保存');
  } finally { busy.value = false; }
}
</script>
<template>
  <section class="project-lines">
    <div class="section-head"><el-button :icon="Plus" @click="rows.push({ name: '', milestone_ids: [] })">添加计划线</el-button></div>
    <div v-for="(row, index) in rows" :key="row.id || index" class="project-line-row" v-sort-drop="{active:dragging>=0,drop:(_index,after)=>drop(index,after)}">
      <span class="drag-handle" :draggable="!project.archived_at" aria-hidden="true" @dragstart="dragging = index" @dragend="dragging = -1">⠿</span>
      <el-input v-model="row.name" placeholder="计划线名称" maxlength="100" :aria-label="'第'+(index+1)+'条计划线名称'" />
      <el-select v-model="row.milestone_ids" multiple filterable collapse-tags collapse-tags-tooltip placeholder="选择此计划线的里程碑任务" :aria-label="(row.name||'第'+(index+1)+'条计划线')+'的里程碑任务'"><el-option v-for="task in milestones" :key="task.id" :label="task.title" :value="task.id" /></el-select>
      <div class="line-actions"><el-button :icon="ArrowUp" :disabled="!!project.archived_at || index === 0" :aria-label="'上移计划线：'+row.name" @click="move(index, index-1)"/><el-button :icon="ArrowDown" :disabled="!!project.archived_at || index === rows.length-1" :aria-label="'下移计划线：'+row.name" @click="move(index, index+1)"/><el-button text type="danger" :icon="Delete" :aria-label="'移除计划线：'+row.name" @click="rows.splice(index, 1)"/></div>
    </div>
    <el-empty v-if="!rows.length" description="本项目尚未设置计划线" :image-size="64" />
    <el-button v-if="!project.archived_at" type="primary" :loading="busy" @click="save">保存计划线</el-button>
  </section>
</template>
<style scoped>
.project-line-row{grid-template-columns:24px minmax(120px,1fr) minmax(200px,3fr) 112px;gap:12px}
.section-head{flex-wrap:wrap}
.section-head .hint{flex:1;min-width:220px}
.line-actions{display:flex;gap:4px}
.line-actions .el-button{width:32px;padding:0;margin:0}
@media(max-width:760px){.project-line-row{grid-template-columns:24px minmax(0,1fr) 112px;gap:8px}.project-line-row>.el-select{grid-area:2/2/auto/4}.line-actions{grid-area:1/3}.section-head .hint{min-width:0;flex-basis:100%}}
</style>
