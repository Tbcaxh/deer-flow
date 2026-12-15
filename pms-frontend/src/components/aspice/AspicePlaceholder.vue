<script setup lang="ts">
import { ElMessage } from "element-plus";
import { Collection, Plus, Reading } from "@element-plus/icons-vue";
const props = defineProps<{ type: "design" | "baseline" }>();
const meta = {
  design: { icon: Reading, title: "设计资料库", hint: "设计资料库暂为空，用于存放架构设计、原理图等设计资料。" },
  baseline: { icon: Collection, title: "基线管理", hint: "基线管理本期暂未开放" },
}[props.type];
function notice() { ElMessage.info("设计资料库本期未开放"); }
</script>
<template>
  <div class="aspice-page">
    <div class="aspice-page-head"><div><h1><el-icon><component :is="meta.icon" /></el-icon>{{ meta.title }}</h1></div><div v-if="type === 'design'" class="aspice-actions"><el-button type="primary" :icon="Plus" @click="notice">添加资料</el-button></div></div>
    <div class="aspice-empty-page"><el-empty :description="meta.hint" :image-size="64" /></div>
  </div>
</template>
