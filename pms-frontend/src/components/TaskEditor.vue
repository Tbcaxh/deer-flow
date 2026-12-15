<script setup lang="ts">
import type { FormInstance } from "element-plus";
import { clone } from "../store";
import { provide, ref, reactive, computed, watch, defineAsyncComponent } from "vue";
import {taskDisplayNumber} from "../utils/labels";
import { richTextContext, type RichTextContext } from "../utils/richtext";
import {ElMessage} from "element-plus";
import { api, run } from "../api";
import { state } from "../store";
import type { Task, Project } from "../types";
const RichTextEditor = defineAsyncComponent(
  () => import("./RichTextEditor.vue"),
);
import TaskFormFields from "./TaskFormFields.vue";
import DynamicFields from "./DynamicFields.vue";
import { suggestedIterations, iterationStates } from "../utils/iterations";
const validatedForm = ref<FormInstance>();
const props = defineProps<{
    modelValue: boolean;
    project: Project;
    task?: Task;
    initial?: Partial<Task>;
    relationFrom?: Task;
    relationId?: string;
  }>(),
  emit = defineEmits<{
    (e: "update:modelValue", v: boolean): void;
    (e: "saved"): void;
  }>();
const imageUploads=ref(0);
// 创建任务时暂存的待上传视频占位数（13692）。
const pendingAttachments=ref(0);
const richContext:RichTextContext={projectId:computed(()=>props.project.id),taskId:computed(()=>props.task?.id),uploads:imageUploads,pendingAttachments};
provide(richTextContext,richContext);
import { localDate } from "../utils/quickTaskCreation";
// 新建任务使用同一个本地日期，initial/编辑任务仍可覆盖。
const form = reactive<Partial<Task> & { successors: string[] }>({
    successors: [],
  }),
  busy = ref(false);
