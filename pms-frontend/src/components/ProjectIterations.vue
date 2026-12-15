<script setup lang="ts">
import {vSortDrop,moveAtBoundary} from "../utils/sortDrop";
import UserDisplay from "./UserDisplay.vue";
import UserSelect from "./UserSelect.vue";
import { ref, computed, watch, onMounted, onUnmounted } from "vue";
import { ElMessageBox } from "element-plus";
import { api, run } from "../api";
import { state, userName, taskDone } from "../store";
import type { Project, Task } from "../types";
import TaskList from "./TaskList.vue";
import { iterationBurndown } from "../utils/iterationBurndown";
import {
  suggestedIterations,
  iterationStates,
  type Iteration,
} from "../utils/iterations";
const props = defineProps<{ project: Project; componentId?:string }>(),
  emit = defineEmits<{ (e: "saved"): void; (e: "select", t: Task): void }>(),
  rows = ref<Iteration[]>([]),
  selected = ref(
    localStorage.getItem(
      "pms-iteration:" + state.me?.id + ":" + props.project.id + (props.componentId && props.componentId!=='iterations'?':'+props.componentId:''),
    ) || "",
  ),
  open = ref(false),
  form = ref<Partial<Iteration>>({});
const iterationViewKey='pms-iteration-view:'+state.me?.id+':'+props.project.id+(props.componentId && props.componentId!=='iterations'?':'+props.componentId:'');
const iterationView=ref(localStorage.getItem(iterationViewKey)==='tasks'?'tasks':'overview');
watch(iterationView,value=>localStorage.setItem(iterationViewKey,value));
const allOpen = ref(false),
  search = ref("");
