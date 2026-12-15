<script setup lang="ts">
import { computed, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { api, run } from '../api';
import {
  buildDepartmentTree,
  departmentDescendants,
  type PmsDepartment,
} from '../utils/departmentTree';

const props = defineProps<{ departments: PmsDepartment[] }>();
const emit = defineEmits<{ changed: [] }>();
const formOpen = ref(false);
const editing = ref<PmsDepartment | null>(null);
const saving = ref(false);
const form = ref<{ name: string; parent_id: string | null; position?: number }>({
  name: '',
  parent_id: null,
});

const tree = computed(() => buildDepartmentTree(props.departments));
const parentTree = computed(() => {
  const blocked = editing.value
    ? new Set(departmentDescendants(props.departments, editing.value.id))
    : new Set<string>();
  return buildDepartmentTree(props.departments, (id) => blocked.has(id));
});

function openCreate(parent?: PmsDepartment) {
  editing.value = null;
  form.value = { name: '', parent_id: parent?.id || null, position: undefined };
  formOpen.value = true;
}

function openEdit(row: PmsDepartment) {
  editing.value = row;
  form.value = { name: row.name, parent_id: row.parent_id, position: row.position };
  formOpen.value = true;
}

async function save() {
  const name = form.value.name.trim();
  if (!name) return ElMessage.warning('请填写部门名称');
  if (saving.value) return;
  saving.value = true;
  try {
    await run(async () => {
      const body: Record<string, unknown> = {
        name,
        parent_id: form.value.parent_id || null,
      };
      if (editing.value) {
        // 编辑态清空排序时显式提交 null（后端语义为自动排在同级末尾），与提示一致。
        body.position = form.value.position ?? null;
        body._version = editing.value._version;
        await api('/pms-departments/' + editing.value.id, 'PATCH', body);
      } else {
        if (form.value.position !== undefined && form.value.position !== null)
          body.position = form.value.position;
        await api('/pms-departments', 'POST', body);
      }
      formOpen.value = false;
      emit('changed');
    }, '部门已保存');
  } finally {
    saving.value = false;
  }
}

async function remove(row: PmsDepartment) {
  try {
    await ElMessageBox.confirm(
      `确认删除部门“${row.name}”吗？有下级部门或仍有用户挂靠时不能删除。`,
      '删除部门',
      { type: 'warning', confirmButtonText: '删除', cancelButtonText: '取消' },
    );
  } catch {
    return;
  }
  await run(async () => {
    await api('/pms-departments/' + row.id, 'DELETE', { _version: row._version });
    emit('changed');
  }, '部门已删除');
}
</script>

<template>
  <div class="pms-department-manager">
    <div class="toolbar">
      <span class="muted">共 {{ departments.length }} 个部门，纯手动维护，与钉钉部门相互独立。</span>
      <el-button type="primary" @click="openCreate()">＋ 新建一级部门</el-button>
    </div>
    <el-empty v-if="!departments.length" description="暂无 PMS 部门，可先新建一级部门" :image-size="72" />
    <el-tree v-else :data="tree" node-key="id" default-expand-all :expand-on-click-node="false">
      <template #default="{ data }">
        <div class="department-node">
          <span class="department-name">{{ data.name }}</span>
          <span class="department-count">{{ data.user_count || 0 }} 人</span>
          <span class="department-actions">
            <el-button link type="primary" @click.stop="openCreate(data as PmsDepartment)">添加下级</el-button>
            <el-button link @click.stop="openEdit(data as PmsDepartment)">编辑</el-button>
            <el-button link type="danger" @click.stop="remove(data as PmsDepartment)">删除</el-button>
          </span>
        </div>
      </template>
    </el-tree>

    <el-dialog
      v-model="formOpen"
      :title="editing ? '编辑部门' : '新建部门'"
      width="520"
      append-to-body
    >
      <el-form label-position="top">
        <el-form-item label="部门名称" required>
          <el-input v-model="form.name" maxlength="100" show-word-limit />
        </el-form-item>
        <el-form-item label="上级部门">
          <el-tree-select
            v-model="form.parent_id"
            :data="parentTree"
            node-key="id"
            check-strictly
            clearable
            :props="{ label: 'label', children: 'children', disabled: 'disabled' }"
            placeholder="不指定（一级部门）"
          />
        </el-form-item>
        <el-form-item label="排序">
          <el-input-number
            v-model="form.position"
            :min="0"
            :controls="false"
            placeholder="留空自动排在同级末尾"
          />
          <span class="muted form-hint">数字越小越靠前；留空则自动排在末尾。</span>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="formOpen = false">取消</el-button>
        <el-button type="primary" :loading="saving" @click="save">保存</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.pms-department-manager .toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 16px;
  flex-wrap: wrap;
}
.department-node {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  min-width: 0;
  padding-right: 8px;
}
.department-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 14px;
  line-height: 22px;
}
.department-count {
  flex: none;
  color: var(--el-text-color-secondary);
  font-size: 12px;
  line-height: 18px;
  font-variant-numeric: tabular-nums;
}
.department-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: none;
}
.department-actions :deep(.el-button) {
  font-size: 14px;
  height: 28px;
  padding: 0 8px;
}
.form-hint {
  display: block;
  margin-top: 4px;
  font-size: 12px;
  line-height: 18px;
}
</style>
