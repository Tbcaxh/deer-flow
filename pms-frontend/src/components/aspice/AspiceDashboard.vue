<script setup lang="ts">
import { onMounted, ref, watch } from "vue";
import { ArrowRight, Collection, Document, Files, FolderOpened, Histogram, List, Tickets } from "@element-plus/icons-vue";
import { aspiceApi, formatAspiceDate, peopleLabel, requirementTypes, testProcesses, type DashboardData } from "../../utils/aspiceApi";

const props = defineProps<{ projectId: string; projectName: string; refreshKey: number }>();
const emit = defineEmits<{
  navigate: [menu: "req-overview" | "test-overview" | "baselines" | "docs"];
  openItem: [kind: "req" | "tc", id: string];
  openDoc: [id: string];
}>();
const data = ref<DashboardData>();
const loading = ref(false);
const error = ref("");
let sequence = 0;
const cards = [
  { key: "req", label: "需求", icon: Document, module: "req-overview" as const },
  { key: "tc", label: "测试", icon: Tickets, module: "test-overview" as const },
  { key: "baseline", label: "基线", icon: Collection, module: "baselines" as const },
  { key: "doc", label: "文档", icon: FolderOpened, module: "docs" as const },
];
async function load() {
  if (!props.projectId) return;
  const request = ++sequence;
  loading.value = true; error.value = "";
  try {
    const result = await aspiceApi.dashboard(props.projectId);
    if (request === sequence) data.value = result;
  } catch (reason) {
    if (request === sequence) error.value = reason instanceof Error ? reason.message : "工作台加载失败";
  } finally { if (request === sequence) loading.value = false; }
}
function itemType(item: NonNullable<DashboardData["recentItems"]>[number]) {
  if (item.kind === "tc") return item.process ? testProcesses[item.process].name : "验证用例";
  return item.type ? requirementTypes[item.type].name : "需求";
}
onMounted(load);
watch(() => [props.projectId, props.refreshKey], load);
</script>

<template>
  <div class="aspice-page">
    <div class="aspice-page-head">
      <div><h1><el-icon><Histogram /></el-icon>工作台</h1><p class="aspice-description">{{ projectName }} · 继续处理最近的需求与受控文档</p></div>
      <span class="aspice-description aspice-actions">{{ new Intl.DateTimeFormat("zh-CN", { dateStyle: "full" }).format(new Date()) }}</span>
    </div>
    <el-alert v-if="error" class="aspice-load-error" :title="error" type="error" show-icon :closable="false" />
    <el-skeleton v-if="loading && !data" :rows="7" animated class="aspice-card" style="padding:24px" />
    <template v-if="data">
      <div class="aspice-stats">
        <button v-for="card in cards" :key="card.key" class="aspice-stat" @click="emit('navigate', card.module)">
          <span class="aspice-stat-icon"><el-icon><component :is="card.icon" /></el-icon></span>
          <span class="aspice-stat-copy"><small>{{ card.label }}</small><strong>{{ data.stats[card.key as keyof DashboardData['stats']] }}</strong></span>
        </button>
      </div>
      <div class="aspice-two-col">
        <section class="aspice-card">
          <div class="aspice-card-head"><el-icon><List /></el-icon>最近使用<span class="aspice-right">需求 / 用例</span></div>
          <div v-if="data.recentItems.length" class="aspice-recent-list">
            <button v-for="item in data.recentItems" :key="item.kind + item.id" class="aspice-recent-item" @click="emit('openItem', item.kind, item.id)">
              <span class="aspice-recent-icon"><el-icon><Tickets v-if="item.kind === 'tc'" /><Document v-else /></el-icon></span>
              <span class="aspice-recent-main"><span class="aspice-recent-title">{{ item.title }}</span><span class="aspice-recent-meta"><b>{{ item.id }}</b> · {{ itemType(item) }} · {{ item.rev }} · {{ peopleLabel(item.owner_names) }}</span></span>
              <time class="aspice-recent-time">{{ formatAspiceDate(item.viewed_at) }}</time><el-icon><ArrowRight /></el-icon>
            </button>
          </div>
          <div v-else class="aspice-empty">暂无最近使用的需求，打开任意需求后会记录在这里。</div>
        </section>
        <section class="aspice-card">
          <div class="aspice-card-head"><el-icon><Files /></el-icon>最近访问<span class="aspice-right">文档</span></div>
          <div v-if="data.recentDocs.length" class="aspice-recent-list">
            <button v-for="doc in data.recentDocs" :key="doc.id" class="aspice-recent-item" @click="emit('openDoc', doc.id)">
              <span class="aspice-recent-icon"><el-icon><Document /></el-icon></span>
              <span class="aspice-recent-main"><span class="aspice-recent-title">{{ doc.name }}</span><span class="aspice-recent-meta"><b>{{ doc.rev }}</b> · {{ doc.folder_name }} · {{ doc.file_type }}</span></span>
              <time class="aspice-recent-time">{{ formatAspiceDate(doc.viewed_at) }}</time><el-icon><ArrowRight /></el-icon>
            </button>
          </div>
          <div v-else class="aspice-empty">暂无最近访问的文档，打开文档预览后会记录在这里。</div>
        </section>
      </div>
    </template>
  </div>
</template>
