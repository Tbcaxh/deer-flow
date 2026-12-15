<script setup lang="ts">
import { computed } from 'vue';
import { state } from '../store';
import UserAvatar from './UserAvatar.vue';

export interface DisplayUser { id?: string; name: string; avatar_url?: string | null; username?: string }
const props = withDefaults(defineProps<{
  userId?: string | null;
  user?: DisplayUser;
  size?: number;
  fallback?: string;
  showUsername?: boolean;
}>(), { size: 24, fallback: '未设置' });
const person = computed(() => props.user || state.users.find(user => user.id === props.userId));
</script>

<template>
  <span class="user-display" :title="person?.name || fallback">
    <UserAvatar v-if="person || userId" :user="person || {name: fallback}" :size="size" />
    <span class="user-display-name">{{ person?.name || fallback }}</span>
    <span v-if="showUsername && person?.username" class="user-display-account">{{ person.username }}</span>
    <slot />
  </span>
</template>

<style scoped>
.user-display {display:inline-flex;align-items:center;gap:6px;min-width:0;max-width:100%;vertical-align:middle;line-height:1.5;color:inherit;font-size:inherit}
.user-display-name {overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
.user-display-account {font-size:var(--el-font-size-extra-small);color:var(--el-text-color-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
</style>
