import { computed, ref, watch, type ComputedRef } from "vue";

/** ASPICE 列表共用的本地分页：行集变化时回到第一页并清空行选中。 */
export function useLocalPage<T>(rows: ComputedRef<T[]>, pageSize = 20) {
  const page = ref(1);
  const selected = ref<T[]>([]);
  const pagedRows = computed(() =>
    rows.value.slice((page.value - 1) * pageSize, page.value * pageSize),
  );
  watch(rows, () => {
    page.value = 1;
    selected.value = [];
  });
  return { page, pageSize, pagedRows, selected };
}
