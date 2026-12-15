<script setup lang="ts">
import { theme, setTheme, accent, setAccent, accentNames } from "../theme";
</script>
<template>
  <el-select
    class="theme-picker"
    aria-label="页面主题"
    :model-value="theme"
    @update:model-value="setTheme"
    ><el-option label="浅色主题" value="light" /><el-option
      label="深色主题"
      value="dark"
  /></el-select>
  <el-select
    class="accent-picker"
    aria-label="主题色调"
    :model-value="accent"
    @update:model-value="setAccent"
    ><el-option
      v-for="(label, key) in accentNames"
      :key="key"
      :value="key"
      :label="label"
  /></el-select>
</template>