const suggested = computed(() => suggestedIterations(rows.value));
const allRows = computed(() =>
  rows.value.filter((r) => r.name.includes(search.value)),
);
const current = computed(() =>
  rows.value.find((x) => x.name === selected.value),
);
const tasks = computed(() =>
  props.project.tasks.filter((t:Task & {deleted_at?:string|null}) => t.iteration === selected.value && !t.archived_at && !t.deleted_at),
);
const done = computed(
  () => tasks.value.filter((t) => taskDone(t, props.project.types)).length,
);
const taskCategory=ref('');
function categoryOfTask(task:Task){return props.project.types.find(type=>type.id===task.type_id)?.states.find(status=>status.id===task.status)?.category;}
const distribution=computed(()=>(['todo','doing','done'] as const).map(key=>({
  key,name:state.categories[key]||{todo:'未开始',doing:'进行中',done:'已完成'}[key],
  count:tasks.value.filter(task=>categoryOfTask(task)===key).length,
})));
const visibleTasks=computed(()=>taskCategory.value?tasks.value.filter(task=>categoryOfTask(task)===taskCategory.value):tasks.value);
function showCategoryTasks(category:string){taskCategory.value=category;iterationView.value='tasks';}
// Category shortcuts have their own view scope, leaving the saved all-task
// filters intact. Long custom component IDs still fit the API's 64-char scope.
function taskContext(base:string){
  if(!taskCategory.value)return base;
  const suffix=':category:'+taskCategory.value;
  if(base.length+suffix.length<=64)return base+suffix;
  let hash=2166136261;for(let index=0;index<base.length;index++)hash=Math.imul(hash^base.charCodeAt(index),16777619)>>>0;
  return base.slice(0,32)+':'+hash.toString(16).padStart(8,'0')+suffix;
}
const taskContextKey=computed(()=>taskContext(props.componentId && props.componentId!=='iterations'?props.componentId:current.value?.id||''));
const taskViewContextKey=computed(()=>taskContext(props.componentId||'iterations'));
// Use per-source getters (not a single array getter): an array getter returns
// a fresh array each run, and Object.is() treats equal-content arrays as changed,
// which would reset taskCategory whenever props.project is replaced (e.g. after
// an inline task edit triggers listChanged).
watch([() => props.project.id, () => props.componentId, selected], () => {
  taskCategory.value = '';
});
watch(selected, (value) =>
  localStorage.setItem(
    "pms-iteration:" + state.me?.id + ":" + props.project.id + (props.componentId && props.componentId!=='iterations'?':'+props.componentId:''),
    value,
  ),
);
const dragged = ref<string>();
async function reorder(target: string,after=false) {
  if (!dragged.value || dragged.value === target || !props.project.can_manage)
    return;
  const source=rows.value.find(row=>row.id===dragged.value),destination=rows.value.find(row=>row.id===target);
  if(!source||!destination)return;
  const copy=moveAtBoundary(rows.value,source,destination,after);
  dragged.value = undefined;
  await run(async () => {
    await api("/projects/" + props.project.id + "/iterations/reorder", "POST", {
      ids: copy.map((r) => r.id),
      _version: props.project._version,
    });
    rows.value = copy;
    emit("saved");
  }, "迭代顺序已保存");
}
async function load() {
  await run(async () => {
    rows.value = await api<Iteration[]>(
      "/projects/" + props.project.id + "/iterations",
    );
    if (!rows.value.some((x) => x.name === selected.value))
      selected.value =
        suggested.value.find((r) => r.status === "active")?.name ||
        suggested.value[0]?.name ||
        "";
  });
}
watch(() => props.project, load, { immediate: true });
function edit(existing?: Iteration) {
  form.value = existing
    ? { ...existing }
    : {
        name: "",
        owner: props.project.owner,
        start: "",
        end: "",
        status: "planned",
        description: "",
      };
  open.value = true;
}
async function save() {
  await run(async () => {
    await api("/projects/" + props.project.id + "/iterations", "POST", {
      ...form.value,
      _version: props.project._version,
    });
    open.value = false;
    selected.value = form.value.name || "";
    emit("saved");
  }, "迭代已保存");
}
// 一键开始/结束迭代：未设置起止日期时自动补当天，其余字段保持不变。
function todayStr(){const value=new Date();const pad=(n:number)=>String(n).padStart(2,'0');return value.getFullYear()+'-'+pad(value.getMonth()+1)+'-'+pad(value.getDate());}
const changingStatus = ref(false);
// 开始/结束迭代是影响任务排期与统计的关键操作，先确认再执行（含未设日期自动补当天的提示）。
async function confirmIterationStatus(status: 'active' | 'closed') {
  const cur = current.value;
  if (!cur || !props.project.can_manage || changingStatus.value) return;
  const reopening = status === 'active' && cur.status === 'closed';
  const title = status === 'active' ? (reopening ? '重新开启迭代' : '开始迭代') : '结束迭代';
  const action = status === 'active' ? (reopening ? '重新开启' : '开始') : '结束';
  const autoNote =
    (status === 'active' && !cur.start ? '迭代尚未设置开始日期，开始后将自动补记为今天。' : '') +
    (status === 'closed' && !cur.end ? '迭代尚未设置结束日期，结束后将自动补记为今天。' : '');
  const pending = tasks.value.filter((t) => !taskDone(t, props.project.types)).length;
  const pendingNote = status === 'closed' && pending
    ? `迭代内仍有 ${pending} 项未完成任务。`
    : '';
  try {
    await ElMessageBox.confirm(
      `确认${action}迭代「${cur.name}」？${autoNote}${pendingNote}`,
      title,
      { confirmButtonText: `确认${action}`, cancelButtonText: '取消', type: 'warning' },
    );
  } catch {
    return;
  }
  await setIterationStatus(status);
}
async function setIterationStatus(status: 'active' | 'closed') {
  const cur = current.value;
  if (!cur || !props.project.can_manage || changingStatus.value) return;
  const patch: Partial<Iteration> = { ...cur, status };
  const today = todayStr();
  if (status === 'active' && !cur.start) patch.start = today;
  if (status === 'closed' && !cur.end) patch.end = today;
  changingStatus.value = true;
  try {
    await run(async () => {
      await api("/projects/" + props.project.id + "/iterations", "POST", { ...patch, _version: props.project._version });
      await load();
      emit("saved");
    }, status === 'active' ? (cur.status === 'closed' ? '迭代已重新开启' : '迭代已开始') : '迭代已结束');
  } finally {
    changingStatus.value = false;
  }
}
// 理想线以当前可见任务数为口径；无历史快照时按任务创建/完成日期近似回溯。
// 图宽用 ResizeObserver 跟随容器实际宽度，让燃尽图占满可用区域。
const burndownEl = ref<HTMLElement>(),
  burndownWidth = ref(680);
