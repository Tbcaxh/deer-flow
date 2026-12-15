<script setup lang="ts">
import {
  ref,
  computed,
  watch,
  nextTick,
  onMounted,
  onBeforeUnmount,
} from "vue";
import {
  MoreFilled,
  Plus,
  Setting,
  DocumentCopy,
} from "@element-plus/icons-vue";
const props = defineProps<{
  items: { id: string; name: string; scope?: string }[];
  modelValue: string;
}>();
const emit = defineEmits<{
  (e: "select", id: string): void;
  (e: "create"): void;
  (e: "manage"): void;
  (e: "copy"): void;
}>();
const root = ref<HTMLElement>(),
  measure = ref<HTMLElement>(),
  count = ref(3);
let observer: ResizeObserver;
function fit() {
  const width = (root.value?.clientWidth || 1000) - 100;
  let used = 0,
    n = 0;
  for (const el of Array.from(measure.value?.children || [])) {
    used += (el as HTMLElement).offsetWidth + 4;
    if (used > width) break;
    n++;
  }
  count.value = n;
}
const visible = computed(() => props.items.slice(0, count.value)),
  overflow = computed(() => props.items.slice(count.value));
watch(
  () => props.items,
  async () => {
    await nextTick();
    fit();
  },
  { deep: true },
);
onMounted(() => {
  observer = new ResizeObserver(fit);
  if (root.value) observer.observe(root.value);
  fit();
});
onBeforeUnmount(() => observer?.disconnect());
</script>
<template>
  <div ref="root" class="task-view-nav">
    <div role="tablist" aria-label="任务视图">
      <el-button
        v-for="item in visible"
        :key="item.id"
        role="tab"
        :aria-selected="item.id === modelValue"
        :type="item.id === modelValue ? 'primary' : undefined"
        :plain="item.id === modelValue"
        @click="emit('select', item.id)"
        >{{ item.name
        }}</el-button
      ><el-dropdown trigger="click"
        ><el-button :icon="MoreFilled">更多</el-button
        ><template #dropdown
          ><el-dropdown-menu
            ><el-dropdown-item
              v-for="item in overflow"
              :key="item.id"
              @click="emit('select', item.id)"
              >{{ item.id === modelValue ? "✓ " : ""
              }}{{ item.name }}</el-dropdown-item
            ><el-dropdown-item
              :divided="!!overflow.length"
              :icon="Plus"
              @click="emit('create')"
              >创建视图</el-dropdown-item
            ><el-dropdown-item :icon="DocumentCopy" @click="emit('copy')"
              >复制当前视图</el-dropdown-item
            ><el-dropdown-item :icon="Setting" @click="emit('manage')"
              >视图管理</el-dropdown-item
            ></el-dropdown-menu
          ></template
        ></el-dropdown
      >
    </div>
    <div ref="measure" class="view-measure" aria-hidden="true">
      <el-button v-for="item in items" :key="item.id"
        >{{ item.name
        }}</el-button
      >
    </div>
  </div>
</template>
