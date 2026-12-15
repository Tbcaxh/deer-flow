<script setup lang="ts">
import UserDisplay from "./UserDisplay.vue";
import { ref, computed, onMounted, onBeforeUnmount, nextTick, watch } from "vue";
import { taskDone } from "../store";
import {timelineRows} from "../utils/timelineHierarchy";
import {scheduledInterval,scheduledSpanLabel} from "../utils/timelineSchedule";
import {timelineZoomGeometry,timelineZoomLabel} from "../utils/timelineZoom";
import type { Task, TaskType } from "../types";
export interface TimelineSettings {
  scale?: string;
  start?: string;
  end?: string;
  zoom?: number;
  fit?: boolean;
  infoWidth?: number;
}
const props = defineProps<{
  groups: { name: string; tasks: Task[] }[];
  tasks: Task[];
  availableTasks?:Task[];
  hierarchy?:string;
  includeContext?:boolean;
  columns: string[];
  settings: TimelineSettings;
  readonly?: boolean;
  types?: TaskType[];
  label: (key: string) => string;
  value: (task: Task, key: string) => string;
}>();
const emit = defineEmits<{
  (e: "update:settings", value: TimelineSettings): void;
  (e: "select", task: Task): void;
  (e: "fields"): void;
}>();
const expanded=ref<Record<string,boolean>>({});
watch(()=>props.hierarchy,()=>{expanded.value={};});
const visibleGroups=computed(()=>props.groups.map(group=>({...group,rows:timelineRows(group.tasks,props.availableTasks||props.tasks,props.hierarchy||'flat',expanded.value,props.includeContext!==false)})));
const day = 86400000,
  frame = ref<HTMLElement>(),
  available = ref(900);
let observer: ResizeObserver;
const scales: Record<string, string> = {
  day: "按天",
  week: "按周",
  month: "按月",
  quarter: "按季度",
  year: "按年",
};
const scale = computed(() => props.settings.scale || "week");
const zoom = computed(() => geometry.value.zoom);
const date = (value: number) => new Date(value).toLocaleDateString("sv-SE");
const midnight = (value: number) =>
  new Date(new Date(value).toLocaleDateString("sv-SE") + "T00:00:00").getTime();
