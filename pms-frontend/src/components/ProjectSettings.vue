<script setup lang="ts">
import {vSortDrop,moveAtBoundary} from "../utils/sortDrop";
import UserSelect from "./UserSelect.vue";
import { ElMessageBox, type FormInstance } from "element-plus";
import { clone } from "../store";
import { reactive, ref, watch, computed, onMounted } from "vue";
import { api, run } from "../api";
import { state, events } from "../store";
import type { Project, ProjectRole, FieldDef } from "../types";
import ProjectLabelSchemes from "./ProjectLabelSchemes.vue";
import ProjectLines from "./ProjectLines.vue";
import ProjectTaskTypes from "./ProjectTaskTypes.vue";
import ProjectRoleWorkspace from "./ProjectRoleWorkspace.vue";
import {fieldTypeNames} from "../utils/labels";
import DynamicFields from "./DynamicFields.vue";
const validatedForm = ref<FormInstance>();
const props = defineProps<{ project: Project }>(),
  emit = defineEmits<{ (e: "saved", section?:string): void; (e: "cancel"): void; (e:"cover-saved", project:Project):void }>();
const form = reactive<Project>(clone(props.project)),
  tab = ref("basic"),
  iterations = ref("");
const members = ref<{ user: string; roles: string[] }[]>([]);
const groupEvents = Object.fromEntries(Object.entries(events).filter(([key]) => key.startsWith('project.')));
watch(
  () => props.project,
  (p) => {
    Object.assign(form, clone(p));
    form.notify_events = form.notify_events || [];
    form.notify_personal_events = form.notify_personal_events || [];
    iterations.value = p.iterations.join("\n");
    members.value = Object.entries(p.members).map(([user, roles]) => ({
      user,
      roles: [...roles],
    }));
  },
  { immediate: true },
);
const attributePool=ref<{id:string;definition:FieldDef;active:number}[]>([]),attributeChoice=ref('');
onMounted(()=>run(async()=>{attributePool.value=await api('/project-attributes')}));
const availableAttributes=computed(()=>attributePool.value.filter(a=>a.active&&!form.field_defs.some(f=>f.key===a.definition.key)));
function addProjectAttribute(){const a=availableAttributes.value.find(a=>a.id===attributeChoice.value);if(!a)return;form.field_defs.push({...clone(a.definition),attribute_id:a.id,required:false});attributeChoice.value='';}
function removeProjectAttribute(key:string){form.field_defs=form.field_defs.filter(f=>f.key!==key);const values={...form.fields};delete values[key];form.fields=values;}
const transferOpen=ref(false),transferTarget=ref(''),transferring=ref(false);
async function transferProject(){if(props.project.archived_at || !transferTarget.value || transferTarget.value===props.project.owner)return;transferring.value=true;try{await run(async()=>{const nextMembers={...props.project.members,[props.project.owner]:['manager']};delete nextMembers[transferTarget.value];await api('/projects/'+form.id,'PATCH',{_version:form._version,owner:transferTarget.value,members:nextMembers});transferOpen.value=false;emit('saved');},'项目已转让');}finally{transferring.value=false}}
const coverBusy = ref(false);
async function coverChange(event: Event) {
  if (props.project.archived_at) return;
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  coverBusy.value = true;
  await run(async () => {
    const body = new FormData();
    body.append("file", file);
    body.append("version", String(form._version));
    const saved = await api<Project>(
      "/projects/" + form.id + "/cover",
      "POST",
      body,
    );
    form._version = saved._version;
    form.cover_id = saved.cover_id;
    emit("cover-saved",saved);
  }, "项目封面已更新");
  coverBusy.value = false;
  input.value = "";
}
async function removeCover() {
  if (props.project.archived_at) return;
  coverBusy.value = true;
  await run(async () => {
    const saved = await api<Project>(
      "/projects/" + form.id + "/cover",
      "DELETE",
      {
        _version: form._version,
      },
    );
    form._version = saved._version;
    form.cover_id = saved.cover_id;
    emit("cover-saved",saved);
  }, "项目封面已移除");
  coverBusy.value = false;
}
const componentNames: Record<string, string> = {
  overview: "概览",
  iterations: "迭代",
  list: "列表",
  board: "看板",
  calendar: "日历",
  gantt: "甘特图",
  attachments: "附件",
  milestones:"里程碑",
};
const libraryOpen = ref(false),
  roleMode = ref("roles");