let burndownObserver: ResizeObserver | undefined;
function observeBurndown() {
  if (!burndownObserver || !burndownEl.value) return;
  burndownObserver.disconnect();
  burndownObserver.observe(burndownEl.value);
}
watch(burndownEl, observeBurndown);
onMounted(() => {
  if (typeof ResizeObserver === "undefined") return;
  burndownObserver = new ResizeObserver(entries => {
    for (const entry of entries) {
      const width = entry.contentRect.width;
      if (width > 0) burndownWidth.value = width;
    }
  });
  observeBurndown();
});
onUnmounted(() => burndownObserver?.disconnect());
const burndown = computed(() => iterationBurndown(
  current.value,
  tasks.value,
  task => taskDone(task, props.project.types),
  new Date(),
  burndownWidth.value,
));
const burndownHover = ref<{ i: number; x: number; y: number }>();
const burndownPinned = ref(false);
const burndownPoint = computed(() => burndown.value?.points[burndownHover.value?.i ?? -1]);

function trackBurndown(event: PointerEvent | MouseEvent) {
  const chart = burndown.value;
  if (!chart || burndownPinned.value) return;
  const rect = (event.currentTarget as SVGSVGElement).getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const x = event.clientX - rect.left;
  const y = event.clientY - rect.top;
  const progress = (x / rect.width * chart.W - chart.L) / (chart.W - chart.L - chart.R);
  const last = chart.points.length - 1;
  burndownHover.value = {
    i: Math.max(0, Math.min(last, Math.round(progress * last))),
    x: x / rect.width * 100,
    y: y / rect.height * 100,
  };
}

function toggleBurndownPin(event: MouseEvent) {
  if (burndownPinned.value) {
    burndownPinned.value = false;
    trackBurndown(event);
    return;
  }
  trackBurndown(event);
  burndownPinned.value = !!burndownHover.value;
}

