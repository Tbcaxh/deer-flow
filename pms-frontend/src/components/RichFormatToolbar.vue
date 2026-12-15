<script setup lang="ts">
import type {Editor} from '@tiptap/vue-3';
import ColorPalette from './ColorPalette.vue';
import {Link,Picture,Grid,ChatDotRound,RefreshLeft,RefreshRight} from '@element-plus/icons-vue';
const props = defineProps<{editor:Editor;compact?:boolean}>();
const textColors = [
  '#000000', '#374151', '#6B7280', '#9CA3AF', '#D1D5DB', '#FFFFFF',
  '#7F1D1D', '#B91C1C', '#DC2626', '#F87171', '#FCA5A5', '#FEE2E2',
  '#7C2D12', '#C2410C', '#EA580C', '#FB923C', '#FDBA74', '#FFEDD5',
  '#713F12', '#A16207', '#CA8A04', '#FACC15', '#FDE047', '#FEF9C3',
  '#14532D', '#15803D', '#16A34A', '#4ADE80', '#86EFAC', '#DCFCE7',
  '#164E63', '#0E7490', '#0891B2', '#22D3EE', '#67E8F9', '#CFFAFE',
  '#1E3A8A', '#1D4ED8', '#2563EB', '#60A5FA', '#93C5FD', '#DBEAFE',
  '#581C87', '#7E22CE', '#9333EA', '#C084FC', '#D8B4FE', '#F3E8FF',
  '#831843', '#BE185D', '#DB2777', '#F472B6', '#F9A8D4', '#FCE7F3',
];
const colorTools = [
  { key: 'color', label: '字体颜色', symbol: 'A' },
  { key: 'backgroundColor', label: '背景颜色', symbol: '▧' },
] as const;
function setTextColor(key: (typeof colorTools)[number]['key'], value: string | null) {
  props.editor.chain().focus().setMark('importedTextStyle', { [key]: value }).run();
}
const emit=defineEmits<{(e:'link'):void;(e:'image'):void}>();
</script>
<template><div class="format-tools" role="toolbar" aria-label="文字格式"><el-button text aria-label="加粗" title="加粗" :class="{active:editor.isActive('bold')}" @click="editor.chain().focus().toggleBold().run()"><b>B</b></el-button><el-button text aria-label="斜体" title="斜体" :class="{active:editor.isActive('italic')}" @click="editor.chain().focus().toggleItalic().run()"><i>I</i></el-button><el-button text aria-label="下划线" title="下划线" :class="{active:editor.isActive('underline')}" @click="editor.chain().focus().toggleUnderline().run()"><u>U</u></el-button><el-button text aria-label="删除线" title="删除线" :class="{active:editor.isActive('strike')}" @click="editor.chain().focus().toggleStrike().run()"><s>S</s></el-button><el-button text aria-label="行内代码" title="行内代码" :class="{active:editor.isActive('code')}" @click="editor.chain().focus().toggleCode().run()">〈/〉</el-button><el-popover v-for="tool in colorTools" :key="tool.key" trigger="click" placement="top-start" :width="240">
  <template #reference>
    <el-button text :aria-label="tool.label" :title="tool.label" @mousedown.prevent>
      <span class="text-color-symbol" :style="{ borderColor: editor.getAttributes('importedTextStyle')[tool.key] || 'currentColor' }">{{ tool.symbol }}</span>
    </el-button>
  </template>
  <ColorPalette :model-value="editor.getAttributes('importedTextStyle')[tool.key]" :label="tool.label" :colors="textColors"
    @update:model-value="value => setTextColor(tool.key, value)" />
  <el-button text @click="setTextColor(tool.key, null)">清除{{ tool.label }}</el-button>
</el-popover><span class="tool-divider"/><el-button text aria-label="有序列表" title="有序列表" :class="{active:editor.isActive('orderedList')}" @click="editor.chain().focus().toggleOrderedList().run()">1☰</el-button><el-button text aria-label="无序列表" title="无序列表" :class="{active:editor.isActive('bulletList')}" @click="editor.chain().focus().toggleBulletList().run()">•☰</el-button><el-button text aria-label="插入链接" title="插入链接" :icon="Link" @click="emit('link')"/><template v-if="!compact"><el-button text aria-label="插入图片" title="插入图片" :icon="Picture" @click="emit('image')"/><el-button text aria-label="插入表格" title="插入表格" :icon="Grid" @click="editor.chain().focus().insertTable({rows:3,cols:3,withHeaderRow:true}).run()"/><el-button text aria-label="引用" title="引用" @click="editor.chain().focus().toggleBlockquote().run()">❞</el-button><el-button text aria-label="代码块" title="代码块" @click="editor.chain().focus().toggleCodeBlock().run()">{ }</el-button><el-button text aria-label="任务清单" title="任务清单" @click="editor.chain().focus().toggleTaskList().run()">☑</el-button></template><el-popover trigger="click" :width="240" placement="top" :teleported="false"><template #reference><el-button text aria-label="表情" title="表情" :icon="ChatDotRound"/></template><div class="emoji-grid"><el-button v-for="emoji in ['😀','👍','✅','🎉','🙏','💡','😊','🚀','👀','💪','❤️','⚠️']" :key="emoji" text @click="editor.chain().focus().insertContent(emoji).run()">{{emoji}}</el-button></div></el-popover><template v-if="!compact"><span class="tool-divider"/><el-button text aria-label="撤销" title="撤销" :icon="RefreshLeft" :disabled="!editor.can().undo()" @click="editor.chain().focus().undo().run()"/><el-button text aria-label="重做" title="重做" :icon="RefreshRight" :disabled="!editor.can().redo()" @click="editor.chain().focus().redo().run()"/></template></div></template>

<style scoped>
.text-color-symbol{border-bottom:2px solid;line-height:18px}
</style>
