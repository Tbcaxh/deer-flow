import { computed, ref, shallowRef, watch } from "vue";
import { api, run } from "../api";

const pageSize = 50;

export function useAttachmentList<Row>(endpoint: () => string) {
  const rows = shallowRef<Row[]>([]);
  const total = ref(0);
  const page = ref(1);
  const query = ref("");
  const searchTerm = ref("");
  const loading = ref(false);
  const refreshKey = ref(0);
  const scope = computed(endpoint);

  function refresh() {
    refreshKey.value++;
  }

  function search() {
    searchTerm.value = query.value.trim();
    page.value = 1;
    refresh();
  }

  watch([scope, searchTerm], () => {
    page.value = 1;
    total.value = 0;
  });

  watch([scope, page, searchTerm, refreshKey], async ([url, currentPage, term], _, onCleanup) => {
    let active = true;
    onCleanup(() => { active = false; });
    rows.value = [];
    loading.value = true;
    const params = new URLSearchParams({
      q: term,
      offset: String((currentPage - 1) * pageSize),
      limit: String(pageSize),
    });

    await run(async () => {
      try {
        const result = await api<{ items: Row[]; total: number }>(
          url + (url.includes("?") ? "&" : "?") + params,
        );
        if (!active) return;
        total.value = result.total;
        const lastPage = Math.max(1, Math.ceil(result.total / pageSize));
        if (currentPage > lastPage) page.value = lastPage;
        else rows.value = result.items;
      } catch (error) {
        if (active) throw error;
      } finally {
        if (active) loading.value = false;
      }
    });
  }, { immediate: true });

  return { rows, total, page, pageSize, query, loading, search, refresh };
}