watch(current, () => {
  burndownPinned.value = false;
  burndownHover.value = undefined;
});
</script>
<template>
  <div class="section-head iteration-toolbar">
    <el-select v-model="selected" aria-label="选择迭代" class="iteration-picker"
      ><el-option
        v-for="i in suggested"
        :key="i.id"
        :label="i.name + ' · ' + iterationStates[i.status]"
        :value="i.name"
    /></el-select>
    <el-tabs v-if="current" v-model="iterationView" class="iteration-view-tabs"><el-tab-pane label="概览" name="overview"/><el-tab-pane label="任务明细" name="tasks"/></el-tabs>
    <div class="toolbar">
      <el-button @click="allOpen = true">全部迭代</el-button
      ><template v-if="project.can_manage">
        <el-button @click="edit()">新建迭代</el-button
        ><el-button v-if="current" @click="edit(current)">编辑迭代</el-button>
      </template>
    </div>
  </div>
  <el-dialog v-model="allOpen" title="全部迭代" width="900"
    ><el-input v-model="search" clearable placeholder="搜索迭代" />
    <p class="hint">
      列表顺序与主页面的日期排序独立。
    </p>
    <el-table :data="allRows" v-sort-drop="{active:!!dragged&&!!project.can_manage,table:true,drop:(index,after)=>{const row=allRows[index];if(row)reorder(row.id,after)}}"
      ><el-table-column label="排序" width="70"
        ><template #default="{ row }"
          ><span
            class="drag-handle"
            :draggable="project.can_manage"
            @dragstart="dragged = row.id"
            @dragend="dragged=undefined"
            >⠿</span
          ></template
        ></el-table-column
      ><el-table-column prop="name" label="迭代" /><el-table-column
        label="状态"
        width="100"
        ><template #default="{ row }">{{
          iterationStates[row.status]
        }}</template></el-table-column
      ><el-table-column label="开始日期" width="125"
        ><template #default="{ row }">{{
          row.start?.slice(0, 10) || "未设置"
        }}</template></el-table-column
      ><el-table-column label="结束日期" width="125"
        ><template #default="{ row }">{{
          row.end?.slice(0, 10) || "未设置"
        }}</template></el-table-column
      ><el-table-column label="操作" width="140"
        ><template #default="{ row }"
          ><el-button
            link
            @click="
              selected = row.name;
              allOpen = false;
            "
            >查看</el-button
          ><el-button
            v-if="project.can_manage"
            link
            @click="edit(row as Iteration)"
            >编辑</el-button
          ></template
        ></el-table-column
      ></el-table
    ></el-dialog
  >
  <template v-if="current">
    <div v-show="iterationView==='overview'" class="panel">
      <div class="section-head">
        <h2>{{ current.name }}</h2>
        <el-tag>{{
          { planned: "未开始", active: "进行中", closed: "已完成" }[
            current.status as "planned" | "active" | "closed"
          ]
        }}</el-tag>
        <template v-if="project.can_manage">
          <el-button v-if="current.status==='planned'" type="primary" :loading="changingStatus" @click="confirmIterationStatus('active')">开始迭代</el-button>
          <el-button v-if="current.status==='active'" type="warning" :loading="changingStatus" @click="confirmIterationStatus('closed')">结束迭代</el-button>
          <el-button v-if="current.status==='closed'" :loading="changingStatus" @click="confirmIterationStatus('active')">重新开启迭代</el-button>
        </template>
      </div>
      <el-descriptions :column="2"
        ><el-descriptions-item label="负责人"><UserDisplay :user-id="current.owner || project.owner"/></el-descriptions-item
        ><el-descriptions-item label="起止日期"
          >{{ current.start?.slice(0, 10) || "未设置" }} —
          {{ current.end?.slice(0, 10) || "未设置" }}</el-descriptions-item
        ></el-descriptions
      >
      <p class="description">{{ current.description || "暂无迭代说明" }}</p>
      <p>可见任务 {{ tasks.length }} · 已完成 {{ done }}</p>
      <el-progress
        :percentage="tasks.length ? Math.round((done / tasks.length) * 100) : 0"
      />
      <div v-if="burndown" ref="burndownEl" class="iteration-burndown">
        <div class="burndown-head"><h3>燃尽图</h3><span class="hint">剩余任务（实际）与理想进度，移动查看明细，点击固定或取消固定</span></div>
        <div class="burndown-plot">
        <svg @pointermove="trackBurndown" @pointerleave="!burndownPinned && (burndownHover = undefined)"
          @click="toggleBurndownPin" :viewBox="'0 0 '+burndown.W+' '+burndown.H" role="img" aria-label="迭代燃尽图" preserveAspectRatio="xMidYMid meet">
          <g v-for="v in burndown.yTicks" :key="'y'+v">
            <line :x1="burndown.L" :x2="burndown.W-burndown.R" :y1="burndown.y(v)" :y2="burndown.y(v)" stroke="var(--el-border-color-lighter)" stroke-width="1" />
            <text :x="burndown.L-6" :y="burndown.y(v)+4" text-anchor="end" class="burndown-label">{{ v }}</text>
          </g>
          <g v-for="t in burndown.xTicks" :key="'x'+t.i">
            <text :x="burndown.x(t.i)" :y="burndown.H-8" text-anchor="middle" class="burndown-label">{{ burndown.points[t.i]?.d.slice(5) }}</text>
          </g>
          <path v-if="burndown.idealPath" :d="burndown.idealPath" fill="none" stroke="var(--el-text-color-secondary)" stroke-width="1.5" stroke-dasharray="5 4" />
          <path v-if="burndown.actualPath" :d="burndown.actualPath" fill="none" stroke="var(--el-color-primary)" stroke-width="2" />
          <circle v-if="burndown.idealPts.length===1" :cx="burndown.idealPts[0]![0]" :cy="burndown.idealPts[0]![1]" r="4" fill="none" stroke="var(--el-text-color-secondary)" />
          <g v-for="(pt,i) in burndown.actualPts" :key="'p'+i">
            <circle class="burndown-point" :class="{active:burndownHover?.i===i}" :cx="pt[0]" :cy="pt[1]" r="3.5" fill="var(--el-color-primary)" />
          </g>
        </svg>
        <div v-if="burndownHover && burndownPoint" class="burndown-tooltip"
          :class="{ 'is-below': burndownHover.y < 38 }"
          :style="{left: 'clamp(56px, ' + burndownHover.x + '%, calc(100% - 56px))', top: burndownHover.y + '%'}">
          <b>{{ burndownPoint.d.slice(5) }}</b>
          <span>{{ burndownPoint.actual == null ? '暂无实际数据' : '剩余 ' + burndownPoint.actual + ' 项' }}</span>
        </div>
        </div>
      </div>
      <div class="iteration-distribution">
        <div v-for="d in distribution" :key="d.key" class="iteration-category-card" role="button" tabindex="0" :aria-label="'查看'+d.name+'任务列表'" @click="showCategoryTasks(d.key)" @keydown.enter="showCategoryTasks(d.key)">
          <div class="iteration-category-heading"><span>{{ d.name }}</span></div><strong class="iteration-category-count">{{ d.count }}</strong
          ><el-progress
            :percentage="
              tasks.length ? Math.round((d.count / tasks.length) * 100) : 0
            "
            :show-text="false"
          />
        </div>
      </div>
      <p class="hint">统计仅包含你有权查看的任务。</p>
    </div><div v-if="iterationView==='tasks'">
    <el-radio-group v-model="taskCategory" class="iteration-task-filters" aria-label="迭代任务状态筛选"><el-radio-button value="">全部任务 {{tasks.length}}</el-radio-button><el-radio-button v-for="d in distribution" :key="d.key" :value="d.key">{{d.name}} {{d.count}}</el-radio-button></el-radio-group>
    <TaskList
      @changed="emit('saved')"
      :context-key="taskContextKey"
      :view-context-key="taskViewContextKey"
      :tasks="visibleTasks"
      :project="project"
      :types="project.types"
      @select="(t) => emit('select', t)" /></div></template
  ><el-empty v-else description="暂无迭代，可由项目管理员创建" /><el-dialog
    v-model="open"
    title="迭代设置"
    width="600"
    ><el-form label-position="top"
      ><el-form-item label="迭代名称" required
        ><el-input v-model="form.name"
      /></el-form-item>
      <div class="form-grid">
        <el-form-item label="迭代负责人"
          ><UserSelect v-model="form.owner" :users="state.users.filter(u=>u.id===project.owner || u.id in project.members)" aria-label="迭代负责人"/></el-form-item
        ><el-form-item label="迭代状态" required
          ><el-select v-model="form.status"
            ><el-option label="未开始" value="planned" /><el-option
              label="进行中"
              value="active" /><el-option
              label="已完成"
              value="closed" /></el-select></el-form-item
        ><el-form-item label="迭代开始日期"
          ><el-date-picker
            v-model="form.start"
            value-format="YYYY-MM-DD" /></el-form-item
        ><el-form-item label="迭代结束日期"
          ><el-date-picker v-model="form.end" value-format="YYYY-MM-DD"
        /></el-form-item>
      </div>
      <el-form-item label="迭代说明"
        ><el-input
          type="textarea"
          v-model="form.description" /></el-form-item></el-form
    ><template #footer
      ><el-button @click="open = false">取消</el-button
      ><el-button type="primary" @click="save">保存迭代</el-button></template
    ></el-dialog
  >
