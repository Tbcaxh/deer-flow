<script setup lang="ts">
import { computed, reactive, ref, watch } from "vue";
import { ElMessage, ElMessageBox } from "element-plus";
import { Collection, Delete, Plus, Search } from "@element-plus/icons-vue";
import UserSelect from "../UserSelect.vue";
import { aspiceApi, baselineStatusNames, formatAspiceDate, type AspiceBaseline } from "../../utils/aspiceApi";
import { useLocalPage } from "../../utils/useLocalPage";

const props = defineProps<{ projectId: string; refreshKey: number }>();
const emit = defineEmits<{ changed: [] }>();

const items = ref<AspiceBaseline[]>([]);
const loading = ref(false);
const error = ref("");
const query = ref("");
const creating = ref(false);
const saving = ref(false);
const form = reactive({ name: "", scope: "", owner: "" });

const rows = computed(() => {
  const keyword = query.value.trim().toLocaleLowerCase();
  const matched = keyword
    ? items.value.filter(item =>
        [item.id, item.name, item.scope || "", item.owner_name || ""].join(" ").toLocaleLowerCase().includes(keyword))
    : items.value;
  return matched;
});
const { page, pageSize, pagedRows, selected } = useLocalPage(rows);
const removing = ref(false);

let sequence = 0;
async function load() {
  if (!props.projectId) return;
  const request = ++sequence;
  loading.value = true;
  error.value = "";
  try {
    const result = await aspiceApi.listBaselines(props.projectId);
    if (request === sequence) items.value = result.items;
  } catch (reason) {
    if (request === sequence) error.value = reason instanceof Error ? reason.message : "基线列表加载失败";
  } finally {
    if (request === sequence) loading.value = false;
  }
}
watch(() => [props.projectId, props.refreshKey], load, { immediate: true });

function showCreate() {
  Object.assign(form, { name: "", scope: "", owner: "" });
  creating.value = true;
}
async function create() {
  const name = form.name.trim();
  if (!name || saving.value) return;
  saving.value = true;
  try {
    const created = await aspiceApi.createBaseline({
      project_id: props.projectId,
      name,
      scope: form.scope.trim() || null,
      owner: form.owner || null,
    });
    creating.value = false;
    ElMessage.success(`基线 ${created.id}「${created.name}」已创建`);
    // 父级 refreshKey 变化会触发本组件的 load，无需再单独拉取一次。
    emit("changed");
  } catch (reason) {
    ElMessage.error(reason instanceof Error ? reason.message : "基线创建失败");
  } finally {
    saving.value = false;
  }
}
async function removeBaselines(targets: AspiceBaseline[]) {
  if (!targets.length || removing.value) return;
  const noun = targets.length === 1 ? `基线 ${targets[0].id}「${targets[0].name}」` : `选中的 ${targets.length} 条基线`;
  const confirmed = await ElMessageBox.confirm(`删除${noun}后不可恢复。`, "删除基线", {
    type: "warning", confirmButtonText: "删除", cancelButtonText: "取消",
  }).then(() => true).catch(() => false);
  if (!confirmed) return;
  removing.value = true;
  try {
    await Promise.all(targets.map(target => aspiceApi.deleteBaseline(props.projectId, target.id)));
    ElMessage.success(`已删除${noun}`);
    selected.value = [];
    emit("changed");
  } catch (reason) {
    ElMessage.error(reason instanceof Error ? reason.message : "基线删除失败");
    await load();
  } finally {
    removing.value = false;
  }
}
</script>

<template>
  <div class="aspice-page">
    <div class="aspice-page-head">
      <span class="aspice-process-tag val">BASELINE</span>
      <div><h1><el-icon><Collection /></el-icon>基线</h1><p class="aspice-description">项目基线记录：名称、范围与负责人</p></div>
      <div class="aspice-actions aspice-list-actions">
        <el-button :icon="Delete" :disabled="!selected.length" :loading="removing" @click="removeBaselines(selected)">删除所选</el-button>
        <el-input v-model="query" class="aspice-search" :prefix-icon="Search" clearable placeholder="搜索编号、名称、范围或负责人" aria-label="实时搜索当前基线列表" />
        <el-button type="primary" :icon="Plus" @click="showCreate">新建基线</el-button>
      </div>
    </div>
    <el-alert v-if="error" class="aspice-load-error" :title="error" type="error" show-icon :closable="false" />
    <section class="aspice-card" style="overflow:hidden">
      <el-table :data="pagedRows" v-loading="loading" row-key="id" class="aspice-table" empty-text="尚未创建基线，点击右上角「新建基线」开始" @selection-change="(value: unknown) => selected = value as AspiceBaseline[]">
        <el-table-column type="selection" width="42" />
        <el-table-column label="编号" width="110"><template #default="{ row }"><span class="aspice-number">{{ row.id }}</span></template></el-table-column>
        <el-table-column prop="name" label="名称" min-width="200" show-overflow-tooltip />
        <el-table-column prop="scope" label="范围" min-width="220" show-overflow-tooltip><template #default="{ row }">{{ row.scope || "—" }}</template></el-table-column>
        <el-table-column label="负责人" width="130"><template #default="{ row }">{{ row.owner_name || "—" }}</template></el-table-column>
        <el-table-column label="状态" width="100"><template #default="{ row }"><span class="aspice-status" :style="{ '--status-color': '#36a36a' }">{{ baselineStatusNames[row.status] || row.status }}</span></template></el-table-column>
        <el-table-column label="创建时间" width="150"><template #default="{ row }">{{ formatAspiceDate(row.created_at) }}</template></el-table-column>
        <el-table-column label="操作" width="90" fixed="right">
          <template #default="{ row }">
            <el-button size="small" text :icon="Delete" aria-label="删除该基线" @click.stop="removeBaselines([row as AspiceBaseline])">删除</el-button>
          </template>
        </el-table-column>
      </el-table>
      <div class="aspice-table-foot">
        <span>共 {{ rows.length }} 条基线<template v-if="selected.length"> · 已选 {{ selected.length }} 条</template></span>
        <el-pagination
          v-if="rows.length > pageSize"
          v-model:current-page="page"
          :page-size="pageSize"
          :total="rows.length"
          layout="prev, pager, next, jumper"
          small
          background
        />
      </div>
    </section>

    <el-dialog v-model="creating" title="新建基线" width="min(560px,94vw)" :close-on-click-modal="false">
      <el-form label-position="top" @submit.prevent="create">
        <el-form-item label="ID"><el-input model-value="保存后自动生成（如 BL-001）" disabled /></el-form-item>
        <el-form-item label="名称" required><el-input v-model="form.name" maxlength="100" show-word-limit placeholder="例如：SOP-100 第一轮功能基线" /></el-form-item>
        <el-form-item label="范围"><el-input v-model="form.scope" maxlength="200" show-word-limit placeholder="描述本基线覆盖的需求、用例或文档范围" /></el-form-item>
        <el-form-item label="负责人"><UserSelect v-model="form.owner" clearable placeholder="选择基线负责人" style="width:100%" /></el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="creating=false">取消</el-button>
        <el-button type="primary" :disabled="!form.name.trim()" :loading="saving" @click="create">保存</el-button>
      </template>
    </el-dialog>
  </div>
</template>