const moduleConfigs = ref<NonNullable<Project["component_configs"]>>({});
function addModule(kind: string) {
  // getRandomValues is also available on internal HTTP deployments, unlike randomUUID.
  const id = "c_" + Array.from(crypto.getRandomValues(new Uint8Array(8)), (value) => value.toString(16).padStart(2, "0")).join("");
  modules.value.push(id);
  moduleConfigs.value[id] = {
    kind,
    name: componentNames[kind] || kind,
    type_ids: null,
  };
  libraryOpen.value = false;
}
function removeModule(id: string) {
  modules.value = modules.value.filter((k) => k !== id);
  delete moduleConfigs.value[id];
}
const modules = ref<string[]>([]);
watch(
  () => props.project,
  (p) => {
    modules.value = [...(p.components || Object.keys(componentNames))];
    moduleConfigs.value = clone(
      p.component_configs ||
        Object.fromEntries(
          modules.value.map((k) => [
            k,
            { kind: k, name: componentNames[k] || k, type_ids: null },
          ]),
        ),
    );
  },
  { immediate: true },
);
const saving=ref(false);
const basicKeys = ["name", "description", "owner", "start", "end", "status", "status_description", "field_defs", "fields"] as const;
const basicDirty = computed(() => basicKeys.some(key => JSON.stringify(form[key]) !== JSON.stringify(props.project[key])));
async function cancelBasic() {
  if (saving.value || coverBusy.value) return;
  if (basicDirty.value) {
    const discard = await ElMessageBox.confirm("放弃尚未保存的基本资料修改？", "放弃修改", {
      confirmButtonText: "放弃并退出",
      cancelButtonText: "继续编辑",
      type: "warning",
    }).then(() => true, () => false);
    if (!discard) return;
  }
  emit("cancel");
}
const roleReplacements=ref<Record<string,string>>({});
function recordRoleRemoval(from:string,to:string){for(const key of Object.keys(roleReplacements.value))if(roleReplacements.value[key]===from)roleReplacements.value[key]=to;if(props.project.roles[from])roleReplacements.value[from]=to;}
async function saveModules() {
  if (props.project.archived_at) return;
  if(saving.value || props.project.archived_at)return;
  saving.value=true;
  try{
  await run(async () => {
    const saved=await api<Project>("/projects/" + form.id, "PATCH", {
      _version: form._version,
      components: modules.value,
      component_configs: moduleConfigs.value,
    });
    form._version=saved._version;
    emit("saved");
  }, "项目组件已保存");
  }finally{saving.value=false;}
}
const draggingModule = ref<string>();
function dropModule(target:string,after=false){if(draggingModule.value)modules.value=moveAtBoundary(modules.value,draggingModule.value,target,after);draggingModule.value=undefined;}
function moveModule(i: number, step: number) {
  const rows = [...modules.value];
  const item = rows.splice(i, 1)[0]!;
  rows.splice(i + step, 0, item);
  modules.value = rows;
}
const roleCatalog=ref<(ProjectRole&{id:string})[]>([]), selectedRole=ref('member'), chosenRole=ref('');
onMounted(()=>run(async()=>{roleCatalog.value=await api('/project-role-catalog');}));
const availableRoles=computed(()=>roleCatalog.value.filter(r=>!Object.values(form.roles).some(p=>p.catalog_id===r.id)));
function addRole(){const row=roleCatalog.value.find(r=>r.id===chosenRole.value);if(!row)return;form.roles[row.id]={name:row.name,catalog_id:row.id,default_permission:clone(row.default_permission),task_permissions:clone(row.task_permissions||{}),view_all:true,edit_related:!!row.default_permission?.edit};selectedRole.value=row.id;chosenRole.value='';}
const projectRoleEntries=computed(()=>Object.entries(form.roles).filter(([key])=>!['creator','assignee'].includes(key)));
const assignableRoleEntries=computed(()=>Object.entries(form.roles).filter(([key])=>!['owner','creator','assignee'].includes(key)));
const taskRoleEntries=computed(()=>Object.entries(form.roles).filter(([key])=>['creator','assignee'].includes(key)));
async function save() {
  if(saving.value || props.project.archived_at)return;
  saving.value=true;
  try{
  if (!(await validatedForm.value?.validate().catch(() => false))) return;
  await run(async () => {
    const payload: Record<string, unknown> = { _version: form._version };
    const keys =
      tab.value === "basic"
        ? basicKeys
        : tab.value === "members"
          ? ["roles", "members", "visibility"]
          : tab.value === "fields"
            ? ["field_defs", "fields"]
            : ["ding_chat_id", "notify_events", "notify_personal_events"];
    form.members = Object.fromEntries(
      members.value.map((m) => [m.user, m.roles]),
    );
    for (const k of keys) payload[k] = form[k as keyof Project];
    if(tab.value==='members')payload.role_replacements=Object.fromEntries(Object.entries(roleReplacements.value).filter(([key])=>!form.roles[key]));
    const saved=await api<Project>("/projects/" + form.id, "PATCH", payload);
    form._version=saved._version;roleReplacements.value={};
    emit("saved",tab.value);
  }, "项目配置已保存");
  }finally{saving.value=false;}
}
</script>
<template>
  <div class="panel project-settings-panel" :class="{'role-settings-page':tab==='members'}">
    <el-alert v-if="project.archived_at" title="项目已归档，设置仅供查看" type="info" :closable="false" />
    <el-tabs v-model="tab"
      ><el-tab-pane label="基本资料" name="basic" /><el-tab-pane label="成员与角色" name="members" /><el-tab-pane label="标签方案" name="labels" /><el-tab-pane label="计划线" name="lines" /><el-tab-pane
        label="项目组件"
        name="components" /><el-tab-pane
        label="任务类型"
        name="types" /><el-tab-pane
        label="钉钉与通知"
        name="notify" /></el-tabs
    ><el-form
      :disabled="!!project.archived_at"
      ref="validatedForm"
      :model="form"
      :rules="{
        name: [
          {
            required: true,
            whitespace: true,
            message: '请填写项目名称',
            trigger: 'blur',
          },
        ],
        owner: [{ required: true, message: '请选择负责人', trigger: 'change' }],
      }"
      label-position="top"
      >
      <ProjectLabelSchemes v-if="tab==='labels'" :project="project" @saved="emit('saved')" />
      <ProjectLines v-if="tab==='lines'" :project="project" @saved="emit('saved')" />
      <div v-if="tab === 'basic'" class="form-grid basic-info-grid">
        <el-form-item label="项目名称" prop="name" required
          ><el-input v-model="form.name" /></el-form-item
        ><el-form-item label="负责人" prop="owner" required
          ><UserSelect v-model="form.owner" :project-member-ids="[project.owner,...Object.keys(project.members)]" :disabled="!!project.archived_at || !project.can_manage_admins" aria-label="项目负责人"/></el-form-item
        ><el-form-item label="项目状态" required
          ><el-select v-model="form.status"><el-option label="正常" value="normal"/><el-option label="有风险" value="risk"/><el-option label="失控" value="critical"/></el-select></el-form-item
        ><el-form-item label="开始日期"><el-date-picker v-model="form.start" value-format="YYYY-MM-DD"/></el-form-item
        ><el-form-item label="结束日期"><el-date-picker v-model="form.end" value-format="YYYY-MM-DD"/></el-form-item
        ><el-form-item label="状态描述"><el-input v-model="form.status_description"/></el-form-item
        ><el-form-item label="项目描述" class="full"
          ><el-input v-model="form.description" type="textarea" :rows="4"
        /></el-form-item>
      </div>
      <div v-if="tab === 'basic'" class="cover-editor basic-cover-editor"><h3>项目封面</h3><div class="basic-cover-layout">
        <img
          v-if="form.cover_id"
          :src="'/api/projects/' + form.id + '/cover?v=' + form.cover_id"
          alt="项目封面"
          class="cover-preview"
        />
        <div v-else class="basic-cover-placeholder">暂无封面</div><div v-if="!project.archived_at" class="basic-cover-actions">
        <label class="cover-upload"
          >{{ coverBusy ? "正在保存…" : form.cover_id ? "更换封面" : "上传封面"
          }}<input
            type="file"
            aria-label="项目封面图片"
            accept="image/png,image/jpeg,image/webp"
            :disabled="coverBusy || saving"
            @change="coverChange"
        /></label>
        <el-button
          v-if="form.cover_id"
          :disabled="coverBusy || saving"
          @click="removeCover"
          >移除封面</el-button
        >
        <p class="hint">
          支持 PNG、JPEG、WebP，最大 5 MB。选择后立即保存，建议使用横向图片。
        </p>
      </div></div></div>
      <div v-if="tab === 'components'">
        <div class="section-head">
          <p class="hint">
            从组件库添加，拖拽排序；每个组件可独立命名并选择显示的任务类型。
          </p>
          <el-button @click="libraryOpen = true">＋ 添加组件</el-button>
        </div>
        <el-dialog v-model="libraryOpen" title="组件库" width="620"
          ><div class="component-library">
            <el-button
              v-for="(name, kind) in componentNames"
              :key="kind"
              @click="addModule(kind)"
              >{{ name }} ＋</el-button
            >
          </div></el-dialog
        >
        <div
          v-for="(key, i) in modules"
          :key="key"
          class="component-config-row"
          v-sort-drop="{active:!!draggingModule,drop:(_index,after)=>dropModule(key,after)}"
          :draggable="!project.archived_at"
          @dragstart="draggingModule = key"
          @dragend="draggingModule = undefined"
        >
          <span class="drag-handle" aria-hidden="true">⠿</span
          ><span>{{ i + 1 }}</span
          ><el-tag>{{ componentNames[moduleConfigs[key]!.kind] }}</el-tag
          ><el-input
            v-model="moduleConfigs[key]!.name"
            maxlength="50"
            :aria-label="'组件名称：'+(moduleConfigs[key]!.name||componentNames[moduleConfigs[key]!.kind])"
          />
          <el-switch
            :model-value="moduleConfigs[key]!.type_ids === null"
            active-text="全部类型"
            :aria-label="moduleConfigs[key]!.name+'显示全部任务类型'"
            @update:model-value="
              (value) => (moduleConfigs[key]!.type_ids = value ? null : [])
            "
          />
          <el-select
            v-if="moduleConfigs[key]!.type_ids !== null"
            v-model="moduleConfigs[key]!.type_ids"
            multiple
            filterable
            collapse-tags
            collapse-tags-tooltip
            placeholder="选择任务类型"
            aria-label="组件任务类型"
            ><el-option
              v-for="type in project.types"
              :key="type.id"
              :value="type.id"
              :label="type.name" /></el-select
          ><span v-else class="muted">显示全部可见任务类型</span>
          <el-button
            :disabled="!!project.archived_at || i === 0"
            aria-label="上移组件"
            @click="moveModule(i, -1)"
            >↑</el-button
          ><el-button
            :disabled="!!project.archived_at || i === modules.length - 1"
            aria-label="下移组件"
            @click="moveModule(i, 1)"
            >↓</el-button
          ><el-button type="danger" link @click="removeModule(key)"
            :aria-label="'移除组件：'+moduleConfigs[key]!.name"
            >移除</el-button
          >
        </div>
        <el-button v-if="!project.archived_at" type="primary" :loading="saving" @click="saveModules">保存项目组件</el-button>
      </div>
      <ProjectTaskTypes v-if="tab==='types'" :project="project" @saved="emit('saved')" />
      <ProjectRoleWorkspace @transfer="transferTarget='';transferOpen=true" @role-removed="recordRoleRemoval" v-if="tab === 'members'" :project="project" :form="form" :members="members" :catalog="roleCatalog" />
      <template v-if="tab === 'basic'"><section class="project-attribute-settings"><div class="section-head"><h3>项目扩展属性</h3><div class="attribute-pool-actions"><el-select v-model="attributeChoice" filterable placeholder="从后台属性库选择" aria-label="选择项目属性"><el-option v-for="a in availableAttributes" :key="a.id" :label="a.definition.name+' · '+fieldTypeNames[a.definition.type]" :value="a.id"/></el-select><el-button :disabled="!attributeChoice" @click="addProjectAttribute">添加属性</el-button></div></div><p v-if="!attributePool.length" class="hint">暂无可选属性，请在管理后台的项目属性库中定义。</p><div v-for="field in form.field_defs.filter(f=>f.key!=='wt_source')" :key="field.key" class="project-attribute-entry"><div class="project-attribute-entry-label">{{field.name}}<small>{{fieldTypeNames[field.type]}}</small></div><DynamicFields :definitions="[field]" v-model="form.fields"/><el-checkbox v-model="field.required" :aria-label="field.name+'设为必填'">必填</el-checkbox><el-button link type="danger" :aria-label="'移除项目属性：'+field.name" @click="removeProjectAttribute(field.key)">移除</el-button></div></section></template
      ><template v-if="tab === 'notify'"
        ><el-form-item label="钉钉群标识（Chat ID）"
          ><el-input v-model="form.ding_chat_id" placeholder="未关联时留空" /></el-form-item
        ><el-alert
          title="项目动态可发送到关联的钉钉群。个人通知包含站内消息和钉钉工作通知，任务动态仅发送给有权限的相关人员。新项目默认开启两类通知。"
          type="info"
          :closable="false"
        /><div class="notify-section"
          ><h3>群聊通知事件</h3
          ><el-checkbox-group v-model="form.notify_events" class="checks"
            ><el-checkbox v-for="(name, key) in groupEvents" :key="key" :value="key">{{
              name
            }}</el-checkbox></el-checkbox-group
          ></div
        ><div class="notify-section"
          ><h3>个人通知事件</h3
          ><el-checkbox-group v-model="form.notify_personal_events" class="checks"
            ><el-checkbox v-for="(name, key) in events" :key="key" :value="key">{{
              name
            }}</el-checkbox></el-checkbox-group
          ></div
        ></template
      >
      <div v-if="!project.archived_at && !['components', 'types', 'lines', 'labels'].includes(tab)" class="settings-form-actions">
        <el-button v-if="tab === 'basic'" :disabled="saving || coverBusy" @click="cancelBasic">取消</el-button>
        <el-button type="primary" :loading="saving" :disabled="coverBusy" @click="save">保存配置</el-button>
      </div>
    </el-form>
  </div>