const extent = computed(() => {
  const starts = props.tasks
    .flatMap((task) => {const interval=scheduledInterval(task);return interval?[interval.start,interval.end]:[];})
    .filter(Number.isFinite);
  const min = starts.length ? Math.min(...starts) : Date.now(),
    max = starts.length ? Math.max(...starts) : min + day * 28;
  return {
    min: midnight(min) - day,
    max: midnight(Math.max(max, min + day * 7)) + day * 2,
  };
});
const range = computed(() => {
  const start = props.settings.start
    ? Date.parse(props.settings.start + "T00:00:00")
    : extent.value.min;
  const end = props.settings.end
    ? Date.parse(props.settings.end + "T00:00:00") + day
    : extent.value.max;
  return {
    start,
    end: Math.max(end, start + day),
    span: Math.max(day, end - start),
  };
});
const interval = computed(() => [
  date(range.value.start),
  date(range.value.end - day),
]);
const infoWidth = computed(() => {
  // 用户拖拽过标题列宽后按 settings.infoWidth 生效（13633）。
  const custom = Number(props.settings.infoWidth);
  if (Number.isFinite(custom) && custom > 0)
    return Math.min(900, Math.max(200, custom));
  return Math.min(
    720,
    Math.max(260, 220 + Math.max(0, props.columns.length - 1) * 100),
  );
});
// 拖拽标题列与时间轴交界处调整左侧信息列宽（13633）。
const resizing = ref(false);
function startResize(event: PointerEvent) {
  if (props.readonly) return;
  event.preventDefault();
  event.stopPropagation();
  resizing.value = true;
  const move = (e: PointerEvent) => {
    const left = frame.value?.getBoundingClientRect().left ?? 0;
    const next = Math.min(900, Math.max(200, e.clientX - left));
    if (next !== infoWidth.value) change({ infoWidth: next });
  };
  const finish = () => {
    resizing.value = false;
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", finish);
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", finish);
}
const infoGrid = computed(() =>
  props.columns
    .map((key) => (key === "title" ? "minmax(140px,2fr)" : "minmax(50px,1fr)"))
    .join(" "),
);
const geometry=computed(()=>timelineZoomGeometry(range.value.span,scale.value,available.value,infoWidth.value,!!props.settings.fit,props.settings.zoom||1));
const axisWidth=computed(()=>geometry.value.axisWidth);
const x = (time: number) =>
  ((time - range.value.start) / range.value.span) * axisWidth.value;
function change(patch: TimelineSettings) {
  if (props.readonly) return;
  emit("update:settings", { ...props.settings, ...patch });
}
function chooseRange(value: string[] | null) {
  change({ start: value?.[0] || "", end: value?.[1] || "", fit: false });
}
function navigate(direction: number) {
  const shift = range.value.span * direction;
  change({
    start: date(range.value.start + shift),
    end: date(range.value.end - day + shift),
  });
  if (frame.value) frame.value.scrollLeft = 0;
}
function today() {
  const days =
      { day: 7, week: 35, month: 180, quarter: 365, year: 1095 }[scale.value] ||
      35,
    now = midnight(Date.now());
  change({
    start: date(now - day * 2),
    end: date(now + day * (days - 2)),
    fit: true,
  });
  if (frame.value) frame.value.scrollLeft = 0;
}
function fitAll() {
  change({ start: "", end: "", fit: true, zoom: 1 });
  if (frame.value) frame.value.scrollLeft = 0;
}
async function wheel(event: WheelEvent) {
  if (!event.ctrlKey && !event.metaKey) return;
  event.preventDefault();
  const element = frame.value!,
    old = axisWidth.value,
    pointer = Math.max(
      0,
      event.clientX - element.getBoundingClientRect().left - infoWidth.value,
    ),
    anchor = (element.scrollLeft + pointer) / old;
  const next = Math.min(
    64,
    Math.max(0.0001, zoom.value * (event.deltaY < 0 ? 1.15 : 1 / 1.15)),
  );
  change({ zoom: next, fit: false });
  await nextTick();
  element.scrollLeft = Math.max(0, anchor * axisWidth.value - pointer);
}
// 合并过密的日期刻度，保留任务日期和用户选择的时间范围。
const tickScale = computed(() => {
  const levels=['day','week','month','quarter','year'];
  const pixelsPerDay=axisWidth.value/(range.value.span/day);
  const minimumWidths=[36,60,76,92,50];
  const durations=[1,7,30,90,365];
  const selected=Math.max(0,levels.indexOf(scale.value));
  return levels.find((_,index)=>index>=selected && pixelsPerDay*durations[index]>=minimumWidths[index])||'year';
});
const ticks = computed(() => {
  let t = new Date(range.value.start);
  if (tickScale.value === "week") t.setDate(t.getDate() - ((t.getDay() + 6) % 7));
  if (["month", "quarter", "year"].includes(tickScale.value)) t.setDate(1);
  if (tickScale.value === "quarter") t.setMonth(Math.floor(t.getMonth() / 3) * 3);
  if (tickScale.value === "year") t.setMonth(0);
  const result = [];
  for (let i = 0; i < 2000 && t.getTime() < range.value.end; i++) {
    const start = t.getTime(),
      year = t.getFullYear(),
      month = t.getMonth() + 1;
    const text =
      tickScale.value === "year"
        ? String(year)
        : tickScale.value === "quarter"
          ? `${year} Q${Math.ceil(month / 3)}`
          : tickScale.value === "month"
            ? `${year}年${month}月`
            : tickScale.value === "week"
              ? `${month}/${t.getDate()} 周`
              : `${month}/${t.getDate()}`;
    if (tickScale.value === "year") t.setFullYear(year + 1);
    else if (tickScale.value === "quarter") t.setMonth(t.getMonth() + 3);
    else if (tickScale.value === "month") t.setMonth(t.getMonth() + 1);
    else t.setDate(t.getDate() + (tickScale.value === "week" ? 7 : 1));
    const left = Math.max(0, x(start)),
      right = Math.min(axisWidth.value, x(t.getTime()));
    result.push({ left, width: Math.max(0, right - left), text });
  }
  return result;
});
const gridBackground = computed(() => {
  const stops = ["var(--pms-transparent) 0px"];
  for (const tick of ticks.value) {
    const edge = infoWidth.value + tick.left + tick.width;
    stops.push(
      `var(--pms-transparent) ${edge - 1}px`,
      `var(--pms-tone-13) ${edge - 1}px`,
      `var(--pms-tone-13) ${edge}px`,
      `var(--pms-transparent) ${edge}px`,
    );
  }
  return "linear-gradient(90deg," + stops.join(",") + ")";
});
function bar(task: Task) {
  const interval=scheduledInterval(task);
  if(!interval)return {};
  return {left:Math.max(0,x(interval.start))+'px',width:Math.max(3,Math.min(axisWidth.value,x(interval.end))-Math.max(0,x(interval.start)))+'px'};
}
function outsideLabel(task:Task){return !task.is_milestone&&Number.parseFloat(bar(task).width||'0')<scheduledSpanLabel(task).length*7+16;}
function barColors(task: Task) {
  const background = props.types?.find(type => type.id === task.type_id)
    ?.states.find(state => state.id === task.status)?.color;
  if (!background || !/^#[0-9a-f]{6}$/i.test(background)) return {};
  const [red, green, blue] = [1, 3, 5].map(index => {
    const value = parseInt(background.slice(index, index + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  const luminance = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  return { background, color: luminance > 0.179 ? "#000" : "#fff" };
}
function inRange(task:Task){const interval=scheduledInterval(task);return !!interval&&interval.end>=range.value.start&&interval.start<=range.value.end;}
const todayX = computed(() => x(Date.now()));
onMounted(() => {
  observer = new ResizeObserver(
    () => (available.value = frame.value?.clientWidth || 900),
  );
  if (frame.value) observer.observe(frame.value);
});
onBeforeUnmount(() => observer?.disconnect());
</script>
<template>
  <div class="timeline-controls">
    <el-select
      aria-label="甘特图时间粒度"
      :model-value="scale"
      @update:model-value="(value) => change({ scale: value, fit: false })"
      ><el-option
        v-for="(label, key) in scales"
        :key="key"
        :label="label"
        :value="key" /></el-select
    ><el-date-picker
      :model-value="interval"
      type="daterange"
      value-format="YYYY-MM-DD"
      start-placeholder="开始日期"
      end-placeholder="结束日期"
      aria-label="甘特图显示区间"
      @update:model-value="chooseRange"
    /><el-button aria-label="上一时间区间" @click="navigate(-1)">←</el-button
    ><el-button @click="today">今天</el-button
    ><el-button aria-label="下一时间区间" @click="navigate(1)">→</el-button
    ><el-button @click="fitAll">适合全部任务</el-button
    ><el-button @click="emit('fields')">⚙ 字段设置</el-button><span class="timeline-zoom-label">缩放 {{ timelineZoomLabel(zoom) }}</span
    ><el-slider
      aria-label="甘特图缩放"
      :model-value="zoom"
      :min="Math.min(0.01,zoom)"
      :max="Math.max(4,zoom)"
      :step="0.01"
      :format-tooltip="timelineZoomLabel"
      @update:model-value="
        (value) => change({ zoom: Number(value), fit: false })
      "
    />
  </div>
  <p class="hint timeline-hint">
    控制键／⌘
    ＋滚轮缩放，横向滚动浏览时间轴。时间范围只影响显示，不修改任务日期。
  </p>
  <div ref="frame" class="timeline-frame" @wheel="wheel">
    <div
      class="timeline-canvas"
      :style="{
        width: axisWidth + infoWidth + 'px',
        '--timeline-info-width': infoWidth + 'px',
        backgroundImage: gridBackground,
      }"
    >
      <div class="timeline-axis">
        <div
          class="timeline-left timeline-axis-title"
          :style="{ gridTemplateColumns: infoGrid }"
        >
          <span v-for="key in columns" :key="key" :title="label(key)">{{
            label(key)
          }}</span>
          <div
            class="timeline-resize-handle"
            :class="{ active: resizing }"
            role="separator"
            aria-label="拖拽调整标题列宽"
            aria-orientation="vertical"
            @pointerdown="startResize"
            @click.stop
            @dblclick.stop="change({ infoWidth: 0 })"
          />
        </div>
        <div class="timeline-axis-ticks" :style="{ width: axisWidth + 'px' }">
          <span
            v-for="tick in ticks"
            :key="tick.left"
            :style="{ left: tick.left + 'px', width: tick.width + 'px' }"
            >{{ tick.text }}</span
          >
        </div>
      </div>
      <section v-for="group in visibleGroups" :key="group.name">
        <h3 class="timeline-group">
          {{ group.name }} · {{ group.tasks.length }}
        </h3>
        <div
          v-for="{task,level,hasChildren,expanded:rowExpanded} in group.rows"
          :key="task.id"
          class="timeline-row"
          :class="{'task-completed':taskDone(task,types||[])}"
          tabindex="0"
          @click="emit('select', task)"
          @keydown.enter="emit('select', task)"
        >
          <div class="timeline-left" :style="{ gridTemplateColumns: infoGrid }">
            <span
              v-for="key in columns"
              :key="key"
              :title="value(task, key)"
              :class="{ 'task-title': key === 'title' }"
              :style="key==='title'?{paddingLeft:level*18+'px',display:'inline-flex',alignItems:'center'}:undefined"
              ><button v-if="key==='title'&&hasChildren" class="timeline-expand" :aria-expanded="rowExpanded" :aria-label="(rowExpanded?'收起子任务：':'展开子任务：')+task.title" @click.stop="expanded[task.id]=!rowExpanded" @keydown.enter.stop>{{rowExpanded?'⌄':'›'}}</button><UserDisplay v-if="['owner','created_by'].includes(key)" :user-id="key==='owner'?task.owner:task.created_by"/><template v-else-if="key==='participants'"><UserDisplay v-for="id in task.participants" :key="id" :user-id="id"/></template            ><template v-else>{{ value(task,key) }}</template></span
            >
            <div
              class="timeline-resize-handle"
              :class="{ active: resizing }"
              role="separator"
              aria-label="拖拽调整标题列宽"
              aria-orientation="vertical"
              @pointerdown="startResize"
            @click.stop
            @dblclick.stop="change({ infoWidth: 0 })"
            />
          </div>
          <div class="timeline-lane" :style="{ width: axisWidth + 'px' }">
            <div
              v-if="inRange(task)"
              class="timeline-task-bar"
              :class="{ 'timeline-milestone': task.is_milestone, 'timeline-label-outside': outsideLabel(task) }"
              :style="{...bar(task), ...barColors(task)}" :title="task.is_milestone?'里程碑':'排期跨度：'+scheduledSpanLabel(task)+'（自然日 / 连续时间）\n'+task.start+' → '+task.due"
            >
              <span v-if="!task.is_milestone" class="timeline-span-label">{{ scheduledSpanLabel(task) }}</span>
            </div>
            <small v-else class="timeline-unscheduled">{{
              task.start && task.due ? "区间外" : "未排期"
            }}</small
            ><span
              v-if="todayX >= 0 && todayX <= axisWidth"
              class="timeline-today"
              :style="{ left: todayX + 'px' }"
            />
          </div>
        </div>
      </section>
    </div>
  </div>
</template>

<style scoped>.timeline-task-bar.timeline-label-outside{overflow:visible;padding-inline:0}.timeline-label-outside>.timeline-span-label{position:absolute;left:calc(100% + 4px);top:0;padding:0 4px;line-height:22px;color:var(--el-text-color-primary);background:var(--el-bg-color);white-space:nowrap}
/* 完成态任务标题置灰（13633，与列表页一致） */
.timeline-row.task-completed .timeline-left>span.task-title{color:var(--el-text-color-secondary)}
/* 标题列宽拖拽手柄（13633） */
.timeline-left>.timeline-resize-handle{position:absolute;right:-4px;top:0;bottom:0;width:9px;cursor:col-resize;z-index:7}
.timeline-left>.timeline-resize-handle::after{content:'';position:absolute;left:3px;top:0;bottom:0;width:2px;background:transparent;transition:background .15s}
.timeline-left>.timeline-resize-handle:hover::after,.timeline-left>.timeline-resize-handle.active::after{background:var(--el-color-primary)}
</style>
