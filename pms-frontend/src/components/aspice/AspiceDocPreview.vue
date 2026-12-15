<script setup lang="ts">
import { ref, watch } from "vue";
import { ElMessage } from "element-plus";
import { aspiceApi, formatAspiceDate, type AspiceDocument } from "../../utils/aspiceApi";

const props = defineProps<{ modelValue: boolean; projectId: string; documentId: string }>();
const emit = defineEmits<{ "update:modelValue": [value: boolean]; visited: [] }>();
const document = ref<AspiceDocument>();
const loading = ref(false);
const error = ref("");
let sequence = 0;
async function load() {
  if (!props.documentId) return;
  const request = ++sequence; loading.value = true; error.value = ""; document.value = undefined;
  try {
    const result = await aspiceApi.getDocument(props.documentId);
    if (request !== sequence) return;
    document.value = result;
    try { await aspiceApi.recordView(props.projectId, "doc", props.documentId); if (request === sequence) emit("visited"); }
    catch (reason) { ElMessage.warning(`文档已打开，但最近访问记录失败：${reason instanceof Error ? reason.message : "未知错误"}`); }
  } catch (reason) { if (request === sequence) error.value = reason instanceof Error ? reason.message : "文档加载失败"; }
  finally { if (request === sequence) loading.value = false; }
}
watch(() => [props.modelValue, props.documentId, props.projectId], () => { if (props.modelValue && props.documentId) void load(); else sequence++; }, { immediate: true });
</script>

<template>
  <el-dialog :model-value="modelValue" :title="document?.name || '文档预览'" width="min(900px,96vw)" top="3vh" @update:model-value="emit('update:modelValue', $event)">
    <div v-loading="loading" style="min-height:280px">
      <el-alert v-if="error" :title="error" type="error" show-icon :closable="false" />
      <template v-if="document">
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:16px"><el-tag>{{ document.rev }}</el-tag><el-tag type="info">{{ document.file_type }}</el-tag><span class="aspice-description">{{ document.folder_name || '文档库' }} · 更新于 {{ formatAspiceDate(document.updated_at) }}</span></div>
        <div class="aspice-paper-wrap"><article class="aspice-paper"><h1>{{ document.name.replace(/\.[^.]+$/, '') }}</h1><div class="aspice-paper-meta">{{ document.file_type }} · {{ document.rev }} · 受控原文档</div>{{ document.content || '暂无正文；导入文件仅保留文件名与类型，不解析文件内容。' }}</article></div>
      </template>
    </div>
  </el-dialog>
</template>