<el-dialog v-model="transferOpen" title="转让项目" width="520" append-to-body><p>确认后，所选用户成为项目拥有者，你将保留为项目管理员。</p><UserSelect v-model="transferTarget" :disabled-ids="[project.owner]" :project-member-ids="Object.keys(project.members)" aria-label="项目接收人"/><template #footer><el-button @click="transferOpen=false">取消</el-button><el-button type="primary" :loading="transferring" :disabled="!transferTarget" @click="transferProject">确认转让</el-button></template></el-dialog></template>

<style scoped>
.project-settings-panel :deep(.section-head){margin:0 0 16px}.project-settings-panel :deep(.section-head .hint){margin:0}.project-settings-panel :deep(.el-tabs__header){margin-bottom:16px}
.attribute-pool-actions{display:flex;gap:8px}.attribute-pool-actions .el-select{width:260px}.project-attribute-entry{display:grid;grid-template-columns:160px minmax(0,1fr) 64px 40px;gap:12px;align-items:start;padding:12px 0;border-bottom:1px solid var(--el-border-color-extra-light)}.project-attribute-entry-label{font-size:13px;padding-top:6px}.project-attribute-entry-label small{display:block;font-size:12px;color:var(--el-text-color-secondary)}.project-attribute-entry :deep(.el-form-item){margin:0}.project-attribute-entry :deep(.el-form-item__label){display:none}.project-attribute-entry :deep(.dynamic-fields-grid){display:block}.project-attribute-entry>.el-checkbox,.project-attribute-entry>.el-button{height:32px;align-self:start;margin:0}.project-attribute-entry>.el-checkbox .el-checkbox__label{padding-left:6px}

