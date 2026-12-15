<script setup lang="ts">
import { computed,ref } from "vue";
import { marked } from "marked";
import DOMPurify from "dompurify";
import {attachmentViewerLink} from "../utils/attachmentLinks";
const props = defineProps<{ value?: string | null;imagePreview?:boolean }>();
const previewSource=ref('');
function previewImage(event:MouseEvent){
  if(props.imagePreview&&event.target instanceof HTMLImageElement){const src=event.target.currentSrc||event.target.src;if(!src)return;event.preventDefault();event.stopPropagation();previewSource.value=src;return;}
  const anchor=event.target instanceof HTMLElement?event.target.closest('a[href]'):null;
  if(anchor&&attachmentViewerLink(anchor.getAttribute('href')||''))event.stopPropagation();
}
const html = computed(() => {
  const sanitized=DOMPurify.sanitize(
    marked.parse(props.value || "", { async: false, gfm: true, breaks: true }),
    {
      FORBID_TAGS: [
        "script",
        "style",
        "iframe",
        "object",
        "embed",
        "form",
        "input",
        "svg",
        "math",
      ],
    },
  );
  const fragment=document.createElement('template');fragment.innerHTML=sanitized;
  fragment.content.querySelectorAll('a[href]').forEach(anchor=>{const href=attachmentViewerLink(anchor.getAttribute('href')||'');if(href){anchor.removeAttribute('download');anchor.setAttribute('href',href);anchor.setAttribute('target','_blank');anchor.setAttribute('rel','noopener noreferrer');}});
  return fragment.innerHTML;
});
</script>
<template>
  <div v-if="value" class="rich-content" :class="{'image-preview-enabled':imagePreview}" v-html="html" @click="previewImage" />
  <span v-else class="muted">未填写</span>
  <el-image-viewer v-if="previewSource" :url-list="[previewSource]" :z-index="3100" teleported hide-on-click-modal @close="previewSource=''"/>
</template>
<style scoped>
.rich-content :deep(p),.rich-content :deep(h1),.rich-content :deep(h2),.rich-content :deep(h3),.rich-content :deep(h4),.rich-content :deep(h5),.rich-content :deep(h6){white-space:pre-wrap;white-space:break-spaces}
.rich-content :deep(p:empty)::before{content:'\00a0'}
.rich-content :deep(img[data-image-align="center"]){display:block;margin-left:auto;margin-right:auto}
.rich-content :deep(img[data-image-align="right"]){display:block;margin-left:auto;margin-right:0}
.rich-content :deep(img[data-image-align="left"]){display:block;margin-left:0;margin-right:auto}
.rich-content :deep(img){max-width:100%;height:auto}.rich-content :deep(video){display:block;max-width:100%;max-height:480px;margin:8px 0}.image-preview-enabled :deep(img){cursor:zoom-in}.rich-content :deep(a[href*="/api/attachments/"]){color:var(--el-color-primary);text-decoration:underline;text-underline-offset:2px;overflow-wrap:anywhere}
</style>
