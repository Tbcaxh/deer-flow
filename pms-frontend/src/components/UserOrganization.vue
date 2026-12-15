<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { api } from '../api';
import { buildDepartmentTree, departmentDescendants, type PmsDepartment, type PmsDepartmentNode } from '../utils/departmentTree';
interface DirectoryUser {department?:string;ding_id?:string|null;pms_department_id?:string|null;directory_status?:string;active?:number|boolean}
const props = defineProps<{ users: DirectoryUser[]; picker?:boolean; pmsDepartments?:PmsDepartment[] }>();
const emit = defineEmits<{ select: [value: {source: string; departments?: string[]; label?: string}] }>();
interface Department {id: string; name: string; parent_id: string | null; position: number; deleted?: number | boolean}
interface Node {id: string; label: string; source: string; departments?: string[]; children?: Node[]; count: number; deleted?: boolean}
const departments = ref<Department[]>([]), query = ref(''), error = ref('');
const sourceOf = (u: DirectoryUser) => ['deleted','disabled'].includes(u.directory_status||'')?'retained':u.ding_id || (props.picker&&u.department) ? 'ding' : 'local';
const membership = (u: DirectoryUser) => String(u.department || '').split(/[,，;；]/).map(id=>id.trim()).filter(Boolean);
const tree = computed<Node[]>(() => {
  const directory = new Map(departments.value.map(d => [d.id, {...d}]));
  for (const u of props.users.filter(u => sourceOf(u) === 'ding'))
    for (const id of membership(u)) if (!directory.has(id)) directory.set(id, {id, name: '部门 ' + id, parent_id: null, position: 0});
  const directoryRows = [...directory.values()];
  const count = (source: string, ids?: string[]) => props.users.filter(u => sourceOf(u) === source && (!ids || membership(u).some(id => ids.includes(id)))).length;
  const make = (d: Department, seen = new Set<string>()): Node => {
    const ids = departmentDescendants(directoryRows, d.id), next = new Set(seen).add(d.id);
    return {id: 'dept-' + d.id, label: d.deleted ? d.name + '（已删除）' : d.name, source: 'ding', departments: ids, count: count('ding', ids), deleted: !!d.deleted,
      children: [...directory.values()].filter(c => c.parent_id === d.id && !next.has(c.id)).map(c => make(c, next))};
  };
  const roots = [...directory.values()].filter(d => !d.parent_id || !directory.has(d.parent_id) || d.parent_id === d.id);
  const children = roots.flatMap(d => d.id === '1' ? [...directory.values()].filter(c => c.parent_id === '1' && c.id !== '1').map(c => make(c)) : [make(d)]);
  const company = directory.get('1')?.name || '钉钉同步用户';
  const unassigned = props.users.filter(u => sourceOf(u) === 'ding' && !membership(u).length).length;
  if (unassigned) children.push({id:'unassigned', label:'未分配部门', source:'ding-unassigned', count:unassigned});
  const pmsRows = props.pmsDepartments || [];
  const pmsCount = (ids?: string[]) => props.users.filter(u => !!u.pms_department_id && (!ids || ids.includes(String(u.pms_department_id)))).length;
  const pmsNodes = (nodes: PmsDepartmentNode[]): Node[] => nodes.map(node => {
    const ids = departmentDescendants(pmsRows, node.id);
    return {id: 'pms-dept-' + node.id, label: node.name, source: 'pms', departments: ids, count: pmsCount(ids), children: pmsNodes(node.children)};
  });
  const pmsGroup: Node | null = props.picker ? null : {id: 'pms', label: 'PMS 部门', source: 'pms', count: pmsCount(), children: pmsNodes(buildDepartmentTree(pmsRows))};
  return [{id:'all', label:'全部用户', source:'all', count:props.users.length},
    ...(pmsGroup ? [pmsGroup] : []),
    {id:'ding', label:company, source:'ding', count:count('ding'), children},
    {id:'local', label:'本地用户', source:'local', count:count('local')}, ...(!props.picker?[{id:'retained',label:'已停用／已删除',source:'retained',count:count('retained')}]:[])];
});
const shownTree = computed(() => {
  const prune = (nodes: Node[]): Node[] => nodes.flatMap(node => {
    if (node.label.toLowerCase().includes(query.value.toLowerCase())) return [node];
    const children = prune(node.children || []);
    return children.length ? [{...node, children}] : [];
  });
  return prune(tree.value);
});
onMounted(async () => {
  try { departments.value = await api<Department[]>(props.picker ? '/directory/departments' : '/users/organization'); }
  catch { error.value = '组织架构加载失败，请刷新重试'; }
});
</script>
<template>
  <aside class="user-organization panel" :class="{'organization-picker':picker}">
    <h3 v-if="!picker">组织架构</h3>
    <el-input v-model="query" clearable placeholder="搜索部门" aria-label="搜索部门" />
    <el-alert v-if="error" :title="error" type="warning" :closable="false" />
    <el-tree :data="shownTree" node-key="id" highlight-current :default-expanded-keys="['pms','ding']"
      current-node-key="all" :expand-on-click-node="false"
      @node-click="(node: Node) => emit('select', {source: node.source, departments: node.departments, label: node.label})">
      <template #default="{data}"><span class="org-node" :class="{'is-deleted': data.deleted}"><span :title="data.label">{{ data.label }}</span><small>{{ data.count }}</small></span></template>
    </el-tree>
    <p class="muted org-note">部门包含下级部门用户；多部门用户仅计一次。</p>
  </aside>
</template>
<style scoped>
.user-organization {padding:16px; min-width:0; margin:0; align-self:start;}
h3 {margin:0 0 14px; font-size:15px;}
.el-tree {margin-top:12px; max-height:calc(100vh - 350px); overflow:auto; background:transparent;}
.org-node {display:flex; align-items:center; gap:12px; width:100%; min-width:0; padding-right:8px;}
.org-node > span {overflow:hidden; text-overflow:ellipsis; white-space:nowrap; flex:1;}
.org-node small {color:var(--el-text-color-secondary); font-variant-numeric:tabular-nums;}
.org-node.is-deleted > span, .org-node.is-deleted small {color:var(--el-text-color-disabled);}
.org-note {font-size:12px; line-height:1.6; margin-bottom:0;}
.organization-picker{border:0;padding:0;box-shadow:none}.organization-picker .el-tree{max-height:160px;margin-top:8px}.organization-picker .org-note{margin:4px 0 0}.organization-picker .org-node{font-size:12px}.organization-picker :deep(.el-tree-node__content){height:26px}
@media(max-width:760px){.el-tree {max-height:210px;}.user-organization {padding:12px;}}
</style>