</template>

<style scoped>
.iteration-category-heading{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:14px;line-height:22px}
.iteration-category-heading>.el-button{margin:0;flex:none}
.iteration-task-filters{margin-bottom:16px;max-width:100%;flex-wrap:wrap}
.iteration-burndown{margin-top:16px}
.burndown-plot{position:relative}
.burndown-head{display:flex;align-items:baseline;gap:8px}
.burndown-head h3{margin:0;font-size:16px;line-height:24px;font-weight:600}
.burndown-head .hint{margin:0}
.burndown-label{font-size:12px;fill:var(--el-text-color-secondary)}
.iteration-burndown svg{width:100%;height:auto;display:block}
/* 燃尽图数据点悬浮与数字提示（13699） */
.burndown-point{transition:r .15s ease,stroke-width .15s ease;cursor:default}
.burndown-point.active{r:5;stroke:var(--el-color-primary);stroke-width:2;fill:var(--el-color-primary)}
.burndown-tooltip{position:absolute;transform:translate(-50%,-130%);display:flex;flex-direction:column;gap:2px;align-items:center;padding:6px 10px;border-radius:6px;background:var(--el-bg-color-overlay);border:1px solid var(--el-border-color-light);box-shadow:var(--el-box-shadow-light);pointer-events:none;font-size:12px;line-height:16px;color:var(--el-text-color-primary);white-space:nowrap;z-index:5}
.burndown-tooltip.is-below{transform:translate(-50%,8px)}
.burndown-tooltip b{font-variant-numeric:tabular-nums}
/* 统计数字点击进入任务列表（13699）：整卡可点，弱化按钮 */
.iteration-category-card{cursor:pointer;border-radius:8px;padding:4px 6px;margin:-4px -6px;transition:background .15s ease}
.iteration-category-card:hover,.iteration-category-card:focus-visible{background:var(--el-fill-color-light);outline:none}
.iteration-category-count{color:var(--el-color-primary);font-variant-numeric:tabular-nums}
.iteration-category-card:hover .iteration-category-count{text-decoration:underline}
</style>
