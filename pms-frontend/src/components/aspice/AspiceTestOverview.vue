<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";
import { CircleCheck, DataAnalysis, Grid, Histogram, List, Tickets } from "@element-plus/icons-vue";
import { aspiceApi, formatAspiceDate, resultNames, type TestOverviewData } from "../../utils/aspiceApi";

const props = defineProps<{ projectId: string; refreshKey: number }>();
const emit = defineEmits<{ select: [key: string]; openItem: [kind: "tc", id: string] }>();
const data = ref<TestOverviewData>();
const loading = ref(false);
const error = ref("");
let sequence = 0;
const cards = [
  { key: "all", label: "全部用例", target: "test-overview" },
  { key: "sysi", label: "系统集成测试用例", target: "SYS.4" },
  { key: "sysq", label: "系统合格性测试用例", target: "SYS.5" },
  { key: "swe", label: "软件测试用例", target: "SWE.6" },
  { key: "hwe", label: "硬件测试用例", target: "HWE.4" },
];
const resultColors: Record<string, string> = { "": "#8a97a8", Running: "#d59a3d", Passed: "#36a36a", Failed: "#d95d55" };
const total = computed(() => data.value?.resultDist.reduce((sum, row) => sum + row.count, 0) || 0);
async function load() {
  if (!props.projectId) return;
  const request = ++sequence; loading.value = true; error.value = "";
  try { const result = await aspiceApi.testOverview(props.projectId); if (request === sequence) data.value = result; }
  catch (reason) { if (request === sequence) error.value = reason instanceof Error ? reason.message : "测试概览加载失败"; }
  finally { if (request === sequence) loading.value = false; }
}
onMounted(load);
watch(() => [props.projectId, props.refreshKey], load);
</script>

<template>
  <div class="aspice-page">
    <div class="aspice-page-head"><div><h1><el-icon><DataAnalysis /></el-icon>测试概览</h1><p class="aspice-description">测试用例规模、分类与执行动态</p></div></div>
    <el-alert v-if="error" class="aspice-load-error" :title="error" type="error" show-icon :closable="false" />
    <el-skeleton v-if="loading && !data" :rows="7" animated class="aspice-card" style="padding:24px" />
    <template v-if="data">
      <div class="aspice-stats five">
        <button v-for="card in cards" :key="card.key" class="aspice-stat" @click="emit('select', card.target)">
          <span class="aspice-stat-icon"><el-icon><Grid v-if="card.key === 'all'" /><Tickets v-else /></el-icon></span>
          <span class="aspice-stat-copy"><small>{{ card.label }}</small><strong>{{ data.counts[card.key as keyof TestOverviewData['counts']] }}</strong></span>
        </button>
      </div>
      <div class="aspice-two-col">
        <div><h2 class="aspice-section-title"><el-icon><List /></el-icon>最近动态<small>用例修订与执行结果</small></h2>
          <section class="aspice-card"><div v-if="data.activity.length" class="aspice-activity"><div v-for="row in data.activity" :key="row.id + row.at" class="aspice-activity-item"><span class="aspice-activity-dot" /><div class="aspice-activity-text"><b>{{ row.operator_name || '系统' }}</b> {{ row.action || '更新了' }} <button class="aspice-link aspice-number" @click="emit('openItem', 'tc', row.id)">{{ row.id }}</button><br>{{ row.change_note || row.title || '—' }}</div><time class="aspice-activity-time">{{ formatAspiceDate(row.at) }}</time></div></div><div v-else class="aspice-empty">暂无动态</div></section>
        </div>
        <div><h2 class="aspice-section-title"><el-icon><CircleCheck /></el-icon>执行结果分布<small>当前验证进度</small></h2>
          <section class="aspice-card"><div class="aspice-distribution"><div v-for="row in data.resultDist" :key="row.result || 'empty'" class="aspice-distribution-row"><span>{{ resultNames[row.result] }}</span><el-progress :percentage="total ? Math.round(row.count / total * 100) : 0" :show-text="false" :stroke-width="6" :color="resultColors[row.result]" /><span class="aspice-distribution-value">{{ row.count }}</span></div></div></section>
        </div>
      </div>
    </template>
  </div>
</template>
