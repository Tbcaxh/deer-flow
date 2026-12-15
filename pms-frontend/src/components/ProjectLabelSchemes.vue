<script setup lang="ts">
import { ref, watch, onMounted } from 'vue';
import type { Project, LabelScheme } from '../types';
import { api, run } from '../api';
const props = defineProps<{ project: Project }>(), emit = defineEmits<{ (e: 'saved'): void }>();
const catalog = ref<LabelScheme[]>([]), assignments = ref<Record<string, string>>({}), busy = ref(false);
watch(() => props.project, p => { assignments.value = Object.fromEntries(Object.entries(p.label_schemes || {}).map(([tid, s]) => [tid, s.id])); }, { immediate: true });
onMounted(() => run(async () => { catalog.value = await api('/label-schemes'); }));
async function save() {
  if (busy.value) return;
  busy.value = true;
  try {
    await run(async () => {
      await api('/projects/' + props.project.id + '/label-schemes', 'PATCH', { _version: props.project._version, assignments: assignments.value });
      emit('saved');
    }, '项目标签方案已保存');
  } finally { busy.value = false; }
}
</script>
<template>
  <section class="project-label-settings">
    <p class="hint">此配置仅对本项目生效。未选择方案时不能填写标签；选择方案后只能使用方案内的标签。已有历史标签保留显示。</p>
    <el-table :data="project.types" empty-text="本项目暂无任务类型">
      <el-table-column prop="name" label="任务类型" min-width="120" />
      <el-table-column label="标签方案" min-width="200"><template #default="{ row }"><el-select v-model="assignments[row.id]" clearable placeholder="未配置（不可填写标签）" :aria-label="row.name+'的标签方案'"><el-option v-for="scheme in catalog" :key="scheme.id" :label="scheme.name" :value="scheme.id" /></el-select></template></el-table-column>
    </el-table>
    <div v-if="!project.archived_at" class="settings-actions"><el-button type="primary" :loading="busy" @click="save">保存标签方案</el-button></div>
  </section>
</template>
<style scoped>
.project-label-settings>.hint{margin:0 0 16px;font-size:12px;line-height:18px}
.settings-actions{margin-top:16px}
</style>
