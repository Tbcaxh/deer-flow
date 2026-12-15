<script setup lang="ts">
import {Close,MagicStick} from '@element-plus/icons-vue';
import AIChatPanel from './AIChatPanel.vue';
defineProps<{modelValue:boolean;projectId?:string}>();
const emit=defineEmits<{(e:'update:modelValue',value:boolean):void}>();
</script>
<template>
  <Transition name="ai-dock-slide">
    <aside v-show="modelValue" id="ai-dock" class="ai-dock" aria-label="AI助手" :aria-hidden="!modelValue" :inert="!modelValue || undefined">
      <div class="ai-dock-heading"><span><el-icon><MagicStick/></el-icon>AI助手</span><el-button text :icon="Close" aria-label="关闭AI助手" @click="emit('update:modelValue',false)"/></div>
      <div class="ai-dock-content"><AIChatPanel :project-id="projectId"/></div>
    </aside>
  </Transition>
</template>
