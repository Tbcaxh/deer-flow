<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";
import { DataAnalysis, Document, Grid, Histogram, List } from "@element-plus/icons-vue";
import { aspiceApi, formatAspiceDate, statusColors, statusNames, type ReqOverviewData, type RequirementType } from "../../utils/aspiceApi";

const props = defineProps<{ projectId: string; refreshKey: number }>();
const emit = defineEmits<{ select: [key: string]; openItem: [kind: "req", id: string] }>();
const data = ref<ReqOverviewData>();
const loading = ref(false);
const error = ref("");
let sequence = 0;
const cards = [
  { key: "all", label: "全部需求", target: "req-overview" },
  { key: "str", label: "涉众需求", target: "StR" },
  { key: "sys", label: "系统需求", target: "SYS" },
  { key: "swr", label: "软件需求", target: "SWR" },
  { key: "hwr", label: "硬件需求", target: "HWR" },
];
const total = computed(() => data.value?.statusDist.reduce((sum, row) => sum + row.count, 0) || 0);
const categoryTotal = computed(() => data.value?.categoryDist.reduce((sum, row) => sum + row.count, 0) || 0);
async function load() {
  if (!props.projectId) return;
  const request = ++sequence; loading.value = true; error.value = "";
  try { const result = await aspiceApi.reqOverview(props.projectId); if (request === sequence) data.value = result; }
  catch (reason) { if (request === sequence) error.value = reason instanceof Error ? reason.message : "需求概览加载失败"; }
  finally { if (request === sequence) loading.value = false; }
}
function openActivity(id: string) { emit("openItem", "req", id); }
onMounted(load);
watch(() => [props.projectId, props.refreshKey], load);
</script>

<template>
  <div class="aspice-page">
    <div class="aspice-page-head"><div><h1><el-icon><DataAnalysis /></el-icon>需求概览</h1><p class="aspice-description">需求规模、状态流转与最近修订动态</p></div></div>
    <el-alert v-if="error" class="aspice-load-error" :title="error" type="error" show-icon :closable="false" />
    <el-skeleton v-if="loading && !data" :rows="7" animated class="aspice-card" style="padding:24px" />
    <template v-if="data">
      <div class="aspice-stats five">
        <button v-for="card in cards" :key="card.key" class="aspice-stat" @click="emit('select', card.target)">
          <span class="aspice-stat-icon"><el-icon><Grid v-if="card.key === 'all'" /><Document v-else /></el-icon></span>
          <span class="aspice-stat-copy"><small>{{ card.label }}</small><strong>{{ data.counts[card.key as keyof ReqOverviewData['counts']] }}</strong></span>
        </button>
      </div>
      <div class="aspice-two-col">
        <div>
          <h2 class="aspice-section-title"><el-icon><List /></el-icon>最近动态<small>需求创建、修订与升版记录</small></h2>
          <section class="aspice-card"><div v-if="data.activity.length" class="aspice-activity">
            <div v-for="row in data.activity" :key="row.id + row.at" class="aspice-activity-item"><span class="aspice-activity-dot" /><div class="aspice-activity-text"><b>{{ row.operator_name || '系统' }}</b> {{ row.action || '更新了' }} <button class="aspice-link aspice-number" @click="openActivity(row.id)">{{ row.id }}</button><br>{{ row.change_note || row.title || '—' }}</div><time class="aspice-activity-time">{{ formatAspiceDate(row.at) }}</time></div>
          </div><div v-else class="aspice-empty">暂无动态</div></section>
        </div>
        <div>
          <h2 class="aspice-section-title"><el-icon><Histogram /></el-icon>状态分布<small>当前需求流转情况</small></h2>
          <section class="aspice-card"><div class="aspice-distribution">
            <div v-for="row in data.statusDist" :key="row.status" class="aspice-distribution-row"><span>{{ statusNames[row.status] }}</span><el-progress :percentage="total ? Math.round(row.count / total * 100) : 0" :show-text="false" :stroke-width="6" :color="statusColors[row.status]" /><span class="aspice-distribution-value">{{ row.count }}</span></div>
          </div></section>
        </div>
      </div>
      <h2 class="aspice-section-title"><el-icon><Grid /></el-icon>类型分布<small>按需求业务类型统计</small></h2>
      <section class="aspice-card"><div class="aspice-distribution">
        <div v-for="row in data.categoryDist" :key="row.category" class="aspice-distribution-row"><span>{{ row.name || row.category }}</span><el-progress :percentage="categoryTotal ? Math.round(row.count / categoryTotal * 100) : 0" :show-text="false" :stroke-width="6" /><span class="aspice-distribution-value">{{ row.count }}</span></div>
        <div v-if="!data.categoryDist.length" class="aspice-empty">暂无类型数据</div>
      </div></section>
    </template>
  </div>
</template>
