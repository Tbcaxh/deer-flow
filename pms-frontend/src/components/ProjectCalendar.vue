<script setup lang="ts">
import { ref, computed,onMounted } from "vue";
import type { Project, Task } from "../types";
import {taskStateColor} from "../utils/labels";
import {api,run} from "../api";
import { formatDate } from "../store";
const props = defineProps<{ project: Project }>(),
  emit = defineEmits<{ (e: "select", task: Task): void }>();
const holidays=ref<Record<string,{date:string;name:string;isOffDay:boolean}>>({});
onMounted(()=>run(async()=>{const result=await api<{days:{date:string;name:string;isOffDay:boolean}[]}>("/work-calendar");holidays.value=Object.fromEntries(result.days.map(day=>[day.date,day]));}));
const month = ref(new Date()),
  dateField = ref("due"),
  query = ref("");
const tasks = computed(() =>
  props.project.tasks.filter((t) =>
    t.title.toLocaleLowerCase().includes(query.value.toLocaleLowerCase()),
  ),
);
function taskState(task:Task){return props.project.types.find(type=>type.id===task.type_id)?.states.find(state=>state.id===task.status);}
const legend=computed(()=>{const seen=new Set<string>();return tasks.value.map(task=>taskState(task)).filter(status=>{if(!status)return false;const key=status.name+taskStateColor(status);if(seen.has(key))return false;seen.add(key);return true;});});
// Only the explicit header controls can change the displayed month. Calendar
// date-cell selection events are intentionally not bound back to this state.
function navigateMonth(offset: number) {
  month.value = new Date(month.value.getFullYear(), month.value.getMonth() + offset, 1);
}
function currentMonth() { month.value = new Date(); }
function ignoreBlankDateClick(event: MouseEvent) {
  const target = event.target;
  if (!(target instanceof Element) || !target.closest('.el-calendar-table td')) return;
  if (target.closest('.calendar-task')) return;
  // Stop before Element Plus selects an adjacent-month day, including the
  // padding outside our slot. Task buttons and header navigation stay active.
  event.stopPropagation();
}
function dayTasks(day: string) {
  return tasks.value.filter(
    (t) =>
      (dateField.value === "start" ? t.start : t.due)?.slice(0, 10) === day,
  );
}
</script>
<template>
  <div class="calendar-toolbar toolbar">
    <el-input
      v-model="query"
      clearable
      placeholder="搜索本组件任务"
      aria-label="日历任务搜索"
      style="max-width: 260px"
    /><el-radio-group v-model="dateField"
      ><el-radio-button value="due">截止日期</el-radio-button
      ><el-radio-button value="start">开始日期</el-radio-button></el-radio-group
    ><span class="muted"
      >{{
        tasks.filter((t) => !(dateField === "start" ? t.start : t.due)).length
      }}
      项任务尚未设置日期</span
    ><div class="calendar-status-legend"><span v-for="(status,index) in legend" :key="index"><i :style="{backgroundColor:taskStateColor(status)}"/>{{status?.name}}</span></div>
  </div>
  <el-calendar :model-value="month" class="project-calendar" @click.capture="ignoreBlankDateClick">
    <template #header="{ date }">
      <span class="el-calendar__title">{{ date }}</span>
      <el-button-group><el-button size="small" @click="navigateMonth(-1)">上个月</el-button><el-button size="small" @click="currentMonth">今天</el-button><el-button size="small" @click="navigateMonth(1)">下个月</el-button></el-button-group>
    </template>
    <template #date-cell="{ data }"
      ><div class="calendar-day" :class="{'official-rest-day':holidays[data.day]?.isOffDay,'official-work-day':holidays[data.day]&&!holidays[data.day]?.isOffDay}">
        <div class="calendar-date-heading"><span>{{ Number(data.day.slice(-2)) }}</span><span v-if="holidays[data.day]" class="holiday-label" :title="holidays[data.day]!.name+(holidays[data.day]!.isOffDay?' · 法定休息日':' · 调休上班')">{{holidays[data.day]!.name}} · {{holidays[data.day]!.isOffDay?'休':'班'}}</span></div
        ><el-button
          v-for="task in dayTasks(data.day)"
          :key="task.id"
          text
          class="calendar-task"
          :style="{borderLeftColor:taskStateColor(taskState(task)),backgroundColor:taskStateColor(taskState(task))+'16'}"
          :title="task.title + ' · ' + (taskState(task)?.name || '未设置状态') + ' · ' + formatDate(task.due)"
          @click.stop="emit('select', task)"
          >{{ task.title }}</el-button
        >
      </div></template
    ></el-calendar
  >
</template>

<style scoped>
.calendar-date-heading{display:flex;align-items:center;justify-content:space-between;gap:4px;flex-wrap:wrap}.holiday-label{font-size:11px;color:var(--el-color-danger);line-height:1.6}.official-rest-day{background:var(--el-color-danger-light-9)}.official-work-day .holiday-label{color:var(--el-color-success)}
.calendar-task {border-left:3px solid!important;border-radius:3px!important;padding:4px 6px!important;margin:3px 0!important;text-align:left;}
.calendar-status-legend {display:flex;gap:12px;align-items:center;font-size:12px;margin-left:auto;}.calendar-status-legend span {display:flex;gap:5px;align-items:center;}.calendar-status-legend i{width:8px;height:8px;border-radius:50%;display:inline-block;}
</style>