.project-settings-panel{margin-top:0}.project-settings-panel.role-settings-page>.el-tabs{margin-bottom:0}
.notify-section{margin-top:16px}.notify-section h3{font-size:14px;line-height:22px;font-weight:500;margin:0 0 8px}
.basic-info-grid{grid-template-columns:repeat(3,minmax(0,1fr));gap:16px 24px}
.basic-info-grid :deep(.el-form-item){margin-bottom:0}
.basic-info-grid :deep(.el-form-item__label){font-size:12px;line-height:18px;margin-bottom:8px;color:var(--el-text-color-secondary)}
.basic-info-grid :deep(.el-input),.basic-info-grid :deep(.el-select),.basic-info-grid :deep(.el-textarea),.basic-info-grid :deep(.user-display){font-size:13px;line-height:20px}
.basic-info-grid :deep(.el-date-editor){width:100%}
.settings-form-actions{display:flex;gap:8px}.settings-form-actions > .el-button{margin:0}
.basic-cover-editor{margin:24px 0;padding-top:16px;border-top:1px solid var(--el-border-color-light)}
.basic-cover-editor h3{font-size:16px;margin:0 0 16px}
.basic-cover-layout{display:flex;gap:16px;align-items:center;flex-wrap:wrap}
.basic-cover-editor .cover-preview,.basic-cover-placeholder{width:160px;height:96px;object-fit:contain;flex:none;margin:0;border:1px solid var(--el-border-color-light);border-radius:4px;background:var(--el-fill-color-light)}
.basic-cover-placeholder{display:grid;place-items:center;font-size:12px;color:var(--el-text-color-secondary)}
.basic-cover-actions .hint{font-size:12px;margin:8px 0 0}
.project-attribute-settings>.section-head{margin:0 0 16px}
@media(max-width:1000px){.basic-info-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(max-width:640px){.basic-info-grid{grid-template-columns:minmax(0,1fr)}}
.project-attribute-settings{border-top:1px solid var(--el-border-color-light);margin:16px 0;padding-top:16px}.project-attribute-columns{display:grid;grid-template-columns:minmax(180px,1fr) 200px 70px 40px;gap:12px;padding:0 16px 8px;font-size:12px;color:var(--el-text-color-secondary)}@media(max-width:700px){.project-attribute-columns{display:none}.project-attribute-settings>.section-head{flex-wrap:wrap;align-items:flex-start}.attribute-pool-actions{width:100%;flex-wrap:wrap}.attribute-pool-actions .el-select{flex:1;min-width:160px;width:auto}.project-attribute-entry{grid-template-columns:minmax(0,1fr) 64px 40px;gap:8px}.project-attribute-entry-label{grid-column:1/-1;padding-top:0}.project-attribute-entry-label small{display:inline;margin-left:8px}.project-attribute-entry> :nth-child(2){min-width:0}}</style>