const draftTouched = ref(false);
let openingDraft = "", initializingDraft = false;
function draftSnapshot() {
  // Empty editor markup is emitted during initialization and is not user input.
  return JSON.stringify(form, (_key, value) => typeof value === "string" && /^(?:\s|<p>|<\/p>|<br\s*\/?>)*$/.test(value) ? "" : value);
}
function markDraftInput() {
  if (props.modelValue && !props.task && !initializingDraft) draftTouched.value = true;
}
watch(form, () => {
  if (!initializingDraft && draftSnapshot() !== openingDraft) markDraftInput();
}, {deep: true, flush: "sync"});
watch(imageUploads, (count) => { if (count > 0) markDraftInput(); });
const protectDraft = computed(() => !props.task && (draftTouched.value || imageUploads.value > 0));
function beforeClose(done: () => void) {
  if (!protectDraft.value) done();
}
const type = computed(() =>
  props.project.types.find((t) => t.id === form.type_id),
);
const people = computed(() =>
  state.users.filter(
    (u) => u.id === props.project.owner || u.id in props.project.members,
  ),
);
watch(
  () => props.modelValue,
  (v) => {
    if (!v) return;
    initializingDraft = true;
    const t = props.task;
    const today = t ? "" : localDate();
    Object.assign(
      form,
      {
        id: undefined,
        title: "",
        type_id: props.project.types.find(t=>t.id!=="pms-deliverable"&&!(props.project.disabled_task_type_ids||[]).includes(t.id)&&(props.project.can_manage||props.project.creatable_type_ids?.includes(t.id)))?.id || props.project.creatable_type_ids?.[0] || "",
        owner: "",
        participants: [],
        parent_id: null,
        start: today,
        line_ids: [],
        is_milestone:false,
        due: today,
        description: "",
        priority: "normal",
        tags: [],
        iteration: "",
        duration: 1,
        duration_unit: "days",
        dependencies: [],
        access_mode: "inherit",
        allowed_roles: [],
        fields: {},
        successors: [],
      },
      t ? clone(t) : clone(props.initial || {}),
    );
    form.successors = props.project.tasks
      .filter((x) => t && x.dependencies.includes(t.id))
      .map((x) => x.id);
    if (!t) {
      changeType();
      // Initial group defaults survive opening the full form; later type changes still reset them.
      const initial=props.initial;
      if(initial&&Object.hasOwn(initial,'fields'))form.fields=clone(initial.fields||{});
      if(initial&&Object.hasOwn(initial,'status'))form.status=initial.status;
      if(initial&&Object.hasOwn(initial,'priority'))form.priority=initial.priority;
    }
    openingDraft = draftSnapshot();
    draftTouched.value = false;
    initializingDraft = false;
  },
);
function changeType() {
  form.fields = {};
  form.priority=state.priorityModes.find(m=>m.id===(type.value?.priority_mode_id||'default'))?.default_option||undefined;
  form.status = type.value?.states.find((s) => s.category === "todo")?.id;
}
function withoutPendingVideos(html: string) {
  const doc = new DOMParser().parseFromString(html, "text/html");
  doc.querySelectorAll("video[data-pending-attachment]").forEach(node => node.remove());
  return doc.body.innerHTML;
}
async function save() {
  if(busy.value)return;
  if (!(await validatedForm.value?.validate().catch(() => false))) return;
  if(!props.task){for(const key of type.value?.creation_form?.required||[]){if(['is_milestone','access_mode','allowed_roles','dependencies','successors'].includes(key))continue;const value=key.startsWith('field:')?form.fields?.[key.slice(6)]:(form as Record<string,unknown>)[key];if(value==null||value===''||Array.isArray(value)&&!value.length){ElMessage.error('请填写新建任务模板中的必填字段');return;}}}
  busy.value = true;
  await run(async () => {
    let attachmentError = false;
    const body: Record<string, unknown> = {};
    for (const k of [
      "parent_id",
      "is_milestone", "line_ids",
      "title",
      "owner",
      "participants",
      "start",
      "due",
      "description",
      "status",
      "priority",
      "tags",
      "iteration",
      "duration",
      "duration_unit",
      "dependencies",
      "access_mode",
      "allowed_roles",
      "fields",
      "successors",
    ])
      body[k] = form[k as keyof typeof form];
    body.priority=body.priority || null;body.owner=body.owner || null;body.start=body.start || null;body.due=body.due || null;
    if (form.id) {
      body._version = form._version;
      if (!props.project.can_manage)
        for (const k of [
          "parent_id",
      "is_milestone", "line_ids",
          "dependencies",
          "successors",
          "access_mode",
          "allowed_roles",
        ])
          delete body[k];
      await api("/tasks/" + form.id, "PATCH", body);
    } else {
      body.type_id = form.type_id;
      if (props.relationFrom){body.relation_from=props.relationFrom.id;body.relation_version=props.relationFrom._version;body.relation_id=props.relationId||"";}
      const hasPending = pendingAttachments.value > 0;
      if (hasPending) body.description = withoutPendingVideos(form.description || "");
      const created = await api<Task>(
        "/projects/" + props.project.id + "/tasks",
        "POST",
        body,
      );
      if (hasPending && richContext.flushPendingAttachments) {
        try {
          attachmentError = !await richContext.flushPendingAttachments(created.id);
          const description = withoutPendingVideos(form.description || "");
          if (description !== body.description) {
            await api("/tasks/" + created.id, "PATCH", { _version: created._version, description });
          }
        } catch {
          attachmentError = true;
        }
      }
    }
    emit("update:modelValue", false);
    emit("saved");
    if (attachmentError) {
      ElMessage.warning("任务已创建，部分视频未能写入描述，请打开该任务检查附件后补充");
    } else {
      ElMessage.success("任务已保存，相关排期已更新");
    }
  });
  busy.value = false;
}
</script>
<template>
  <el-dialog
    :model-value="modelValue"
    :title="task ? (taskDisplayNumber(task,type) ? taskDisplayNumber(task,type)+' · ' : '')+'编辑任务' : '创建任务'"
    width="min(1040px, calc(100vw - 32px))" class="task-editor-dialog" top="4vh" append-to-body destroy-on-close
    :before-close="beforeClose" :show-close="!protectDraft"
    @update:model-value="(v: boolean) => emit('update:modelValue', v)"
    ><el-form
      ref="validatedForm"
      :disabled="busy"
      :model="form"
      @input.capture="markDraftInput"
      :rules="{
        title: [
          {
            required: true,
            whitespace: true,
            message: '请填写任务标题',
            trigger: 'blur',
          },
        ],

        type_id: [
          { required: true, message: '请选择任务类型', trigger: 'change' },
        ],
        status: [
          { required: true, message: '请选择任务状态', trigger: 'change' },
        ],
      }"
      label-position="top"
      ><TaskFormFields :model="form" :project="project" :task="task" :only-keys="['title']"/><TaskFormFields class="task-create-fixed" :model="form" :project="project" :task="task" :only-keys="['type_id','owner','start','due']" @change-type="changeType"/><TaskFormFields :model="form" :project="project" :task="task" :only-keys="['status']"/><TaskFormFields :model="form" :project="project" :task="task" :exclude-keys="['title','type_id','status','owner','start','due']"/></el-form
    ><template #footer
      ><el-button :disabled="busy" @click="emit('update:modelValue', false)">取消</el-button
      ><el-button type="primary" :loading="busy" :disabled="imageUploads>0" @click="save"
        >保存任务</el-button
      ></template
    ></el-dialog
  >
</template>

<style>
.task-editor-dialog{display:flex;flex-direction:column;height:92dvh;max-height:92dvh;margin-bottom:4vh;}
.task-editor-dialog > .el-dialog__body{flex:1;overflow:auto;min-height:0;scrollbar-gutter:stable;}
.task-editor-dialog > .el-dialog__header,.task-editor-dialog > .el-dialog__footer{flex:none;}
</style>

<style scoped>
.task-create-fixed{grid-template-columns:repeat(4,minmax(0,1fr));}
@media(max-width:800px){.task-create-fixed{grid-template-columns:repeat(2,minmax(0,1fr));}}
</style>
