<script setup lang="ts">
import {computed,ref,watch} from 'vue';
import {Clock} from '@element-plus/icons-vue';
const props=defineProps<{modelValue?:string|null;disabled?:boolean;label:string;end?:boolean;teleported?:boolean}>();
const emit=defineEmits<{(e:'update:modelValue',value:string|null):void}>();
const withTime=ref(false);
watch(()=>props.modelValue,value=>{withTime.value=!!value?.includes('T')},{immediate:true});
const date=computed(()=>props.modelValue?.slice(0,10)||'');
const time=computed(()=>props.modelValue?.includes('T')?props.modelValue.slice(11,16):'');
// 日期弹窗快捷项：今天、明天，其余取对应周期最后一天（本周/下周=周日，本月/下月=月末，本季/下季=季末，本年=12-31）。
// 按本地日期取零点，避免带出时区偏移。
function dayOffset(days:number){const value=new Date();value.setHours(0,0,0,0);value.setDate(value.getDate()+days);return value;}
// 先把日固定为 1 再调整月份，避免月末溢出（如 3 月 31 日 +1 月变成 5 月 1 日）。
function monthStart(offset:number){const value=dayOffset(0);value.setDate(1);value.setMonth(value.getMonth()+offset);return value;}
function quarterStart(offset:number){const value=dayOffset(0);value.setDate(1);value.setMonth(Math.floor(value.getMonth()/3)*3+offset*3);return value;}
// 周一为一周起点，周期最后一天即周日。
function weekEnd(weeks:number){const value=dayOffset(0);const weekday=(value.getDay()+6)%7;value.setDate(value.getDate()-weekday+weeks*7+6);return value;}
function monthEnd(offset:number){const value=monthStart(offset);value.setMonth(value.getMonth()+1);value.setDate(0);return value;}
function quarterEnd(offset:number){const value=quarterStart(offset);value.setMonth(value.getMonth()+3);value.setDate(0);return value;}
function yearEnd(){const value=dayOffset(0);value.setMonth(11);value.setDate(31);return value;}
const shortcuts=[
  {text:'今天',value:()=>dayOffset(0)},
  {text:'明天',value:()=>dayOffset(1)},
  {text:'本周',value:()=>weekEnd(0)},
  {text:'下周',value:()=>weekEnd(1)},
  {text:'本月',value:()=>monthEnd(0)},
  {text:'下月',value:()=>monthEnd(1)},
  {text:'本季',value:()=>quarterEnd(0)},
  {text:'下季',value:()=>quarterEnd(1)},
  {text:'本年',value:yearEnd},
];
function setDate(value:string|null){emit('update:modelValue',value?(value+(withTime.value&&time.value?'T'+time.value:'')):null);}
function setTime(value:string|null){if(date.value)emit('update:modelValue',date.value+(value?'T'+value:''));}
function toggleTime(){withTime.value=!withTime.value;if(!withTime.value&&date.value)emit('update:modelValue',date.value);}
</script>
<template>
  <el-input v-if="disabled" :model-value="modelValue?.replace('T',' ').slice(0,16)||''" :prefix-icon="Clock" disabled :aria-label="label" />
  <div v-else class="task-date-picker">
    <el-date-picker :model-value="date" type="date" popper-class="pms-task-date-popper" value-format="YYYY-MM-DD" :aria-label="label" :shortcuts="shortcuts" :teleported="teleported!==false" clearable @update:model-value="setDate" />
    <el-time-picker v-if="withTime" :model-value="time" value-format="HH:mm" format="HH:mm" placeholder="选择时间" :aria-label="label+'时分'" :teleported="teleported!==false" clearable @update:model-value="setTime" />
    <el-button link type="primary" :aria-label="label+(withTime?'取消指定时间':'设置时间')" @click.stop="toggleTime">{{withTime?'仅日期':'设置时间'}}</el-button>
  </div>
</template>
<style scoped>
.task-date-picker{display:flex;align-items:center;gap:8px;min-width:0;width:100%}.task-date-picker :deep(.el-date-editor){flex:1;min-width:0;width:auto}.task-date-picker>.el-button{flex:none;margin:0;font-size:var(--el-font-size-small)}
</style>
