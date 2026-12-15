<script setup lang="ts">
import {vHeaderFit} from "../utils/headerFit";
import {vSortDrop,moveAtBoundary} from "../utils/sortDrop";
import {deadlineTone,deadlineLabel,useDeadlineClock} from "../utils/deadlines";
const deadlineClock=useDeadlineClock();
import {richTextSummary} from '../utils/richTextSummary';
import UserDisplay from "./UserDisplay.vue";
import PriorityDisplay from "./PriorityDisplay.vue";
import LabelTags from "./LabelTags.vue";
import TaskCellEditor from "./TaskCellEditor.vue";
import UserSelect from "./UserSelect.vue";
import QuickTaskCreate from "./QuickTaskCreate.vue";
import {taskCreationProject} from '../utils/taskCreationScope';
import {quickGroupPatch,type CreationGroup} from '../utils/quickGroupCreation';
import {isResolvableViewId,migrateBuiltinViewId,mergeStoredViewConfigs,mergeStoredViewVersions,rememberViewConfig,restoreViewConfig,storedViewConfigs,type StoredViewPreference} from '../utils/viewPreferences';
import {captureViewCopy,requestViewCopy} from '../utils/viewCopy';
import {canRenameView,viewNameError,requestViewRename} from '../utils/viewRename';
import {quickCreationTypes,initialQuickType,quickTaskBody,quickTaskMissingFields,quickTaskRows,taskAncestorIds,renderedTaskNode} from '../utils/quickTaskCreation';
const columnMenus=new Map<string,any>();
function closeColumnMenus(){for(const menu of columnMenus.values())menu?.handleClose();}
function columnMenuVisible(id:string,visible:boolean){if(visible)for(const [key,menu] of columnMenus)if(key!==id)menu?.handleClose();}
const editorTitles: Record<string, string> = {
  filter: "筛选任务",
  sort: "排序设置",
  group: "分组设置",
};
import {matchViewValue,unifiedConditions,evaluateConditions} from '../utils/viewFilters';
import {isPersonnelField,personnelFilterValue,matchPersonnelFilter} from '../utils/personnelFilters';
import {sourceOptionValue,sourceConditionValue,sharedSourceConditionValue} from '../utils/sourceOptions';
import {priorityRank} from "../utils/priorities";
import {colorValue} from "../utils/colors";
import { computed, ref, watch, onMounted, onUnmounted, onUpdated, nextTick, defineAsyncComponent } from "vue";
import {
  Filter,
  Search,
  CaretTop, CaretBottom,
  Sort,
  Operation,
  Setting,
  DocumentAdd,
  Refresh,
  Delete,
  Tickets, Folder, Checked, Grid, Document, Calendar, Timer, Lock,
  Connection, User, UserFilled, Flag, Guide, PriceTag, Share,
  EditPen, List, Histogram, CircleCheck, Plus, Check,
} from "@element-plus/icons-vue";
import { ElDialog, ElPopover, ElMessageBox, ElMessage, ElScrollbar } from "element-plus";
import {taskStateColor,taskStateChipStyle} from "../utils/labels";
import {sharedIterations,iterationStates} from "../utils/iterations";
import TaskViewNav from "./TaskViewNav.vue";
import { Rank, DocumentCopy } from "@element-plus/icons-vue";
import { api, run, ApiError } from "../api";
import { state, userName, formatDate, priorityNames, priorityLabels, priorityOptions, taskDone } from "../store";
import type { Project, Task, TaskType, FieldDef, FieldRow } from "../types";
import GanttTimeline, { type TimelineSettings } from "./GanttTimeline.vue";
import DynamicFields from "./DynamicFields.vue";
import ValueInput from "./ValueInput.vue";
const props = defineProps<{
  tasks: Task[];
  archiveMode?:"active"|"archived";
  projectOptions?:{id:string;name:string}[];
  contextTasks?: Task[];
  project?: Project;
  types: TaskType[];
  presentation?: "list" | "board" | "gantt";
  contextKey?: string;
  viewContextKey?:string;
}>();
const emit = defineEmits<{
  (e: "select", task: Task): void;
  (e: "changed", task?: Task): void;
}>();
// 行内单元格编辑本地合并最新任务数据，避免父级整页重载导致列表闪现/行序重排（13693）。
// 仍向上发出更新后的任务，让父级做视图级刷新（Project 的 project 为 shallowRef 需浅拷贝触发重算）。
function cellChanged(updated?: Task) {
  if (!updated) { emit("changed"); return; }
  for (const source of [props.tasks, props.contextTasks, props.project?.tasks]) {
    const target = source?.find((t) => t.id === updated.id);
    if (target) Object.assign(target, updated);
  }
  emit("changed", updated);
}
const listRoot = ref<HTMLElement>();
const listHeight = ref('');
const tableViewportHeight=ref(400);
const horizontalBar=ref<InstanceType<typeof ElScrollbar>>();
const horizontalOverflow=ref(0);
const horizontalContentWidth=ref(0);
let horizontalFrame=0;
function tableScrollers(){return Array.from(listRoot.value?.querySelectorAll<HTMLElement>('.task-data-table:not(.task-header-table) .el-scrollbar__wrap')||[]);}
function syncHorizontalScroll(left:number){
  for(const scroller of tableScrollers())if(Math.abs(scroller.scrollLeft-left)>1)scroller.scrollLeft=left;
  const header=listRoot.value?.querySelector<HTMLElement>('.task-header-table .el-table__header-wrapper');
  if(header && Math.abs(header.scrollLeft-left)>1)header.scrollLeft=left;
  if(horizontalBar.value?.wrapRef && Math.abs(horizontalBar.value.wrapRef.scrollLeft-left)>1)horizontalBar.value.setScrollLeft(left);
}
function tableScrolled(event:Event){const target=event.target as HTMLElement;if(target.matches('.task-data-table .el-scrollbar__wrap'))syncHorizontalScroll(target.scrollLeft);}
function blankAreaWheel(event:WheelEvent){
  if(event.defaultPrevented || event.ctrlKey || horizontalOverflow.value<=1 || !(event.target instanceof Element) || event.target.closest('.task-data-table'))return;
  const delta=event.deltaX || (event.shiftKey?event.deltaY:0);
  if(!delta || (!event.shiftKey && Math.abs(event.deltaY)>Math.abs(delta)))return;
  const scroller=tableScrollers()[0];
  if(!scroller)return;
  const scale=event.deltaMode===1?16:event.deltaMode===2?scroller.clientWidth:1;
  const current=horizontalBar.value?.wrapRef?.scrollLeft??scroller.scrollLeft;
  const next=Math.max(0,Math.min(horizontalOverflow.value,current+delta*scale));
  if(Math.abs(next-current)<1)return;
  event.preventDefault();syncHorizontalScroll(next);
}
function measureHorizontalBar(){
  cancelAnimationFrame(horizontalFrame);
  horizontalFrame=requestAnimationFrame(()=>{
    const scrollers=tableScrollers();
    const available=listRoot.value?.querySelector<HTMLElement>('.task-list-scroll')?.clientHeight;
    if(available)tableViewportHeight.value=Math.max(180,available-(config.value.group==='none'?2:72));
    const overflow=Math.max(0,...scrollers.map(el=>el.scrollWidth-el.clientWidth));
    horizontalOverflow.value=overflow;
    horizontalContentWidth.value=(listRoot.value?.clientWidth||0)+overflow;
    if(scrollers.length)nextTick(()=>syncHorizontalScroll(scrollers[0].scrollLeft));
  });
}
onUpdated(measureHorizontalBar);
let listResizeObserver: ResizeObserver | undefined;
function fitListViewport() {
  if (!listRoot.value || ['board', 'gantt'].includes(props.presentation || '')) return;
  measureHorizontalBar();
  const top = listRoot.value.getBoundingClientRect().top;
  if (listRoot.value.getClientRects().length) listHeight.value = `${Math.max(240, window.innerHeight - top - 16)}px`;
}
onMounted(() => {
  window.addEventListener('resize', fitListViewport);
  listResizeObserver = new ResizeObserver(fitListViewport);
  if (listRoot.value) listResizeObserver.observe(listRoot.value);
  if (listRoot.value?.parentElement) listResizeObserver.observe(listRoot.value.parentElement);
  nextTick(fitListViewport);
});
onUnmounted(() => {
  window.removeEventListener('resize', fitListViewport);
  listResizeObserver?.disconnect();
  cancelAnimationFrame(horizontalFrame);
});
const narrowScreen = ref(window.innerWidth < 768);
function updateScreenSize(){narrowScreen.value=window.innerWidth<768;}
onMounted(()=>window.addEventListener('resize',updateScreenSize));
onUnmounted(()=>window.removeEventListener('resize',updateScreenSize));
const selection = ref<Record<string, Task[]>>({});
const quickSearch = ref('');
const quickSearchDraft=ref('');
const selectedTasks = computed(() => Object.values(selection.value).flat());
function selectableRows(rows: TaskNode[]): Task[] {
  return rows.flatMap(row => [
    ...(row.can_edit && !row.hierarchy_context ? [row] : []),
    ...selectableRows(row.children || []),
  ]);
}
function rowSelected(group: string, task: Task) {
  return !!selection.value[group]?.some(row => row.id === task.id);
}
const releasedSelection=ref('');
function selectRow(group: string, task: Task, checked: boolean, event?:Event) {
  if (!task.can_edit || (task as TaskNode).hierarchy_context) return;
  selection.value[group] = checked
    ? [...(selection.value[group] || []).filter(row => row.id !== task.id), task]
    : (selection.value[group] || []).filter(row => row.id !== task.id);
  const input=event?.target as HTMLElement|undefined;
  if(!checked&&!input?.matches(':focus-visible')){releasedSelection.value=task.id;input?.blur();}
  else releasedSelection.value='';
}
function groupSelection(group: string, rows: TaskNode[]) {
  const eligible = selectableRows(rows), chosen = eligible.filter(row => rowSelected(group, row));
  return {all: eligible.length > 0 && chosen.length === eligible.length, partial: chosen.length > 0 && chosen.length < eligible.length, disabled: !eligible.length};
}
const batchOpen = ref(false),
  batchKind = ref("owner"),
  batchValue = ref<string | number | boolean | null>(""),
  batchFields = ref<FieldRow>({}),
  batchField = ref("priority"),
  batchBusy = ref(false);
const selectedTypes = computed(() =>
  props.types.filter((type) =>
    selectedTasks.value.some((t) => t.type_id === type.id),
  ),
);
const commonStates = computed(() =>
  (selectedTypes.value[0]?.states || []).filter((status) =>
    selectedTypes.value.every((type) =>
      type.states.some(
        (s) =>
          s.id === status.id &&
          s.category === status.category &&
          s.name === status.name,
      ),
    ),
  ),
);
const commonFields = computed(() =>
  (selectedTypes.value[0]?.fields || []).filter((field) =>
    selectedTypes.value.every((type) =>
      type.fields.some(
        (f) =>
          f.key === field.key &&
          JSON.stringify({ ...f, attribute_id: null }) ===
            JSON.stringify({ ...field, attribute_id: null }),
      ),
    ),
  ),
);
const selectedDefinition = computed(() =>
  commonFields.value.find((f) => "field:" + f.key === batchField.value),
);
// 批量变更迭代：候选与详情页一致（未完成在前，最近已完成取 3 个）。
// 跨项目时必须取选中项目的交集，并集里的迭代属于别的项目，提交会被后端以“迭代不存在”拒绝。
const batchProjects = computed(() =>
  selectedProjects.value.length ? selectedProjects.value : props.project ? [props.project] : [],
);
const batchIterationLists = computed(() =>
  batchProjects.value.map((project) => {
    // iteration_details 仅在项目详情接口返回；state.projects 里的列表副本可能没有，
    // 因此当前项目优先取 props.project（始终带详情）。
    const source =
      project.id === props.project?.id && props.project?.iteration_details?.length
        ? props.project
        : project;
    return source.iteration_details
      || source.iterations.map((name) => ({ id: name, name, status: 'planned' }));
  }),
);
const batchIterationOptions = computed(() => sharedIterations(batchIterationLists.value));
const batchIterationCrossProject = computed(() => batchProjects.value.length > 1);
const batchIterationHint = computed(() => {
  if (batchField.value !== 'iteration') return '';
  if (!batchIterationCrossProject.value) return '';
  return batchIterationOptions.value.length
    ? '候选项为选中项目的共同迭代；只属于某个项目的迭代需按项目分别修改。'
    : '选中的任务分属多个项目，且这些项目没有共同迭代，请按项目分别修改迭代。';
});
const selectedProjects = computed(() =>
  state.projects.filter((p) =>
    selectedTasks.value.some((t) => t.project_id === p.id),
  ),
);
const owners = computed(() =>
  state.users.filter(
    (u) =>
      u.active &&
      selectedProjects.value.every(
        (p) => u.id === p.owner || u.id in p.members,
      ),
  ),
);
const canDelete = computed(
  () =>
    !!selectedTasks.value.length &&
    selectedTasks.value.every(t=>t.can_edit),
);
function openBatch(kind: string) {
  if(selectedTasks.value.length>200){ElMessage.warning("每次最多处理 200 项任务，请减少选择");return;}
  batchKind.value = kind;
  batchValue.value = "";
  batchFields.value = {};
  batchField.value = "priority";
  batchOpen.value = true;
}
async function submitBatch() {
  batchBusy.value = true;
  await run(async () => {
    let patch: Record<string, unknown> = {};
    if (batchKind.value !== "delete") {
      if (batchKind.value === "attribute" && selectedDefinition.value)
        patch = { fields: batchFields.value };
      else {
        const key =
          batchKind.value === "attribute" ? batchField.value : batchKind.value;
        if (key === "iteration" && batchValue.value !== false) {
          if (!batchValue.value) throw new Error("请选择新迭代或清空迭代");
          if (!batchIterationOptions.value.some((row) => row.name === batchValue.value))
            throw new Error(
              batchIterationCrossProject.value
                ? "所选迭代不属于全部选中项目，请按项目分别修改迭代"
                : "所选迭代不属于这些任务所在的项目，请重新选择",
            );
        }
        if (batchValue.value === "" && key !== "description")
          throw new Error("请填写要设置的值");
        // 「清空迭代」选项以 false 哨兵区分于未选择，提交前归一为空串。
        const value = batchValue.value === false ? "" : batchValue.value;
        patch = { [key]: value };
      }
    }
    await api("/tasks/batch", "POST", {
      operation: batchKind.value === "delete" ? "delete" : "update",
      tasks: selectedTasks.value.map((t) => ({
        id: t.id,
        _version: t._version,
      })),
      patch,
    });
    batchOpen.value = false;
    selection.value = {};
    emit("changed");
  }, "批量操作已完成");
  batchBusy.value = false;
}
interface Config {
  presentation?: string;
  timeline?: TimelineSettings;
  conditions: { field: string; operator: string; value: string; required?:boolean }[];
  relation: string;
  completion: string;
  query: string;
  tag: string;
  sort: string;
  descending: boolean;
  group: string;
  group_direction?:string;
  collapsed_groups?:string[];
  columns: string[];
  column_widths: Record<string,number>;
  density: string;
  project_ids: string[];
  hierarchy: string;
  tree_hierarchy?:string;
  context_key?:string;
  condition_logic?:string;
  include_context?:boolean;
  manual_order?:string[];
}
interface View {
  id: string;
  name: string;
  owner_id: string;
  scope: string;
  config: Config;
  _version: number;
}
const defaults = (): Config => ({
  hierarchy: "tree",
  context_key:props.viewContextKey??props.contextKey??'',
  condition_logic:'and',
  include_context:true,
  collapsed_groups:[],
  group_direction:"",
  column_widths: {},
  project_ids: [],
  density: "normal",
  conditions: [],
  relation: "all",
  completion: "all",
  query: "",
  tag: "",
  sort: "due",
  descending: false,
  presentation: props.presentation || "list",
  group: props.presentation === "board" ? "category" : "none",
  columns:
    props.presentation === "gantt"
      ? ["title", "owner", "status"]
      : ["title", ...(!props.project?["project_id"]:[]), "type_id", "status", "owner", "due", "tags"],
});
const config = ref<Config>(defaults()),
  views = ref<View[]>([]),
  selected = ref("builtin:all"),
  open = ref(false),
  viewName = ref(""),
  scope = ref("personal");
const showAllFields = ref(false);
const compactList = computed(() => narrowScreen.value && !showAllFields.value);
const tableColumns = computed(() => compactList.value
  ? ['title', ...config.value.columns.filter(key => key === 'status')]
  : config.value.columns);
function tableColumnWidth(key: string) {
  return compactList.value ? (key === 'status' ? 84 : undefined) : config.value.column_widths?.[key];
}
function tableColumnMinWidth(key: string) {
  if (tableColumnWidth(key)) return undefined;
  return key === 'title' ? (compactList.value ? 140 : 280) : 150;
}
const viewConfigs=ref<Record<string,Config>>({});
const viewConfigVersions=ref<Record<string,number>>({});
const viewOrder=ref<string[]>([]);
const hiddenViews = ref<string[]>([]),
  manageOpen = ref(false);
const builtins = [
  { id: "builtin:all", name: "全部任务" },
  { id: "builtin:owner", name: "我负责的任务" },
  { id: "builtin:open", name: "未完成的任务" },
  {id:"builtin:done",name:"已完成的任务"},
];
const builtinViewIds = builtins.map((view) => view.id);
const managedViews=computed(()=>{const ranks=new Map(viewOrder.value.map((id,i)=>[id,i]));return [...builtins.map(v=>({...v,scope:'builtin'})),...views.value].sort((a,b)=>(ranks.get(a.id)??999999)-(ranks.get(b.id)??999999));});
const navItems=computed(()=>managedViews.value.filter(v=>!hiddenViews.value.includes(v.id)));
const draggedView=ref<string>();
function dropView(target:string,after=false){const source=draggedView.value;draggedView.value=undefined;if(!source||source===target)return;viewLayoutRevision+=1;viewOrder.value=moveAtBoundary(managedViews.value.map(v=>v.id),source,target,after);persist();}
function moveView(id:string,step:number){const ids=managedViews.value.map(v=>v.id),index=ids.indexOf(id),target=index+step;if(index<0||target<0||target>=ids.length)return;viewLayoutRevision+=1;ids.splice(index,1);ids.splice(target,0,id);viewOrder.value=ids;persist();}
const locked = computed(
  () => current.value?.scope === "project" && !props.project?.can_manage,
);
function createView() {
  viewName.value = "";
  scope.value = "personal";
  open.value = true;
}
function setShown(id: string, shown: boolean) {
  if(!shown && navItems.value.length===1 && navItems.value[0].id===id)return;
  viewLayoutRevision+=1;
  hiddenViews.value = shown
    ? hiddenViews.value.filter((x) => x !== id)
    : [...new Set([...hiddenViews.value, id])];
  if (!shown && selected.value === id) choose(navItems.value[0]?.id||'builtin:all',true);
  persist();
}
const copyingView=ref(false);
const renamingViewId=ref<string>();
function canManageView(view:{scope:string;owner_id?:string}|undefined){return canRenameView(view,state.me?.id,!!props.project?.can_manage);}
async function renameView(view:View){
  if(renamingViewId.value||copyingView.value||!loaded.value||!canManageView(view))return;
  renamingViewId.value=view.id;
  try{
    const context=preferenceKey(),sequence=loadSequence;
    const isActive=()=>context===preferenceKey()&&sequence===loadSequence;
    const result=await ElMessageBox.prompt('填写新的视图名称','重命名视图',{
      inputValue:view.name,inputValidator:value=>viewNameError(value)||true,
      confirmButtonText:'保存',cancelButtonText:'取消',
    });
    await run(async()=>{
      const previousSave=pendingViewSaves.get(view.id);
      let renamed:View|undefined;
      const pending=definitionQueue.catch(()=>{}).then(async()=>{
        renamed=await requestViewRename<Config,View>(result.value,{
          request:api,pendingSave:previousSave,
          resolveSource:()=>views.value.find(item=>item.id===view.id),
          canRename:canManageView,isActive,
        });
        if(!renamed||!isActive())return;
        const currentSource=views.value.find(item=>item.id===view.id);
        if(currentSource)Object.assign(currentSource,renamed);
      });
      definitionQueue=pending;
      pendingViewSaves.set(view.id,pending);
      await pending;
      if(renamed&&isActive())ElMessage.success('视图已重命名');
    });
  }catch(error){
    if(error!=='cancel'&&error!=='close')ElMessage.error(error instanceof Error?error.message:'重命名视图失败');
  }finally{renamingViewId.value=undefined;}
}
async function copyView(view?: View) {
  if(copyingView.value||renamingViewId.value||!loaded.value)return;
  copyingView.value=true;
  try {
    const context=preferenceKey(),sequence=loadSequence;
    const sourceId=view?.id||selected.value;
    const source=view||current.value;
    const snapshot=captureViewCopy(sourceId,source?.name||builtins.find(v=>v.id===sourceId)?.name||'任务视图',props.project?.id||null,sourceId===selected.value?config.value:source?.config||config.value,!!source);
    const isActive=()=>context===preferenceKey()&&sequence===loadSequence;
    // Keep the outgoing builtin/personal configuration before opening the prompt.
    persist();
    const result = await ElMessageBox.prompt("填写新视图名称", "复制视图", {
      inputValue:snapshot.name+' · 副本',
      inputValidator: (value) => !!value?.trim() || "请填写名称",
    });
    await run(async () => {
      const copied=await requestViewCopy<Config,View>(snapshot,result.value,{
        request:api,pendingSave:()=>pendingViewSaves.get(sourceId),
        resolveSource:()=>views.value.find(v=>v.id===sourceId),isActive,
      });
      if(!copied||!isActive())return;
      // A new view is additive: reloading here can reapply an older preference
      // while the outgoing view's preference/save is still being synchronized.
      views.value=[...views.value,copied];
      choose(copied.id,true);
      ElMessage.success('视图已复制');
    });
  } catch(error) {
    if(error!=='cancel'&&error!=='close')ElMessage.error(error instanceof Error?error.message:'复制视图失败');
  } finally {
    copyingView.value=false;
  }
}
async function deleteView(view: View) {
  try {
    await ElMessageBox.confirm(
      "仅删除视图配置，任务数据不受影响。",
      "删除视图",
    );
    await run(async () => {
      await api("/task-views/" + view.id, "DELETE", {
        _version: view._version,
      });
      await load();
    }, "视图已删除");
  } catch {
    /* Cancel. */
  }
}
const densityLabels: Record<string, string> = {
  compact: "紧凑",
  normal: "中等",
  loose: "宽松",
};
const editor = ref("");
const draft = ref<Config>(defaults());
const dragged = ref<string>();
const editorAnchor = ref<HTMLElement>();
let editorView = '';
function dismissConfig(event:PointerEvent){
 if(!editor.value || editor.value==='columns')return;
 const target=event.target as HTMLElement;
 if(editorAnchor.value?.contains(target) || target.closest('.task-config-popover,.el-popper'))return;
 editor.value='';
}
onMounted(()=>document.addEventListener('pointerdown',dismissConfig,true));
onUnmounted(()=>document.removeEventListener('pointerdown',dismissConfig,true));

function configure(section: string, event?: MouseEvent) {
  if (event) editorAnchor.value = event.currentTarget as HTMLElement;
  if (locked.value) return;
  if(editor.value===section){editor.value='';return;}
  draft.value = normalizeConfig(JSON.parse(JSON.stringify(config.value)));
  editorView = selected.value;
  editor.value = section;
}
function applyConfig() {
  if (locked.value || editorView !== selected.value) {editor.value='';return;}
  config.value = JSON.parse(JSON.stringify(draft.value));
  editor.value = "";
}
function moveColumn(key: string, offset: number) {
  const list = draft.value.columns,
    index = list.indexOf(key),
    target = index + offset;
  if (target < 0 || target >= list.length) return;
  list.splice(index, 1);
  list.splice(target, 0, key);
}
function beginColumnDrag(key: string, event: DragEvent) {
  dragged.value = key;
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", key);
  }
}
function dropColumn(target: string,after=false) {
  if (!dragged.value || dragged.value === target) return;
  draft.value.columns=moveAtBoundary(draft.value.columns,dragged.value,target,after);
  dragged.value = undefined;
}
function fieldIdentity(field:FieldDef):string {return JSON.stringify([field.name,field.type==='table'?'table':'scalar'])}
const sharedFields = computed(() => {
  const map = new Map<
    string,
    { key: string; name: string; entries: { type: string; field: FieldDef }[] }
  >();
  for (const type of props.types)
    for (const field of type.fields) {
      if (props.presentation === "list" && field.type === "table") continue;
      const identity = fieldIdentity(field);
      if (!map.has(identity))
        map.set(identity, {
          key: "field:" + type.id + ":" + field.key,
          name: field.name,
          entries: [],
        });
      map.get(identity)!.entries.push({ type: type.id, field });
    }
  return [...map.values()];
});
function canonical(key: string) {
  const legacyKey=key.startsWith('field:')?key.split(':').at(-1):undefined;
  if(legacyKey&&['wt_1','source_number','wt_number','verified_9f42dac67e'].includes(legacyKey)&&!props.types.some(t=>t.fields.some(f=>f.key===legacyKey&&f.name!=='编号')))return 'number';
  return (
    sharedFields.value.find((f) =>
      f.entries.some((e) => key === "field:" + e.type + ":" + e.field.key),
    )?.key || key
  );
}
const headerDragged=ref<string>();
let ignoreHeaderClickUntil=0;
function beginHeaderDrag(key:string){headerDragged.value=key;ignoreHeaderClickUntil=Number.POSITIVE_INFINITY;}
function endHeaderDrag(){headerDragged.value=undefined;ignoreHeaderClickUntil=Date.now()+250;}
function sortHeader(key:string){
  if(locked.value || Date.now()<ignoreHeaderClickUntil)return;
  const current=config.value;
  config.value={...current,sort:key,descending:current.sort===key ? !current.descending : false};
}
function selectSearchedField(event: KeyboardEvent) {
  if (event.key !== "Enter" || event.isComposing || event.keyCode === 229 || !(event.target instanceof HTMLInputElement)) return;
  const input = event.target;
  if (!input.value) return;

  event.preventDefault();
  event.stopPropagation();

  const query = input.value.toLocaleLowerCase();
  const match = columns.value.find(column => column.name.toLocaleLowerCase().includes(query));
  if (!match || draft.value.columns.includes(match.key)) return;

  draft.value.columns = [...draft.value.columns, match.key];
  input.value = "";
  input.dispatchEvent(new Event("input", { bubbles: true }));
}
function sortLabel(key:string){return '按'+(columns.value.find(c=>c.key===key)?.name||'字段')+'排序，当前'+(config.value.sort===key?(config.value.descending?'降序':'升序'):'未排序');}

function reorderHeader(target:string,after=false){
  const source=headerDragged.value;endHeaderDrag();
  if(locked.value || !source || source===target)return;
  const next=moveAtBoundary(config.value.columns,source,target,after);
  config.value={...config.value,columns:next};
}
function resizeHeader(width:number,_old:number,column:any){
  ignoreHeaderClickUntil=Date.now()+250;
  if(locked.value || !config.value.columns.includes(column.property))return;
  config.value={...config.value,column_widths:{...config.value.column_widths,[column.property]:Math.max(80,Math.min(1200,Math.round(width)))}};
}
function autoFitColumn(key:string,event?:Event){
  if(locked.value)return;
  const canvas=document.createElement('canvas'),context=canvas.getContext('2d');
  if(!context)return;
  const cell=(event?.currentTarget as HTMLElement | null)?.closest('th');
  context.font=cell?getComputedStyle(cell).font:'13px sans-serif';
  const texts=[columns.value.find(column=>column.key===key)?.name || '',...filtered.value.map(task=>value(task,key,true))];
  let maximum=0;
  for(const text of texts)for(const line of String(text || '').split('\n'))maximum=Math.max(maximum,context.measureText(line.slice(0,500)).width);
  const width=Math.max(80,Math.min(1200,Math.ceil(maximum)+56+(key==='title'?48:0)));
  config.value={...config.value,column_widths:{...config.value.column_widths,[key]:width}};
}
function hideColumn(key:string){if(!locked.value && config.value.columns.length>1)config.value.columns=config.value.columns.filter(column=>column!==key);}
function normalizeConfig(value: Config): Config {
  return {
    ...value,
    hierarchy:/^depth:\d+$/.test(value.hierarchy)?'depth:'+Math.max(1,Math.min(6,Number(value.hierarchy.split(':')[1]))):(value.hierarchy || "tree"),
    include_context: value.include_context !== false,
    columns: [...new Set(value.columns.map(canonical))],
    column_widths: value.column_widths || {},
    sort: canonical(value.sort),
    group: canonical(value.group),
    relation:'all', completion:'all', query:'', tag:'',
    conditions: unifiedConditions(value).filter(c=>c.field!=='archive').map((c) => ({
      ...c,
      field: canonical(c.field),
    })),
  };
}
const columns = computed(() => [
  { key: "title", name: "任务标题" },
  { key: "number", name: "编号" },
  { key: "project_id", name: "所属项目" },
  { key: "type_id", name: "任务类型" },
  { key: "status", name: "状态" },
  { key: "category", name: "状态类型" },
  { key: "description", name: "任务描述" },
  { key: "created_at", name: "创建时间" },
  { key: "updated_at", name: "更新时间" },
  { key: "completed_at", name: "完成时间" },
  { key: "duration", name: "标准工期" },
  { key: "duration_unit", name: "工期单位" },
  { key: "access_mode", name: "访问模式" },
  { key: "allowed_roles", name: "可访问角色" },
  { key: "dependencies", name: "前置任务" },
  { key: "owner", name: "负责人" },
  { key: "created_by", name: "创建人" },
  { key: "participants", name: "参与人" },
  { key: "start", name: "开始时间" },
  { key: "due", name: "截止时间" },
  { key: "priority", name: "优先级" },
  { key: "iteration", name: "迭代" },
  { key: "tags", name: "标签" },
  { key: "line_ids", name: "计划线" },
  ...sharedFields.value.map((field) => ({ key: field.key, name: field.name })),
]);
const nativeFieldIcons: Record<string, typeof Tickets> = {
  title: Tickets, number: Tickets, project_id: Folder, type_id: Grid, status: Checked,
  category: Grid, description: Document, created_at: Calendar,
  updated_at: Calendar, completed_at: Calendar, start: Calendar, due: Calendar,
  duration: Timer, duration_unit: Timer, access_mode: Lock, allowed_roles: Lock,
  dependencies: Connection, owner: User, created_by: User, participants: UserFilled,
  priority: Flag, iteration: Guide, tags: PriceTag, line_ids: Share,
};
const dataTypeIcons: Record<string, typeof Tickets> = {
  text: EditPen, richtext: Document, integer: Histogram, decimal: Histogram,
  percent: Histogram, date: Calendar, checkbox: CircleCheck, select: List, table: Grid,
};
function fieldIcon(key: string) {
  if (nativeFieldIcons[key]) return nativeFieldIcons[key];
  const definition = sharedFields.value.find(field => field.key === canonical(key))?.entries[0]?.field;
  return dataTypeIcons[definition?.type || 'text'] || EditPen;
}
const current = computed(() =>
  views.value.find((v) => v.id === selected.value),
);
const canChange = computed(
  () => canManageView(current.value),
);
function raw(t: Task, key: string): unknown {
  if (key.startsWith("field:")) {
    const field = sharedFields.value
      .find((f) => f.key === canonical(key))
      ?.entries.find((e) => e.type === t.type_id)?.field;
    return field ? sourceOptionValue(field,t.fields[field.key]) : null;
  }
  if (key === "category")
    return props.types
      .find((type) => type.id === t.type_id)
      ?.states.find((s) => s.id === t.status)?.category;
  return (t as unknown as Record<string, unknown>)[key];
}
function hasListCellValue(task: Task, key: string): boolean {
  const fieldValue = raw(task, key);
  if (fieldValue == null) return false;
  if (typeof fieldValue === "string") return fieldValue.trim() !== "";
  return !Array.isArray(fieldValue) || fieldValue.length > 0;
}
function value(t: Task, key: string, blankEmpty = false): string {
  if (blankEmpty && !hasListCellValue(t, key)) return "";
  const unset = blankEmpty ? "" : "未设置";
  if(key==='description')return richTextSummary(t.description);
  if(key.startsWith('field:') && sharedFields.value.find(f=>f.key===canonical(key))?.entries.find(e=>e.type===t.type_id)?.field.type==='richtext')return richTextSummary(raw(t,key));
  if(key==='line_ids')return (props.project?.lines || state.projects.find(p=>p.id===t.project_id)?.lines || []).filter(line=>t.line_ids?.includes(line.id)).map(line=>line.name).join('、') || unset;
  if (key === "category")
    return state.categories[String(raw(t, key))] || unset;
  if (key === "duration_unit")
    return t.duration_unit === "hours" ? "小时" : "工作日";
  if (key === "access_mode")
    return t.access_mode === "restricted" ? "指定角色及相关人员" : "项目默认";
  if (key === "dependencies")
    return (
      t.dependencies
        .map((id) => props.tasks.find((t) => t.id === id)?.title || "受限任务")
        .join("、") || (blankEmpty ? "" : "无")
    );
  if (key === "allowed_roles")
    return (
      t.allowed_roles
        .map((key) => props.project?.roles[key]?.name || key)
        .join("、") || unset
    );
  if (key === "owner" || key === "created_by")
    return userName(String(raw(t, key)));
  if (key === "participants")
    return t.participants.map(userName).join("、") || unset;
  if (key === "type_id") {
    const type = props.types.find((x) => x.id === t.type_id);
    return blankEmpty && !type ? "" : (type?.icon || "✓") + " " + (type?.name || "");
  }
  if (key === "status")
    return (
      props.types
        .find((x) => x.id === t.type_id)
        ?.states.find((s) => s.id === t.status)?.name || unset
    );
  if (key === "project_id")
    return state.projects.find((p) => p.id === t.project_id)?.name || unset;
  if (key === "priority") return priorityLabels(props.types.find(type=>type.id===t.type_id))[t.priority] || t.priority;
  if (
    ["start", "due", "created_at", "updated_at", "completed_at"].includes(key)
  )
    return formatDate(String(raw(t, key) || ""));
  const v = raw(t, key);
  if(key.startsWith('field:') && sharedFields.value.find(f=>f.key===canonical(key))?.entries.find(e=>e.type===t.type_id)?.field.type==='datetime')return String(v || unset).replace('T',' ');
  return v === null || v === undefined || v === ""
    ? unset
    : Array.isArray(v)
      ? v
          .map((x) => (typeof x === "object" ? JSON.stringify(x) : String(x)))
          .join("、")
      : typeof v === "boolean"
        ? v
          ? "是"
          : "否"
        : String(v);
}
function taskLabels(task:Task){return (props.project || state.projects.find(project=>project.id===task.project_id))?.label_schemes?.[task.type_id]?.labels || [];}
const filterMemberIds = computed(()=>{
 const projects=props.project?[props.project]:state.projects.filter(project=>(config.value.project_ids?.length?config.value.project_ids:props.tasks.map(task=>task.project_id)).includes(project.id));
 return [...new Set(projects.flatMap(project=>[project.owner,...Object.keys(project.members)]))];
});
function filterChoices(key:string){if(key==='status')return [...new Set(props.types.flatMap(type=>type.states.map(state=>state.name)))];const entries=sharedFields.value.find(field=>field.key===canonical(key))?.entries.filter(entry=>entry.field.type==='select');return entries?.length?[...new Set(entries.flatMap(entry=>entry.field.options||[]))]:undefined;}
function filterChoiceValue(condition:{field:string;operator:string;value:string}){if(condition.field==='status')return condition.value;return sharedSourceConditionValue(sharedFields.value.find(field=>field.key===canonical(condition.field))?.entries.map(entry=>entry.field)||[],condition.operator,condition.value);}
function isDateField(key:string,typeId?:string){return ['start','due','created_at','updated_at','completed_at'].includes(key)||['date','datetime'].includes(sharedFields.value.find(f=>f.key===canonical(key))?.entries.find(e=>!typeId||e.type===typeId)?.field.type||'');}
function matchesConditions(task:Task){
 return evaluateConditions(unifiedConditions(config.value),config.value.condition_logic,c=>{
  if(c.field==='archive'){const matches=c.value==='all'||(c.value==='archived'?!!task.archived_at:!task.archived_at);return c.operator==='ne'?!matches:matches;}
  if(c.field==='category' && c.value in state.categories)return matchViewValue(raw(task,'category'),String(raw(task,'category')),c.operator,c.value);
  if(c.field==='relation'){
   const me=state.me?.id;
   const matches=c.value==='owner'?task.owner===me:c.value==='creator'?task.created_by===me:c.value==='participant'?task.participants.includes(me||''):true;
   return c.operator==='ne'?!matches:matches;
  }
  if(c.field==='completion'){
   const matches=c.value==='done'?taskDone(task,props.types):!taskDone(task,props.types);
   return c.operator==='ne'?!matches:matches;
  }
  if(isPersonnelField(c.field))return matchPersonnelFilter(raw(task,c.field),c.operator,c.value,state.me?.id,state.users);
  const field=c.field.startsWith('field:')?sharedFields.value.find(shared=>shared.key===canonical(c.field))?.entries.find(entry=>entry.type===task.type_id)?.field:undefined;
  return matchViewValue(raw(task,c.field),value(task,c.field),c.operator,sourceConditionValue(field,c.operator,c.value),isDateField(c.field,task.type_id));
 });
}
const manualRanks=computed(()=>new Map((config.value.manual_order||[]).map((id,index)=>[id,index])));
const filtered = computed(() =>
  props.tasks
    .filter((t) => {
      return (
        (props.archiveMode==='archived'?!!t.archived_at:!t.archived_at) &&
        (!config.value.project_ids?.length || config.value.project_ids.includes(t.project_id)) &&
        (!quickSearch.value.trim() || `${t.title} #${t.number ?? ''}`.toLocaleLowerCase().includes(quickSearch.value.trim().toLocaleLowerCase())) &&
        matchesConditions(t)
      );
    })
    .sort((a, b) => {
      if(config.value.sort==='manual'){return (manualRanks.value.get(a.id)??Number.MAX_SAFE_INTEGER)-(manualRanks.value.get(b.id)??Number.MAX_SAFE_INTEGER);}
      if(!config.value.sort)return 0;
      if(config.value.sort==='priority'){const rank=(task:Task)=>priorityRank(task.priority,priorityOptions(props.types.find(type=>type.id===task.type_id)));return (rank(a)-rank(b))*(config.value.descending?-1:1)||(manualRanks.value.get(a.id)??Number.MAX_SAFE_INTEGER)-(manualRanks.value.get(b.id)??Number.MAX_SAFE_INTEGER);}
      const av = raw(a, config.value.sort),
        bv = raw(b, config.value.sort);
      const cmp =
        typeof av === "number" && typeof bv === "number"
          ? av - bv
          : value(a, config.value.sort).localeCompare(
              value(b, config.value.sort),
              "zh-CN",
              { numeric: true },
            );
      return cmp * (config.value.descending ? -1 : 1) || (manualRanks.value.get(a.id)??Number.MAX_SAFE_INTEGER)-(manualRanks.value.get(b.id)??Number.MAX_SAFE_INTEGER);
    }),
);
const boardLimits = ref<Record<string, number>>({});
const groupLimits = ref<Record<string, number>>({});
const groupedList = computed(()=>config.value.group!=="none"&&!['board','gantt'].includes(props.presentation||''));
const page = ref(1),pageSize=ref(50);
watch(()=>[state.me?.id,props.project?.id,props.contextKey],()=>{const size=Number(localStorage.getItem('pms-page-size:'+state.me?.id+':'+(props.project?.id||'workspace')+':'+(props.contextKey||'list')));pageSize.value=[20,50,100,200].includes(size)?size:50;},{immediate:true});
watch(pageSize,size=>{page.value=1;localStorage.setItem('pms-page-size:'+state.me?.id+':'+(props.project?.id||'workspace')+':'+(props.contextKey||'list'),String(size));});
watch(filtered, () => {
  page.value = 1;
  boardLimits.value = {};
  groupLimits.value = {};
  selection.value = {};
});
watch(page, () => {
  selection.value = {};
});
watch(
  () => config.value.group,
  () => {
    selection.value = {};
    groupLimits.value = {};
  },
);
interface TaskNode extends Task {children?:TaskNode[];outline?:string;hierarchy_context?:boolean;quick_create?:boolean}
const taskExpansions=ref<Record<string,boolean>>({});
function recordTaskExpansion(row:TaskNode,expanded:unknown){if(!row.quick_create&&typeof expanded==='boolean')taskExpansions.value={...taskExpansions.value,[row.id]:expanded};}
const hierarchyLabels:Record<string,string>={parents:'仅父任务',tree:'层级显示',expanded:'全部展开',flat:'平铺显示',...Object.fromEntries(Array.from({length:6},(_,i)=>['depth:'+(i+1),'展开到 '+(i+1)+' 级任务']))};
const treeMode = computed(() => config.value.hierarchy === 'flat' ? 'flat' : 'tree');
const treeModeLabels = {flat:'平铺',tree:'树状'};
const treeDepthLabels: Record<string,string> = {tree:'默认收起',...Object.fromEntries(Object.entries(hierarchyLabels).filter(([key])=>!['tree','flat'].includes(key)))};
const retainTreePath = computed(() => config.value.include_context !== false);
function changeTreeMode(mode:string){
  const current=config.value.hierarchy;
  if(mode==='flat'&&current!=='flat'){
    config.value={...config.value,hierarchy:'flat',tree_hierarchy:current};
  }else if(mode==='tree'&&current==='flat'){
    config.value={...config.value,hierarchy:config.value.tree_hierarchy||'tree'};
  }
  selection.value={};
}
function changeTreeDepth(depth:string){
  config.value={...config.value,hierarchy:depth,tree_hierarchy:depth};
  selection.value={};
}
const taskTree=computed(()=>{
  if(config.value.hierarchy==='flat')return filtered.value.map((task,index)=>({...task,outline:String(index+1)}));
  const available=new Map((props.contextTasks || props.tasks).filter(t=>props.archiveMode==='archived'?!!t.archived_at:!t.archived_at).map(t=>[t.id,t])),matched=new Set(filtered.value.map(t=>t.id));
  const included=new Set(matched);
  for(const task of config.value.include_context===false?[]:filtered.value){let p=task.parent_id;const seen=new Set<string>([task.id]);while(p && available.has(p) && !seen.has(p)){included.add(p);seen.add(p);p=available.get(p)?.parent_id;}}
  const nodes=new Map<string,TaskNode>();for(const id of included){const task=available.get(id);if(task)nodes.set(id,{...task,children:[],hierarchy_context:!matched.has(id)});}
  const roots:TaskNode[]=[];for(const task of nodes.values()){const parent=task.parent_id?nodes.get(task.parent_id):undefined;if(parent)parent.children!.push(task);else roots.push(task);}
  const rank=config.value.sort==='manual'?manualRanks.value:new Map(filtered.value.map((t,i)=>[t.id,i]));
  function order(list:TaskNode[],prefix=''){list.sort((a,b)=>(rank.get(a.id)??Number.MAX_SAFE_INTEGER)-(rank.get(b.id)??Number.MAX_SAFE_INTEGER));list.forEach((node,i)=>{node.outline=prefix+(i+1);order(node.children!,node.outline+'.');if(!node.children?.length || config.value.hierarchy==='parents')delete node.children;});}
  order(roots);return roots;
});
function expandedToDepth(tasks:TaskNode[]){
 const depthMode=config.value.hierarchy.startsWith('depth:'),ids=new Set<string>();
 if(depthMode){const depth=Number(config.value.hierarchy.split(':')[1]);function collect(rows:TaskNode[],level=1){for(const row of rows){if(row.children?.length&&level<depth){ids.add(row.id);collect(row.children,level+1);}}}collect(tasks);}
 for(const [id,expanded] of Object.entries(taskExpansions.value)){if(expanded)ids.add(id);else ids.delete(id);}
 return depthMode||Object.keys(taskExpansions.value).length?[...ids]:undefined;
}
watch(()=>config.value.hierarchy,()=>{taskExpansions.value={};});
const manualOpen=ref(false),manualText=ref(''),manualDragged=ref('');
function taskToken(task:Task){if(task.number)return '#'+task.number;const type=props.types.find(t=>t.id===task.type_id),field=type?.fields.find(f=>f.name==='编号');return field&&task.fields[field.key]!=null?'#'+String(task.fields[field.key]):task.title;}
function openManualOrder(){const order=new Map((config.value.manual_order||[]).map((id,index)=>[id,index]));manualText.value=[...props.tasks].sort((a,b)=>(order.get(a.id)??Number.MAX_SAFE_INTEGER)-(order.get(b.id)??Number.MAX_SAFE_INTEGER)).map(taskToken).join('\n');manualOpen.value=true;}
function saveManualOrder(){run(async()=>{const tokens=manualText.value.split(/\r?\n/).map(s=>s.trim()).filter(Boolean),ids:string[]=[];for(const token of tokens){const found=props.tasks.filter(t=>token.startsWith('#')?taskToken(t)===token:t.title===token);if(found.length!==1)throw new Error('任务无法唯一对应：'+token);if(ids.includes(found[0].id))throw new Error('任务重复：'+token);ids.push(found[0].id);}config.value={...config.value,sort:'manual',descending:false,manual_order:ids};manualOpen.value=false;},'自定义顺序已保存');}
function manualDrop(target:Task,after=false){const source=manualDragged.value;manualDragged.value='';if(!source||source===target.id)return;const tasks=props.contextTasks||props.tasks,from=tasks.find(t=>t.id===source);if(from?.parent_id!==target.parent_id)return;const ids=moveAtBoundary([...new Set([...(config.value.manual_order||[]),...filtered.value.map(t=>t.id)])],source,target.id,after);config.value={...config.value,sort:'manual',descending:false,manual_order:ids};}
const pageTasks=computed(()=>taskTree.value.slice((page.value-1)*pageSize.value,page.value*pageSize.value));
const boardDragging=ref<Task>(),boardDropTarget=ref(''),boardSaving=ref(false);
const canBoardDrag=computed(()=>['status','category','owner','priority','iteration','line_ids'].includes(config.value.group) || config.value.group.startsWith('field:'));
function collapsed(name:string){return (config.value.collapsed_groups||[]).includes(name)}
function toggleGroup(name:string){const set=new Set(config.value.collapsed_groups||[]);if(set.has(name))set.delete(name);else set.add(name);config.value={...config.value,collapsed_groups:[...set]}}
// 分组视图只在最上面一个可见分组显示列标题，其余分组不再重复表头
const headerGroupName=computed(()=>groups.value.find(g=>!collapsed(g.name))?.name || '');
const groups = computed(() => {
  const map = new Map<string, Task[]>();
  const key=config.value.group;
  let emptyNames:string[]=[];
  if(props.presentation==='board'){
    if(key==='category')emptyNames=Object.values(state.categories);
    else if(key==='status')emptyNames=[...new Set(props.types.flatMap(type=>type.states.map(state=>state.name)))];
    else if(key==='priority')emptyNames=[...props.types.flatMap(type=>Object.values(priorityLabels(type))),'未设置'];
    else if(key==='owner')emptyNames=[...new Set((props.project?state.users.filter(u=>u.active && (u.id===props.project?.owner || u.id in props.project!.members)):state.users.filter(u=>u.active)).map(u=>u.name)),'未设置'];
    else if(key==='iteration')emptyNames=[...(props.project?.iterations || []),'未设置'];
    else if(key==='line_ids')emptyNames=[...(props.project?.lines || []).map(line=>line.name),'未设置'];
    else if(key.startsWith('field:'))emptyNames=[...new Set(props.types.flatMap(type=>type.fields.filter(field=>canonical('field:'+type.id+':'+field.key)===canonical(key)).flatMap(field=>field.options || [])))];
    for(const name of emptyNames)map.set(name,[]);
  }
  for (const task of ['gantt','board'].includes(props.presentation || '')?filtered.value:groupedList.value?taskTree.value:pageTasks.value){
    const name=key==='none'?'全部任务':value(task,key);
    if(!map.has(name))map.set(name,[]);map.get(name)!.push(task);
  }
  if(!map.size&&!['board','gantt'].includes(props.presentation||''))map.set('全部任务',[]);
  let entries=[...map];
  if(config.value.group_direction)entries.sort((a,b)=>a[0].localeCompare(b[0],'zh-CN',{numeric:true})*(config.value.group_direction==='desc'?-1:1));
  function numberRows(rows:TaskNode[],prefix=''):TaskNode[]{return rows.map((task,index)=>{const outline=prefix+(index+1);return {...task,outline,...(task.children?{children:numberRows(task.children,outline+'.')}:{})};});}
  return entries.map(([name,tasks])=>{const rows=key==='none'?tasks:numberRows(tasks);return {name,total:rows.length,allTasks:rows,tasks:groupedList.value?rows.slice(0,groupLimits.value[name]||20):rows};});
});
async function dropBoard(group:{name:string;tasks:Task[]}){
  const task=boardDragging.value;boardDragging.value=undefined;boardDropTarget.value='';
  if(!task || !task.can_edit || boardSaving.value || !canBoardDrag.value || value(task,config.value.group)===group.name)return;
  boardSaving.value=true;
  await run(async()=>{
    const key=config.value.group,patch:Record<string,unknown>={_version:task._version};
    if(key==='status' || key==='category'){
      const type=props.types.find(type=>type.id===task.type_id);
      const candidates=(type?.states || []).filter(status=>key==='status'?status.name===group.name:state.categories[status.category]===group.name);
      if(candidates.length!==1)throw new Error('该列对应多个具体状态，请按任务状态分组后拖动');
      patch.status=candidates[0].id;
    } else if(key==='owner'){
      const people=state.users.filter(user=>user.name===group.name);
      if(group.name==='未设置' || group.name==='未分配')patch.owner=null;
      else if(people.length!==1)throw new Error('该姓名对应多个账号，请在任务中选择具体负责人');
      else patch.owner=people[0].id;
    } else if(key==='priority')patch.priority=Object.entries(priorityLabels(props.types.find(type=>type.id===task.type_id))).find(([,name])=>name===group.name)?.[0] || null;
    else if(key==='iteration')patch.iteration=group.name==='未设置'?'':group.name;
    else if(key==='line_ids'){
      const lines=props.project?.lines || state.projects.find(project=>project.id===task.project_id)?.lines || [];
      const line=lines.find(line=>line.name===group.name);
      if(group.name!=='未设置' && !line)throw new Error('目标计划线不属于当前任务项目');
      patch.line_ids=line?[line.id]:[];
    } else {
      const field=sharedFields.value.find(field=>field.key===canonical(key))?.entries.find(entry=>entry.type===task.type_id)?.field;
      if(!field || field.type==='table')throw new Error('当前属性不支持通过看板拖动修改');
      const original=group.tasks[0]?raw(group.tasks[0],key):group.name==='未设置'?null:group.name;
      patch.fields={...task.fields,[field.key]:original};
    }
    await api('/tasks/'+task.id,'PATCH',patch);emit('changed');
  },'任务已更新');boardSaving.value=false;
}
const TaskEditor=defineAsyncComponent(()=>import('./TaskEditor.vue'));
const creationComponentKey=computed(()=>props.viewContextKey??props.contextKey??props.presentation??'list');
function scopedCreationProject(project:Project){
  const scoped=taskCreationProject(project,props.project?creationComponentKey.value:'');
  const types=quickCreationTypes(scoped,props.types);
  return {...scoped,types,creatable_type_ids:types.map(type=>type.id)};
}
const localCreationProject=computed(()=>props.project?scopedCreationProject(props.project):undefined);
const quickProjectChoices=computed(()=>props.projectOptions||state.projects);
const quickEnabled=computed(()=>!['board','gantt'].includes(props.presentation||'')&&props.archiveMode!=='archived');
const canQuickCreate=computed(()=>quickEnabled.value&&(props.project?!!localCreationProject.value?.types.length:!!quickProjectChoices.value.length));
function canQuickChild(task:TaskNode){return !task.quick_create&&!task.hierarchy_context&&!!task.can_edit&&!task.archived_at&&canQuickCreate.value;}
const quickOpen=ref(false),quickBusy=ref(false),quickLoading=ref(false),quickTitle=ref(''),quickTypeId=ref(''),quickError=ref(''),quickUncertain=ref(false),quickParent=ref<Task>(),quickGroup=ref(''),quickProject=ref<Project>(),quickDetailsOpen=ref(false);
const quickProjectOpen=ref(false),quickProjectId=ref('');
const quickCreationGroup=ref<CreationGroup>();
const quickGroupDefaults=computed(()=>{try{const type=quickType.value,project=quickProject.value;if(!type||!project)return {values:{} as Partial<Task>,error:''};const group=quickCreationGroup.value,field=group?.key.startsWith('field:')?sharedFields.value.find(shared=>shared.key===canonical(group.key))?.entries.find(entry=>entry.type===type.id)?.field:undefined;return {values:quickGroupPatch(group,type,project,field,priorityOptions(type)),error:''};}catch(error){return {values:{} as Partial<Task>,error:error instanceof Error?error.message:'无法带入当前分组属性'};}});
let quickReveal:{taskId:string;parentId?:string}|undefined;
let quickGeneration=0;
const quickTables=new Map<string,{toggleRowExpansion:(row:Task,expanded:boolean)=>void}>();
const quickTypes=computed(()=>quickProject.value?.types||[]);
const quickType=computed(()=>quickTypes.value.find(type=>type.id===quickTypeId.value));
const quickDefaultPriority=computed(()=>state.priorityModes.find(mode=>mode.id===(quickType.value?.priority_mode_id||'default'))?.default_option||null);
const quickMissing=computed(()=>{try{return quickProject.value&&quickType.value?quickTaskMissingFields(quickType.value,quickTaskBody(quickProject.value,{title:quickTitle.value||'新任务',typeId:quickTypeId.value,parent:quickParent.value,defaults:quickGroupDefaults.value.values},quickDefaultPriority.value)):[];}catch{return [];}});
const quickInitial=computed(()=>({line_ids:[...(quickParent.value?.line_ids||[])],iteration:quickParent.value?.iteration||'',...quickGroupDefaults.value.values,title:quickTitle.value,type_id:quickTypeId.value,parent_id:quickParent.value?.id||null}));
const quickRow=computed(()=>({id:'__quick_create_'+quickGeneration,quick_create:true,outline:''} as TaskNode));
function quickTableRows(group:{name:string;tasks:Task[]}){
  if(!quickOpen.value||quickGroup.value!==group.name)return group.tasks;
  return quickTaskRows(group.tasks as TaskNode[],quickRow.value,quickParent.value?.id,config.value.hierarchy==='flat');
}
function taskTableClick(task:TaskNode,column:{type?:string;property?:string}|null,event:MouseEvent){
  if(task.quick_create||column?.type==='selection'||['outline','actions'].includes(column?.property||''))return;
  // The table's padding lies outside the editor's popover reference.
  const dateTrigger=(event.target as Element).closest('td')?.querySelector<HTMLElement>('.task-cell-date-trigger');
  if(dateTrigger){
    dateTrigger.click();
    return;
  }
  emit('select',task);
}
async function expandQuickParent(){
  const parent=quickParent.value;if(!parent)return;
  const ids=taskAncestorIds(props.contextTasks||props.tasks,parent.id);
  taskExpansions.value={...taskExpansions.value,...Object.fromEntries(ids.map(id=>[id,true]))};
  await nextTick();
  for(const group of groups.value){const rows=quickTableRows(group) as TaskNode[],table=quickTables.get(group.name);for(const id of ids){const row=renderedTaskNode(rows,id);if(row)table?.toggleRowExpansion(row,true);}}
}
async function beginQuick(group:string,parent?:Task,selectedProjectId?:string){
  if(quickBusy.value||quickLoading.value||!canQuickCreate.value||parent&&!canQuickChild(parent))return;
  const sameDraft=quickGroup.value===group&&quickParent.value?.id===parent?.id;
  if(quickTitle.value.trim()&&!sameDraft){quickOpen.value=true;ElMessage.info('请先保存或取消当前正在输入的任务');return;}
  if(quickOpen.value&&quickTitle.value.trim()&&sameDraft)return;
  const preserveDraft=sameDraft&&!!quickTitle.value.trim();

  const sample=groups.value.find(item=>item.name===group)?.tasks[0];
  const creationGroup=sample&&config.value.group!=='none'?{key:config.value.group,label:group,value:JSON.parse(JSON.stringify(raw(sample,config.value.group)??null)),typeId:sample.type_id}:undefined;
  const projectId=selectedProjectId||props.project?.id||parent?.project_id||(config.value.group==='project_id'?sample?.project_id:undefined);
  if(!projectId){quickGroup.value=group;quickProjectId.value='';quickProjectOpen.value=true;return;}
  quickLoading.value=true;const generation=++quickGeneration;
  try{
    const fresh=await api<Project>('/projects/'+projectId+'?task_limit=1');
    if(generation!==quickGeneration)return;
    const scoped=scopedCreationProject({...fresh,tasks:props.project?.tasks||[...(parent?[parent]:[])]});
    if(!scoped.types.length){ElMessage.info('当前组件没有可创建的任务类型');return;}
    quickProject.value=scoped;quickParent.value=parent;quickCreationGroup.value=creationGroup;quickTypeId.value=preserveDraft&&scoped.types.some(type=>type.id===quickTypeId.value)?quickTypeId.value:initialQuickType(scoped.types,parent||(creationGroup?.key==='type_id'?{type_id:String(creationGroup.value)}:undefined));
    quickGroup.value=group;if(!preserveDraft){quickTitle.value='';quickError.value='';quickUncertain.value=false;}quickOpen.value=true;quickProjectOpen.value=false;
    if(collapsed(group))toggleGroup(group);
    await expandQuickParent();
  }catch(error){ElMessage.error(error instanceof Error?error.message:'无法加载任务创建设置');}
  finally{if(generation===quickGeneration)quickLoading.value=false;}
}
function dismissQuick(event:PointerEvent){
 if(!quickOpen.value||quickBusy.value||quickDetailsOpen.value||quickProjectOpen.value)return;
 const target=event.target as HTMLElement;
 if(target.closest('.quick-task-create,.el-popper,.el-message-box'))return;
 quickOpen.value=false;
}
onMounted(()=>document.addEventListener('pointerdown',dismissQuick,true));
onUnmounted(()=>document.removeEventListener('pointerdown',dismissQuick,true));
function cancelQuick(){if(quickBusy.value)return;quickOpen.value=false;quickDetailsOpen.value=false;quickTitle.value='';quickError.value='';quickUncertain.value=false;quickParent.value=undefined;}
function openQuickDetails(){if(quickBusy.value||quickUncertain.value||!quickProject.value)return;quickDetailsOpen.value=true;}
async function saveQuick(){
  if(quickBusy.value||quickLoading.value||quickUncertain.value||!quickOpen.value||!quickProject.value)return;
  if(quickGroupDefaults.value.error){quickError.value=quickGroupDefaults.value.error;return;}
  let body:ReturnType<typeof quickTaskBody>;
  try{body=quickTaskBody(quickProject.value,{title:quickTitle.value,typeId:quickTypeId.value,parent:quickParent.value,defaults:quickGroupDefaults.value.values},quickDefaultPriority.value);}
  catch(error){quickError.value=error instanceof Error?error.message:'请检查任务标题和类型';return;}
  if(quickMissing.value.length){quickDetailsOpen.value=true;return;}
  quickBusy.value=true;quickError.value='';const generation=quickGeneration,project=quickProject.value,parent=quickParent.value;
  try{
    const created=await api<Task>('/projects/'+project.id+'/tasks','POST',body);
    if(generation!==quickGeneration)return;
    quickReveal={taskId:created.id,parentId:parent?.id};
    cancelQuickAfterSave();emit('changed');ElMessage.success(matchesConditions(created)?(parent?'子任务已创建':'任务已创建'):'任务已创建，当前筛选条件可能将其隐藏');
  }catch(error){
    if(generation!==quickGeneration)return;
    quickUncertain.value=!(error instanceof ApiError);
    quickError.value=error instanceof ApiError?error.message:'提交结果未确认，请先刷新核对是否已创建，避免重复提交。';
  }finally{if(generation===quickGeneration)quickBusy.value=false;}
}
function cancelQuickAfterSave(){quickOpen.value=false;quickDetailsOpen.value=false;quickTitle.value='';quickError.value='';quickUncertain.value=false;}
async function quickDetailsSaved(){cancelQuickAfterSave();emit('changed');await expandQuickParent();}
watch(()=>props.tasks,async tasks=>{
  if(!quickReveal||!tasks.some(task=>task.id===quickReveal!.taskId))return;
  let rootId=quickReveal.parentId||quickReveal.taskId;const seen=new Set<string>();
  if(config.value.hierarchy!=='flat'){let current=tasks.find(task=>task.id===rootId);while(current?.parent_id&&!seen.has(current.id)){seen.add(current.id);rootId=current.parent_id;current=tasks.find(task=>task.id===rootId);}}
  const index=taskTree.value.findIndex(task=>task.id===rootId);if(groupedList.value){const root=taskTree.value.find(task=>task.id===rootId);if(root){const name=value(root,config.value.group),rows=taskTree.value.filter(task=>value(task,config.value.group)===name),at=rows.findIndex(task=>task.id===rootId);groupLimits.value[name]=Math.max(groupLimits.value[name]||20,Math.ceil((at+1)/20)*20);}}else if(index>=0)page.value=Math.floor(index/pageSize.value)+1;
  quickReveal=undefined;await nextTick();await expandQuickParent();
},{flush:'post'});
// 切换项目/迭代/组件上下文后，旧搜索词会把新上下文过滤成空列表：
// 连同已生效的搜索条件一起清空，只保留新上下文自己的筛选偏好。
watch([()=>props.project?.id,()=>props.contextKey,()=>props.viewContextKey],()=>{taskExpansions.value={};quickReveal=undefined;++quickGeneration;quickLoading.value=false;quickBusy.value=false;cancelQuick();quickSearch.value='';quickSearchDraft.value='';page.value=1;});
onUnmounted(()=>{++quickGeneration;});
const preferenceKey = () =>
  "pms-preference:" +
  state.me?.id +
  ":" +
  (props.project?.id || "mytasks") +
  ":" +
  (props.presentation || "list") +
  ":" +
  (props.contextKey || "");
const loaded = ref(false),
  preferenceStatus = ref("");
let selecting = false;
let loadSequence = 0,
  saveQueue: Promise<unknown> = Promise.resolve();
// 偏好同步（load）是异步的：用户可能在等待远端返回时已经切换视图或调整导航。
// 用版本号记录这些主动操作，同步返回后不再用旧偏好覆盖较新的选择。
let viewSelectionRevision = 0,
  viewLayoutRevision = 0;
function preference() {
  return {
    selected: selected.value,
    config: config.value,
    hidden_views: hiddenViews.value,
    view_order:viewOrder.value,
    view_configs:viewConfigs.value,
    view_config_versions:viewConfigVersions.value,
  };
}
function rememberCurrentView(){
  viewConfigs.value=rememberViewConfig(viewConfigs.value,selected.value,config.value,current.value?.scope==='project');
  if(current.value?.scope==='personal')viewConfigVersions.value={...viewConfigVersions.value,[selected.value]:current.value._version};
}
function persist() {
  if (!loaded.value || selecting) return;
  rememberCurrentView();
  const saved = JSON.parse(JSON.stringify(preference()));
  localStorage.setItem(preferenceKey(), JSON.stringify(saved));
  const body = {
    project_id: props.project?.id || null,
    component: props.presentation || "list",
    context: props.contextKey || "",
    preference: saved,
  };
  preferenceStatus.value = "正在保存…";
  saveQueue = saveQueue
    .catch(() => {})
    .then(() => api("/view-preferences", "PUT", body))
    .then(() => {
      preferenceStatus.value = "偏好已保存";
    })
    .catch(() => {
      preferenceStatus.value = "同步失败，已保留本机偏好";
    });
}
let definitionQueue: Promise<unknown> = Promise.resolve();
const pendingViewSaves=new Map<string,Promise<void>>();
watch(
  config,
  () => {
    if(!loaded.value||selecting)return;
    persist();
    if (!current.value || !canChange.value)
      return;
    const view = current.value,
      snapshot = JSON.parse(JSON.stringify(config.value)),
      context = preferenceKey(), sequence = loadSequence;
    const pending = definitionQueue
      .catch(() => {})
      .then(async () => {
        const updated = await api<View>("/task-views/" + view.id, "PATCH", {
          name: view.name,
          config: snapshot,
          _version: view._version,
        });
        Object.assign(view, updated);
        // Another tab may still hold the old revision. Never label its snapshot
        // as the newly saved definition, and never write into a different context.
        if(context===preferenceKey()&&sequence===loadSequence&&JSON.stringify(viewConfigs.value[view.id])===JSON.stringify(snapshot)){
          viewConfigVersions.value={...viewConfigVersions.value,[view.id]:updated._version};
          persist();
        }
      });
    definitionQueue=pending;
    pendingViewSaves.set(view.id,pending);
    void pending.catch(() => {
      preferenceStatus.value = "视图同步失败，请刷新后重试";
    });
  },
  { deep: true, flush: "sync" },
);
async function load() {
  const sequence = ++loadSequence;
  // 记录本次同步开始时的用户操作版本，返回后据此判断是否已被用户更新的选择超越。
  const selectionMark = viewSelectionRevision, layoutMark = viewLayoutRevision;
  const key = preferenceKey(),
    cached = localStorage.getItem(key);
  let local: StoredViewPreference<Config> | null = null;
  try {
    local = cached ? JSON.parse(cached) : null;
  } catch {
    localStorage.removeItem(key);
  }
  viewConfigs.value = storedViewConfigs(local, validSavedConfig);
  viewConfigVersions.value = mergeStoredViewVersions(local, null, validSavedConfig);
  // 已有本地偏好（切视图/切迭代/切组件）时保持列表可见，仅静默同步远端，
  // 避免骨架屏闪现造成卡顿感；只有首次加载（无本地缓存）才显示骨架屏。
  if (!local) loaded.value = false;
  if (local) {
    // 本地偏好在远端返回前先回显导航隐藏/排序，避免按上一个上下文的偏好渲染。
    hiddenViews.value = (local.hidden_views || []).map(migrateBuiltinViewId);
    viewOrder.value=(local.view_order||[]).map(migrateBuiltinViewId);
    // 偏好指向的视图可能已在别端删除，先按本地快照判定可解析（远端列表未返回，
    // 与后半段按 views.value 的判定构成两阶段纠正），否则回退默认视图。
    const resolvable = isResolvableViewId(local.selected, builtinViewIds, Object.keys(viewConfigs.value));
    selecting=true;
    selected.value = resolvable ? local.selected : "builtin:all";
    if(resolvable && validSavedConfig(local.config))config.value = normalizeConfig({ ...defaults(), ...local.config });
    selecting=false;
  }
  await run(async () => {
    const query = new URLSearchParams({
      component: props.presentation || "list",
      context: props.contextKey || "",
    });
    if (props.project) query.set("project_id", props.project.id);
    const [available, remote] = await Promise.all([
      api<View[]>(
        "/task-views" +
          (props.project ? "?project_id=" + props.project.id : ""),
      ),
      api<StoredViewPreference<Config> | null>(
        "/view-preferences?" + query,
      ),
    ]);
    if (sequence !== loadSequence) return;
    views.value = available.filter(
      (v) =>
        (v.config.presentation || "list") === (props.presentation || "list") && (v.config.context_key||'')===(props.viewContextKey??props.contextKey??''),
    );
    // 列表在后台同步期间仍可操作，合并当前上下文里最新的配置和对应版本。
    // selected 留空串以跳过旧版单配置升级分支，只合并 configs/versions。
    const currentSnapshots = {
      selected: "",
      view_configs: viewConfigs.value,
      view_config_versions: viewConfigVersions.value,
    };
    viewConfigs.value = mergeStoredViewConfigs(currentSnapshots, remote, validSavedConfig);
    viewConfigVersions.value = mergeStoredViewVersions(currentSnapshots, remote, validSavedConfig);
    const allowed=new Set([...builtinViewIds,...views.value.filter(view=>view.scope==='personal').map(view=>view.id)]);
    viewConfigs.value=Object.fromEntries(Object.entries(viewConfigs.value).filter(([id])=>allowed.has(id)));
    const saved = local || remote;
    const userSelected = viewSelectionRevision !== selectionMark;
    if (saved) {
      // 导航顺序/隐藏项只在用户没有同时改动时套用远端偏好。
      if (viewLayoutRevision === layoutMark) {
        hiddenViews.value = (saved.hidden_views || []).map(migrateBuiltinViewId);
        viewOrder.value=(saved.view_order||[]).map(migrateBuiltinViewId);
      }
      // 用户在同步期间已经主动切过视图，保留较新的选择，不回退到旧偏好。
      if (!userSelected) {
        const resolvable=isResolvableViewId(saved.selected, builtinViewIds, views.value.map((v) => v.id));
        choose(resolvable?saved.selected:selected.value);
      }
    } else if (!userSelected)
      choose(
        localStorage.getItem(
          "pms-view:" +
            state.me?.id +
            ":" +
            (props.project?.id || "mytasks") +
            ":" +
            (props.presentation || "list"),
        ) || "",
      );
    loaded.value = true;
    // 同步期间若有主动选择，这里写下的是用户最新的偏好，而不是刚读到的旧值。
    if (local || (viewSelectionRevision !== selectionMark)) persist();
  });
  if (sequence === loadSequence) loaded.value = true;
}
watch([()=>props.project?.id,()=>props.contextKey,()=>props.viewContextKey,()=>props.presentation,()=>state.me?.id],()=>{void load();},{immediate:true});
function validSavedConfig(value:unknown):value is Config {return !!value&&typeof value==='object'&&Array.isArray((value as Config).columns)&&Array.isArray((value as Config).conditions);}
function choose(id: string, userInitiated = false) {
  if(userInitiated)viewSelectionRevision+=1;
  id=migrateBuiltinViewId(id);
  if(loaded.value){if(selected.value===id)return;rememberCurrentView();}
  editor.value='';editorView='';
  selecting = true;
  selected.value =
    isResolvableViewId(id, builtinViewIds, views.value.map((v) => v.id))
      ? id
      : "builtin:all";
  const view = views.value.find((v) => v.id === selected.value);
  const fallback={
    ...defaults(),
    ...(view
      ? JSON.parse(JSON.stringify(view.config))
      : selected.value === "builtin:owner"
        ? { relation: "owner" }
        : selected.value === "builtin:open"
          ? { completion: "open" }
          : selected.value==='builtin:done'?{conditions:[{field:'category',operator:'eq',value:'done',required:true}]}:{}),
  };
  config.value=normalizeConfig(restoreViewConfig(viewConfigs.value,selected.value,fallback,view?.scope==='project',view?._version,viewConfigVersions.value));
  selecting = false;
  // 视图切换是纯前端筛选，不再触发父组件整页重新加载（13662）：
  // 大项目 load() 会先取 200 条再后台补全量，两次替换数据集导致列表闪现错误行数。
  persist();
}
async function save(overwrite = false) {
  await run(async () => {
    const result = await api<View>(
      overwrite ? "/task-views/" + current.value!.id : "/task-views",
      overwrite ? "PATCH" : "POST",
      {
        name: overwrite ? current.value!.name : viewName.value,
        config: config.value,
        scope: scope.value,
        project_id: props.project?.id || null,
        _version: current.value?._version,
      },
    );
    await load();
    choose(result.id, true);
    open.value = false;
  }, "视图已保存");
}
async function remove() {
  await run(async () => {
    await api("/task-views/" + current.value!.id, "DELETE", {
      _version: current.value!._version,
    });
    await load();
  }, "视图已删除");
}
</script>
<template>
  <el-dialog v-model="quickProjectOpen" title="选择新任务所属项目" width="440"><el-select v-model="quickProjectId" aria-label="快捷创建所属项目" filterable placeholder="选择项目"><el-option v-for="project in quickProjectChoices" :key="project.id" :label="project.name" :value="project.id"/></el-select><template #footer><el-button @click="quickProjectOpen=false">取消</el-button><el-button type="primary" :disabled="!quickProjectId" :loading="quickLoading" @click="beginQuick(quickGroup,undefined,quickProjectId)">继续</el-button></template></el-dialog>
  <TaskEditor v-if="quickProject" v-model="quickDetailsOpen" :project="quickProject" :initial="quickInitial" @saved="quickDetailsSaved"/>
  <el-dialog v-model="manualOpen" title="排列任务顺序" width="720"><p class="hint">一行一个任务编号（如 #12911）或完整标题；未列出的任务保持原顺序排在后面。树状列表只调整同级顺序。</p><el-input v-model="manualText" type="textarea" :rows="16" aria-label="任务自定义顺序"/><template #footer><el-button @click="manualOpen=false">取消</el-button><el-button type="primary" @click="saveManualOrder">保存顺序</el-button></template></el-dialog>
  <el-skeleton v-if="!loaded" :rows="5" animated />
  <div ref="listRoot" v-show="loaded" :class="['task-density-' + config.density, {'task-list-viewport':!['board','gantt'].includes(presentation || ''),'task-board-layout':presentation==='board'}]" :style="!['board','gantt'].includes(presentation || '') ? {height:listHeight} : undefined">
    <div class="view-bar">
      <TaskViewNav
        :items="navItems"
        :model-value="selected"
        @select="(id: string) => choose(id, true)"
        @create="createView"
        @manage="manageOpen = true"
        @copy="copyView()"
      />
      <el-select v-if="!project" v-model="config.project_ids" multiple collapse-tags clearable filterable placeholder="全部项目" aria-label="项目筛选" class="workspace-project-filter"><el-option v-for="p in projectOptions||state.projects" :key="p.id" :label="p.name" :value="p.id" /></el-select>
      <small v-if="preferenceStatus.includes('失败')" class="muted" aria-live="polite">{{ preferenceStatus }}</small>
      <el-input v-model="quickSearchDraft" @keyup.enter="quickSearch=quickSearchDraft;page=1" @clear="quickSearch='';page=1" class="task-quick-search" :prefix-icon="Search" placeholder="标题/编号（回车）" aria-label="搜索任务标题或编号" clearable />
      <el-button
        :disabled="locked"
        :icon="Filter"
        @click="configure('filter', $event)"
        >筛选<span v-if="config.conditions.length">
          · {{ config.conditions.length }}</span
        ></el-button
      >
      <el-button
        :disabled="locked"
        :icon="Setting"
        v-if="presentation === 'board'"
        @click="configure('columns', $event)"
        >显示字段</el-button
      >
      <el-button
        :disabled="locked"
        :icon="Sort"
        @click="configure('sort', $event)"
        >排序</el-button
      ><el-button
        :disabled="locked"
        :icon="Operation"
        @click="configure('group', $event)"
        >分组</el-button
      ><el-button
        v-if="config.group !== 'none'"
        :disabled="locked"
        :icon="CaretBottom"
        title="展开全部分组"
        aria-label="展开全部分组"
        @click="config.collapsed_groups = []"
      /><el-button
        v-if="config.group !== 'none'"
        :disabled="locked"
        :icon="CaretTop"
        title="收起全部分组"
        aria-label="收起全部分组"
        @click="config.collapsed_groups = groups.map(g => g.name)"
      />

      <template v-if="presentation!=='board'">
        <el-dropdown trigger="click" :disabled="locked" @command="changeTreeMode">
          <el-button :disabled="locked" :icon="Operation" aria-label="任务排列方式">{{ treeModeLabels[treeMode] }}</el-button>
          <template #dropdown><el-dropdown-menu>
            <el-dropdown-item v-for="(label,key) in treeModeLabels" :key="key" :command="key"
              :aria-current="treeMode === key" :class="{'hierarchy-selected':treeMode === key}">
              {{ label }}
              <el-icon v-if="treeMode === key" class="hierarchy-check" aria-hidden="true"><Check /></el-icon>
            </el-dropdown-item>
            <el-dropdown-item divided :disabled="treeMode === 'flat'">
              <el-checkbox :model-value="retainTreePath" :disabled="treeMode === 'flat'"
                @click.stop @update:model-value="value=>config.include_context=!!value">筛选结果保留层级路径</el-checkbox>
            </el-dropdown-item>
          </el-dropdown-menu></template>
        </el-dropdown>
        <el-dropdown v-if="treeMode !== 'flat'" trigger="click" :disabled="locked" @command="changeTreeDepth">
          <el-button :disabled="locked" :icon="Rank" aria-label="层级展开范围">{{ treeDepthLabels[config.hierarchy] || '层级' }}</el-button>
          <template #dropdown><el-dropdown-menu>
            <el-dropdown-item v-for="(label,key) in treeDepthLabels" :key="key" :command="key"
              :aria-current="config.hierarchy === key" :class="{'hierarchy-selected':config.hierarchy === key}">
              {{ label }}
              <el-icon v-if="config.hierarchy === key" class="hierarchy-check" aria-hidden="true"><Check /></el-icon>
            </el-dropdown-item>
          </el-dropdown-menu></template>
        </el-dropdown>
      </template>
      <el-dropdown
        v-if="!presentation || presentation === 'list'"
        trigger="click"
        :disabled="locked"
        @command="(value: string) => (config.density = value)"
        ><el-button :disabled="locked" :icon="Rank"
          >行高 · {{ densityLabels[config.density] }}</el-button
        ><template #dropdown
          ><el-dropdown-menu
            ><el-dropdown-item
              v-for="(name, key) in densityLabels"
              :key="key"
              :command="key"
              >{{ name }}<span v-if="config.density===key" aria-label="已选中" style="margin-left:auto;padding-left:16px">✓</span></el-dropdown-item
            ></el-dropdown-menu
          ></template
        ></el-dropdown
      >
    </div>
    <el-dialog v-model="manageOpen" title="视图管理" width="720"
      ><el-table :data="managedViews" v-sort-drop="{active:!!draggedView,table:true,drop:(index,after)=>{const target=managedViews[index];if(target)dropView(target.id,after)}}"
        ><el-table-column prop="name" label="视图名称"><template #default="{row}"><span class="view-sort-target"><span class="view-sort-handle" draggable="true" :aria-label="'拖动排序视图：'+row.name" @dragstart.stop="draggedView=row.id" @dragend="draggedView=undefined">⠿</span>{{row.name}}</span></template></el-table-column><el-table-column
          label="范围"
          width="90"
          ><template #default="{ row }">{{
            row.scope==='builtin'?'内置':row.scope === "project" ? "项目" : "个人"
          }}</template></el-table-column
        ><el-table-column label="显示" width="80"
          ><template #default="{ row }"
            ><el-switch
              :model-value="!hiddenViews.includes(row.id)"
              @update:model-value="
                (value) => setShown(row.id, !!value)
              " /></template></el-table-column
        ><el-table-column label="操作" width="300" class-name="task-view-operation"
          ><template #default="{ row }"
            ><el-button link :aria-label="'上移视图：'+row.name" @click="moveView(row.id,-1)">上移</el-button><el-button link :aria-label="'下移视图：'+row.name" @click="moveView(row.id,1)">下移</el-button><el-button v-if="canManageView(row as View)" link :icon="EditPen" :aria-label="'重命名视图：'+row.name" :loading="renamingViewId===row.id" :disabled="!!renamingViewId||copyingView" @click="renameView(row as View)">重命名</el-button><el-button v-if="row.scope!=='builtin'" link :icon="DocumentCopy" :disabled="!!renamingViewId||copyingView" @click="copyView(row as View)"
              >复制</el-button
            ><el-button
              v-if="canManageView(row as View)"
              link
              type="danger"
              :disabled="!!renamingViewId"
              @click="deleteView(row as View)"
              >删除</el-button
            ></template
          ></el-table-column
        ></el-table
      ></el-dialog
    >
    <component
      :is="editor === 'columns' ? ElDialog : ElPopover"
      v-bind="
        editor === 'columns'
          ? {
              modelValue: !!editor,
              title: '字段设置',
              width: '760',
              top: '32px',
              class: 'task-columns-dialog',
              onClose: () => (editor = ''),
            }
          : {
              visible: !!editor,
              virtualRef: editorAnchor,
              virtualTriggering: true,
              trigger: [],
              placement: 'bottom-start',
              popperClass: 'task-config-popover task-config-'+editor,
              width: editor === 'filter' ? 660 : 360,
            }
      "
    >
      <div v-if="!['columns','group'].includes(editor)" class="section-head">
        <b>{{ editorTitles[editor] }}</b
        ><el-button text aria-label="关闭设置" @click="editor = ''"
          >×</el-button
        >
      </div>
      <el-form label-position="top"
        ><div class="form-grid">
          <el-form-item v-if="editor === 'sort'" label="排序字段"
            ><el-select :teleported="true" v-model="draft.sort" aria-label="视图排序字段"
              ><el-option label="默认顺序（不排序）" value=""/><el-option label="自定义顺序" value="manual"/><el-option
                v-for="c in columns"
                :key="c.key"
                :label="c.name"
                :value="c.key" /></el-select></el-form-item
          ><el-form-item v-if="editor === 'sort'" label="排序方向"
            ><el-radio-group v-model="draft.descending" aria-label="排序方向" :disabled="!draft.sort || draft.sort==='manual'"><el-radio-button :value="false">升序</el-radio-button><el-radio-button :value="true">降序</el-radio-button></el-radio-group></el-form-item>
          <div v-if="editor==='group'" class="group-field-menu"><span class="hint">分组字段</span><button v-for="c in [{key:'none',name:'不分组'},...columns]" :key="c.key" type="button" :class="{active:config.group===c.key}" @click="config.group=c.key;config.collapsed_groups=[];editor=''">{{c.name}}<span v-if="config.group===c.key">✓</span></button><div class="group-order-menu"><span class="hint">分组顺序</span><el-radio-group v-model="config.group_direction" size="small" aria-label="分组排序方向"><el-radio-button value="">默认</el-radio-button><el-radio-button value="asc">升序</el-radio-button><el-radio-button value="desc">降序</el-radio-button></el-radio-group></div></div>
          <el-form-item
            v-if="editor === 'columns'"
            label="显示字段"
            class="full"
            ><el-select :teleported="true"
              v-model="draft.columns"
              multiple
              filterable
              :reserve-keyword="false"
              aria-label="视图显示字段"
              @keydown.capture="selectSearchedField"
              ><el-option
                v-for="c in columns"
                :key="c.key"
                :label="c.name"
                :value="c.key"
                :disabled="draft.columns.length===1 && draft.columns.includes(c.key)" /></el-select
          ></el-form-item>
        </div>
        <template v-if="editor === 'filter'"
          ><div class="filter-logic-row"><el-radio-group v-model="draft.condition_logic" aria-label="筛选条件逻辑"><el-radio-button value="and">同时满足（且）</el-radio-button><el-radio-button value="or">满足任一（或）</el-radio-button></el-radio-group></div><p v-if="!draft.conditions.length" class="filter-empty-hint">尚未添加筛选条件。</p>
          <div
            v-for="(condition, i) in draft.conditions"
            :key="i"
            class="row view-condition"
          >
            <el-select :teleported="true" v-model="condition.field" aria-label="筛选属性" @change="condition.value='';condition.operator=condition.field==='participants'?'contains':['relation','category','archive'].includes(condition.field)||isPersonnelField(condition.field)||filterChoices(condition.field)?'eq':'contains'"
              ><el-option label="人员关系" value="relation"/><el-option
                v-for="c in columns"
                :key="c.key"
                :label="c.name"
                :value="c.key" /></el-select
            ><el-select :teleported="true" v-model="condition.operator" aria-label="筛选比较方式"
              ><el-option
                v-for="(name, key) in (['relation','category','archive'].includes(condition.field)?{eq:'等于',ne:'不等于'}:isPersonnelField(condition.field)?{...(condition.field==='participants'?{contains:'包含',notcontains:'不包含'}:{}),eq:'等于',ne:'不等于',in:'属于任一',notin:'不属于任一',empty:'为空',filled:'非空'}:{
                  contains: '包含',
                  in:'属于任一',
                  notin:'不属于任一',
                  eq: '等于',
                  ne: '不等于',
                  gte: '大于或等于',
                  lte: '小于或等于',
                  empty: '为空',
                  filled: '非空',
                })"
                :key="key"
                :label="name"
                :value="key" /></el-select
            ><UserSelect v-if="isPersonnelField(condition.field)" :model-value="personnelFilterValue(condition.value,['in','notin'].includes(condition.operator),state.users)" :multiple="['in','notin'].includes(condition.operator)" :project-member-ids="filterMemberIds" include-current-viewer clearable :disabled="['empty','filled'].includes(condition.operator)" aria-label="人员比较值" @update:model-value="value=>condition.value=Array.isArray(value)?value.join('、'):String(value||'')" /><el-select v-else-if="condition.field==='category'" v-model="condition.value" aria-label="状态类型比较值"><el-option v-for="(name,key) in state.categories" :key="key" :label="name" :value="key"/></el-select><el-select v-else-if="condition.field==='relation'" v-model="condition.value" :teleported="true" aria-label="人员关系比较值"><el-option label="我负责的" value="owner"/><el-option label="我创建的" value="creator"/><el-option label="我参与的" value="participant"/></el-select><el-select v-else-if="condition.field==='completion'" v-model="condition.value" :teleported="true" aria-label="完成状态比较值"><el-option label="未完成" value="open"/><el-option label="已完成" value="done"/></el-select><div v-else-if="isDateField(condition.field)" class="date-filter-value"><el-select :teleported="true" :model-value="String(condition.value||'').startsWith('@')?condition.value:''" @update:model-value="value=>{condition.value=String(value||'')}" :disabled="['empty','filled'].includes(condition.operator)" clearable aria-label="动态日期选择" placeholder="动态日期"><el-option v-for="(label,token) in {'@today':'今天','@tomorrow':'明天','@yesterday':'昨日','@this_week':'本周','@last_week':'上周','@next_week':'下周','@this_month':'本月','@last_month':'上月','@next_month':'下月'}" :key="token" :label="label" :value="token"/></el-select><el-date-picker :teleported="true" :model-value="!String(condition.value||'').startsWith('@')&&!['empty','filled'].includes(condition.operator)&&condition.value?condition.value:''" @update:model-value="value=>{condition.value=value?String(value):''}" type="date" value-format="YYYY-MM-DD" :disabled="['empty','filled'].includes(condition.operator)" clearable aria-label="选择具体日期" placeholder="选择具体日期"/></div><el-select v-else-if="filterChoices(condition.field)" :model-value="['in','notin'].includes(condition.operator)?filterChoiceValue(condition).split(/[、,，;\n]/).filter(Boolean):filterChoiceValue(condition)" @update:model-value="value=>condition.value=Array.isArray(value)?value.join('、'):String(value||'')" :multiple="['in','notin'].includes(condition.operator)" :teleported="true" filterable clearable aria-label="属性选项比较值" :disabled="['empty','filled'].includes(condition.operator)" placeholder="选择选项"><el-option v-for="option in filterChoices(condition.field)" :key="option" :label="option" :value="option"/></el-select><el-input v-else
              v-model="condition.value"
              :disabled="['empty', 'filled'].includes(condition.operator)"
              placeholder="比较值；多值以顿号分隔"
            /><details v-if="draft.condition_logic==='or'" class="filter-required"><summary>{{condition.required?'必要条件已启用':'高级规则'}}</summary><el-checkbox v-model="condition.required" aria-label="必须满足此条件">必须满足此条件</el-checkbox><p class="hint">启用后，此项必须满足；其余普通条件满足任一即可。</p></details><el-button @click="draft.conditions.splice(i, 1)"
              >移除条件</el-button
            >
          </div>
          <el-button class="filter-add-condition" :icon="DocumentAdd"
            @click="
              draft.conditions.push({
                field: 'title',
                operator: 'contains',
                value: '',
              })
            "
            >增加筛选条件</el-button
          >
        </template>
        <div v-if="editor === 'columns'" class="field-order">
          <p class="hint">
            拖拽调整显示顺序，也可用上下按钮移动或直接移除。至少保留一个字段。
          </p>
          <div
            v-for="(key, i) in draft.columns"
            :key="key"
            class="field-order-row"
            :class="{ 'field-order-dragging': dragged === key }"
            v-sort-drop="{active:!!dragged && dragged !== key,drop:(_index,after)=>dropColumn(key,after)}"
          >
            <span class="drag-handle" draggable="true"
              :title="'拖动排序：' + (columns.find(c => c.key === key)?.name || key)"
              @dragstart.stop="dragged = key" @dragend="dragged = undefined">⠿</span
            ><span>{{ columns.find((c) => c.key === key)?.name || key }}</span>
            <el-button
              :disabled="i === 0"
              :aria-label="'上移字段 ' + key"
              @click="moveColumn(key, -1)"
              >↑</el-button
            ><el-button
              :disabled="i === draft.columns.length - 1"
              :aria-label="'下移字段 ' + key"
              @click="moveColumn(key, 1)"
              >↓</el-button
            ><el-button
              link
              type="danger"
              :disabled="draft.columns.length === 1"
              :aria-label="'移除字段 ' + key"
              @click="draft.columns.splice(i, 1)"
              >移除</el-button
            >
          </div>
        </div>
      </el-form>
      <div v-if="editor!=='group'" class="popover-actions">
        <el-button @click="editor = ''">取消</el-button
        ><el-button type="primary" @click="applyConfig">确认</el-button>
      </div></component
    >
    <div v-if="!presentation && selectedTasks.length" class="batch-toolbar">
      <b>已选 {{ selectedTasks.length }} 项</b
      ><el-button @click="openBatch('status')">变更状态</el-button
      ><el-button @click="openBatch('owner')">变更负责人</el-button
      ><el-button @click="openBatch('attribute')">变更属性</el-button
      ><el-button
        v-if="canDelete"
        type="danger"
        plain
        @click="openBatch('delete')"
        >删除</el-button
      >
    </div>
    <div v-if="presentation === 'board'" class="board" :style="{'--board-column-count':Math.max(groups.length,1)}">
      <div v-for="g in groups" :key="g.name" class="column" :class="{'board-drop-target':boardDropTarget===g.name}" @dragover.prevent="boardDropTarget=g.name" @dragleave.self="boardDropTarget=''" @drop.prevent="dropBoard(g)">
        <h3>
          {{ g.name }} <span>{{ g.tasks.length }}</span>
        </h3>
        <article
          v-for="task in g.tasks.slice(0, boardLimits[g.name] || 30)"
          :key="task.id"
          class="task-card"
          :draggable="!!task.can_edit && canBoardDrag && !boardSaving"
          :class="{'board-card-dragging':boardDragging?.id===task.id}"
          @dragstart.stop="boardDragging=task"
          @dragend="boardDragging=undefined;boardDropTarget=''"
          tabindex="0"
          @click="emit('select', task)"
          @keydown.enter="emit('select', task)"
        >
          <template v-for="key in config.columns" :key="key"
            ><h4 v-if="key === 'title'">{{ task.title }}</h4>
            <p v-else class="card-field">
              <span>{{ columns.find((c) => c.key === key)?.name }}</span
              ><b
                :style="key==='type_id'?{color:colorValue(props.types.find(t=>t.id===task.type_id)?.icon_color)}:{}"
                :class="
                  key === 'type_id'
                    ? 'icon-' +
                      (props.types.find((t) => t.id === task.type_id)
                        ?.icon_color || 'blue')
                    : ''
                "
                ><PriorityDisplay v-if="key==='priority'" :value="task.priority" :type="types.find(type=>type.id===task.type_id)"/><UserDisplay v-else-if="key==='owner'||key==='created_by'" :user-id="key==='owner'?task.owner:task.created_by"/><LabelTags v-else-if="key==='tags'" :values="task.tags" :labels="taskLabels(task)"/><template v-else>{{ value(task, key) }}</template></b
              >
            </p></template
          >
        </article>
        <el-button
          v-if="g.tasks.length > (boardLimits[g.name] || 30)"
          @click="boardLimits[g.name] = (boardLimits[g.name] || 30) + 30"
          >加载更多（剩余
          {{ g.tasks.length - (boardLimits[g.name] || 30) }}）</el-button
        >
      </div>
    </div>
    <GanttTimeline
      v-else-if="presentation === 'gantt'"
      :groups="groups"
      :tasks="filtered"
      :available-tasks="contextTasks || tasks"
      :hierarchy="config.hierarchy"
      :include-context="config.include_context"
      :columns="config.columns"
      :settings="config.timeline || {}"
      :readonly="locked"
      :types="types"
      :label="(key) => columns.find((c) => c.key === key)?.name || key"
      :value="value"
      @update:settings="
        (settings) => {
          if (!locked) config.timeline = settings;
        }
      "
      @fields="configure('columns', $event)"
      @select="(task) => emit('select', task)"
    />
    <div v-else class="task-list-scroll" @scroll.capture="tableScrolled" @wheel="blankAreaWheel"
      >
      <div v-if="narrowScreen" class="task-field-toggle">
        <el-button text type="primary" :aria-pressed="showAllFields" @click="showAllFields = !showAllFields">
          {{ showAllFields ? '收起字段' : '显示全部字段' }}
        </el-button>
      </div>
      <el-table v-if="config.group !== 'none' && groups.length" class="task-data-table task-header-table" border show-header :data="[]" :key="'group-header-'+config.hierarchy" @header-dragend="resizeHeader"
        ><el-table-column type="index" label="序号" :width="compactList ? 48 : narrowScreen ? 54 : 64" fixed align="center" :resizable="false" /><el-table-column
          v-for="key in tableColumns"
          :key="key"
          :prop="key"
          :type="key === 'title' ? 'default' : 'index'"
          align="left"
          :label="columns.find((c) => c.key === key)?.name || key"
          :width="tableColumnWidth(key)"
          :resizable="!locked && !compactList"
          :min-width="tableColumnMinWidth(key)"
          ><template #header><div class="task-column-heading" v-header-fit v-sort-drop="{active:!!headerDragged&&!locked&&!compactList,axis:'x',drop:(_index,after)=>reorderHeader(key,after)}"><el-dropdown :ref="(el:any)=>{if(el)columnMenus.set('_header'+key,el);else columnMenus.delete('_header'+key)}" trigger="contextmenu" :disabled="locked" @visible-change="(visible:boolean)=>columnMenuVisible('_header'+key,visible)" @command="hideColumn(key)"><span class="task-column-header" @click.capture="closeColumnMenus" :class="{dragging:headerDragged===key}" :draggable="!locked && !compactList" :data-field="key" :title="locked || compactList ? '' : '点击排序；拖拽调整字段顺序；拖动列边界调整宽度'" @dragstart.stop="beginHeaderDrag(key)" @dragend="endHeaderDrag"><el-button link class="column-sort-button" :disabled="locked" :aria-label="sortLabel(key)" @click.stop="sortHeader(key)"><el-icon class="task-field-icon" aria-hidden="true"><component :is="fieldIcon(key)" /></el-icon><span class="task-column-label" :title="columns.find(c=>c.key===key)?.name || '任务字段'">{{ columns.find(c=>c.key===key)?.name || '任务字段' }}</span><span class="column-sort-arrows" aria-hidden="true"><el-icon :class="{active:config.sort===key&&!config.descending}"><CaretTop/></el-icon><el-icon :class="{active:config.sort===key&&config.descending}"><CaretBottom/></el-icon></span></el-button></span><template #dropdown><el-dropdown-menu><el-dropdown-item :disabled="config.columns.length<=1" command="hide">隐藏此列</el-dropdown-item></el-dropdown-menu></template></el-dropdown></div><span v-if="!locked && !compactList" class="column-autofit-handle" role="button" tabindex="0" :aria-label="'自适应'+(columns.find(c=>c.key===key)?.name || '')+'列宽'" title="双击自适应列宽" @dblclick.stop.prevent="autoFitColumn(key,$event)" @keydown.enter.stop.prevent="autoFitColumn(key,$event)" /></template></el-table-column><el-table-column prop="actions" :width="44" fixed="right" align="center" :resizable="false"><template #header><el-button :disabled="locked" aria-label="字段设置" link type="primary" @click="configure('columns', $event)"><el-icon><Setting /></el-icon></el-button></template></el-table-column><el-table-column v-if="compactList" :width="44" :resizable="false" /></el-table>
      <section v-for="g in groups" :key="g.name" class="panel table">
        <div v-if="config.group !== 'none'" class="group-heading-row">
          <el-checkbox class="group-heading-select" :aria-label="'选择分组全部任务：'+g.name" :model-value="groupSelection(g.name,g.allTasks).all" :indeterminate="groupSelection(g.name,g.allTasks).partial" :disabled="groupSelection(g.name,g.allTasks).disabled" @change="(checked:unknown)=>selection[g.name]=(checked as boolean)?selectableRows(g.allTasks):[]" />
          <button type="button" class="group-heading group-toggle" :aria-expanded="!collapsed(g.name)" @click="toggleGroup(g.name)"><span aria-hidden="true">{{collapsed(g.name)?'▸':'▾'}}</span>{{ g.name }} · {{ g.total }}</button>
          <el-button v-if="canQuickCreate" class="task-title-create" text :icon="Plus" :loading="quickLoading && quickGroup===g.name" :disabled="quickBusy||quickLoading" :aria-label="'在分组'+g.name+'快捷创建任务'" title="快捷创建任务" @click.stop="beginQuick(g.name)"/>
        </div>
        <el-table v-if="!collapsed(g.name)" class="task-data-table" border :show-header="config.group==='none' && g.name === headerGroupName" :max-height="tableViewportHeight"
          v-sort-drop="{active:!!manualDragged&&!locked,table:true,indexForTarget:element=>(contextTasks||tasks).findIndex(task=>element.classList.contains('task-sort-id-'+task.id)),drop:(index,after)=>{const target=(contextTasks||tasks)[index];if(target)manualDrop(target,after)}}"
          :key="config.hierarchy"
          :data="quickTableRows(g)" :ref="(table:any)=>{if(table)quickTables.set(g.name,table);else quickTables.delete(g.name)}"
          row-key="id"
          :default-expand-all="config.hierarchy==='expanded'"
          :expand-row-keys="expandedToDepth(g.tasks)"
          :row-class-name="({row}:any)=>['task-sort-id-'+row.id,row.quick_create?'quick-task-input-table-row':'',row.hierarchy_context?'hierarchy-context':'',taskDone(row,types)?'task-completed':'',rowSelected(g.name,row)?'task-row-selected':'',releasedSelection===row.id?'task-selection-released':''].join(' ')"
          @row-click="taskTableClick"
          @cell-mouse-leave="(row:Task)=>{if(releasedSelection===row.id)releasedSelection=''}"
          @header-dragend="resizeHeader" @expand-change="recordTaskExpansion"
        >
          <el-table-column type="index" prop="outline" class-name="task-selection-cell" label="序号" :width="compactList ? 48 : narrowScreen ? 54 : 64" fixed align="center" :resizable="false"><template #header><el-checkbox aria-label="选择当前页全部任务" :model-value="groupSelection(g.name,g.tasks).all" :indeterminate="groupSelection(g.name,g.tasks).partial" :disabled="groupSelection(g.name,g.tasks).disabled" @change="(checked)=>selection[g.name]=checked?selectableRows(g.tasks):[]"/></template><template #default="{row}"><span v-if="row.quick_create" aria-hidden="true"></span><span v-else class="task-outline">{{ row.outline }}</span><el-checkbox v-if="!row.quick_create&&row.can_edit&&!row.hierarchy_context" class="task-row-checkbox" :aria-label="'选择任务：'+row.title" :model-value="rowSelected(g.name,row as Task)" @click.stop @change="(checked:unknown,event?:Event)=>selectRow(g.name,row as Task,!!checked,event)"/></template></el-table-column>
          <el-table-column
            v-for="key in tableColumns"
            :key="key"
            :prop="key"
            :class-name="key==='title'?'task-title-cell':''"
            :type="key === 'title' ? 'default' : 'index'"
            align="left"
            :label="columns.find((c) => c.key === key)?.name || key"
            :width="tableColumnWidth(key)"
            :resizable="!locked && !compactList"
            :min-width="tableColumnMinWidth(key)"
            ><template #header><div class="task-column-heading" v-header-fit v-sort-drop="{active:!!headerDragged&&!locked&&!compactList,axis:'x',drop:(_index,after)=>reorderHeader(key,after)}"><el-dropdown :ref="(el:any)=>{if(el)columnMenus.set(g.name+key,el);else columnMenus.delete(g.name+key)}" trigger="contextmenu" :disabled="locked" @visible-change="(visible:boolean)=>columnMenuVisible(g.name+key,visible)" @command="hideColumn(key)"><span class="task-column-header" @click.capture="closeColumnMenus" :class="{dragging:headerDragged===key}" :draggable="!locked && !compactList" :data-field="key" :title="locked || compactList ? '' : '点击排序；拖拽调整字段顺序；拖动列边界调整宽度'" @dragstart.stop="beginHeaderDrag(key)" @dragend="endHeaderDrag"><el-button link class="column-sort-button" :disabled="locked" :aria-label="sortLabel(key)" @click.stop="sortHeader(key)"><el-icon class="task-field-icon" aria-hidden="true"><component :is="fieldIcon(key)" /></el-icon><span class="task-column-label" :title="columns.find(c=>c.key===key)?.name || '任务字段'">{{ columns.find(c=>c.key===key)?.name || '任务字段' }}</span><span class="column-sort-arrows" aria-hidden="true"><el-icon :class="{active:config.sort===key&&!config.descending}"><CaretTop/></el-icon><el-icon :class="{active:config.sort===key&&config.descending}"><CaretBottom/></el-icon></span></el-button></span><template #dropdown><el-dropdown-menu><el-dropdown-item :disabled="config.columns.length<=1" command="hide">隐藏此列</el-dropdown-item></el-dropdown-menu></template></el-dropdown><el-button v-if="key==='title' && canQuickCreate" class="task-title-create" text :icon="Plus" :loading="quickLoading && quickGroup===g.name" :disabled="quickBusy||quickLoading" aria-label="快捷创建任务" title="快捷创建任务" @click.stop="beginQuick(g.name)"/></div><span v-if="!locked && !compactList" class="column-autofit-handle" role="button" tabindex="0" :aria-label="'自适应'+(columns.find(c=>c.key===key)?.name || '')+'列宽'" title="双击自适应列宽" @dblclick.stop.prevent="autoFitColumn(key,$event)" @keydown.enter.stop.prevent="autoFitColumn(key,$event)" /></template><template #default="{ row }"
              ><QuickTaskCreate v-if="row.quick_create&&key==='title'" v-model:title="quickTitle" v-model:type-id="quickTypeId" :types="quickTypes" :parent-title="quickParent?.title" :busy="quickBusy" :error="quickError" :uncertain="quickUncertain" :missing="quickMissing" @save="saveQuick" @cancel="cancelQuick" @details="openQuickDetails" @refresh="emit('changed')"/><template v-else-if="!row.quick_create"><span v-if="key==='title'&&config.sort==='manual'&&!locked" class="task-order-handle" draggable="true" aria-label="拖动调整任务顺序" @click.stop @dragstart.stop="manualDragged=row.id" @dragend="manualDragged=''">⠿</span><TaskCellEditor :task="row as Task" :field="key" :field-definition="sharedFields.find(f=>f.key===canonical(key))?.entries.find(e=>e.type===row.type_id)?.field" :label="columns.find(c=>c.key===key)?.name||key" :types="types" :project="project" @changed="cellChanged"><template v-if="!hasListCellValue(row as Task, key)" /><PriorityDisplay v-else-if="key==='priority'" :value="row.priority" :type="types.find(type=>type.id===row.type_id)"/><UserDisplay v-else-if="key==='owner'||key==='created_by'" :user-id="key==='owner'?row.owner:row.created_by"/><span v-else-if="key==='participants'" class="task-participants"><UserDisplay v-for="id in row.participants" :key="id" :user-id="id"/></span><LabelTags v-else-if="key==='tags'" :values="row.tags" :labels="taskLabels(row as Task)"/><span v-else
                :style="key==='type_id'?{color:colorValue(props.types.find(type=>type.id===row.type_id)?.icon_color)}:key==='status'?taskStateChipStyle(props.types.find(type=>type.id===row.type_id)?.states.find(s=>s.id===row.status)):{}"
                :title="key==='due'?deadlineLabel(deadlineTone(row as Task,taskDone(row as Task,types),deadlineClock)):undefined"
                :class="[key==='due'?deadlineTone(row as Task,taskDone(row as Task,types),deadlineClock):'',
                  { 'task-title': key === 'title', 'task-status-chip': key === 'status' },
                  key === 'type_id'
                    ? 'icon-' +
                      (props.types.find((t) => t.id === row.type_id)
                        ?.icon_color || 'blue')
                    : '',
                ]"
                >{{ value(row as Task, key, true) }}</span></TaskCellEditor><el-button v-if="key==='title' && canQuickChild(row as TaskNode)" class="task-child-create" text :icon="Plus" :disabled="quickBusy||quickLoading" :aria-label="'添加子任务：'+row.title" title="添加子任务" @click.stop="beginQuick(g.name,row as Task)"/></template><span v-else aria-hidden="true"></span>
              </template
            ></el-table-column
          ><el-table-column prop="actions" :width="44" fixed="right" align="center"
            ><template #header
              ><el-button
                :disabled="locked"
                aria-label="字段设置"
                link
                type="primary"
                @click="configure('columns', $event)"
                ><el-icon><Setting /></el-icon></el-button
              ></template
            ></el-table-column
          ></el-table
        >
      <div v-if="groupedList&&!collapsed(g.name)&&g.tasks.length<g.total" class="group-load-more"><el-button text type="primary" :aria-label="'查看更多：'+g.name" @click="groupLimits[g.name]=(groupLimits[g.name]||20)+20">查看更多（已显示 {{ g.tasks.length }} / {{ g.total }}）</el-button></div></section><el-empty v-if="!filtered.length" description="当前视图没有任务" /></div
    >
    <el-scrollbar v-if="!['gantt','board'].includes(presentation||'') && horizontalOverflow>1" ref="horizontalBar" class="task-horizontal-scroll" height="14px" always :tabindex="0" aria-label="任务列表横向滚动" @scroll="({scrollLeft})=>syncHorizontalScroll(scrollLeft)"><div :style="{width:horizontalContentWidth+'px',height:'1px'}"/></el-scrollbar>
    <el-pagination
      v-if="!groupedList&&!['gantt', 'board'].includes(presentation || '')"
      v-model:current-page="page"
      v-model:page-size="pageSize"
      :page-sizes="[20,50,100,200]"
      :total="taskTree.length"
      layout="slot, sizes, prev, pager, next"
    ><span>共 {{ filtered.length }} 项任务<template v-if="config.hierarchy !== 'flat' && taskTree.length !== filtered.length"> · 按 {{ taskTree.length }} 项顶层任务分页</template></span></el-pagination><el-empty v-if="!filtered.length && ['gantt','board'].includes(presentation || '')" description="当前视图没有任务" />
    <el-dialog
      v-model="batchOpen"
      :title="
        batchKind === 'delete'
          ? '确认批量删除'
          : batchKind === 'status'
            ? '批量变更状态'
            : batchKind === 'owner'
              ? '批量变更负责人'
              : '批量变更属性'
      "
      width="680"
    >
      <p>已选 {{ selectedTasks.length }} 项任务，本次修改将一次提交。</p>
      <el-alert
        v-if="batchKind === 'delete'"
        title="确认删除选中的任务？任务会从工作区移除，附件和评论保留在数据库中。存在外部后置任务时，请先解除依赖。"
        type="warning"
        :closable="false"
      />
      <el-form v-else label-position="top">
        <el-form-item v-if="batchKind === 'status'" label="新状态" required
          ><el-select v-model="batchValue" placeholder="选择新状态"><el-option v-for="s in commonStates" :key="s.id" :value="s.id" :label="s.name"/></el-select>
          <p v-if="!commonStates.length" class="hint">
            这些任务类型没有兼容的公共状态，请按任务类型分别选择。
          </p></el-form-item
        >
        <el-form-item
          v-else-if="batchKind === 'owner'"
          label="新负责人"
          required
          ><UserSelect :model-value="typeof batchValue==='string'?batchValue:undefined" :project-member-ids="owners.map(u=>u.id)" aria-label="新负责人" @update:model-value="value=>batchValue=typeof value==='string'?value:''"/>
          <p class="hint">默认显示所有选中项目的共同成员；其他人员可在“非项目成员”中选择。</p></el-form-item
        >
        <template v-else
          ><el-form-item label="要变更的属性" required
            ><el-select
              v-model="batchField"
              @change="
                batchValue = '';
                batchFields = {};
              "
              ><el-option
                v-for="(label, key) in {
                  priority: '优先级',
                  iteration: '迭代',
                  duration: '标准工期',
                  description: '任务描述',
                }"
                :key="key"
                :value="key"
                :label="label" /><el-option
                v-for="f in commonFields"
                :key="f.key"
                :value="'field:' + f.key"
                :label="f.name" /></el-select
          ></el-form-item>
          <DynamicFields
            v-if="selectedDefinition"
            :definitions="[selectedDefinition]"
            v-model="batchFields"
          />
          <el-form-item v-else label="新值" required
            ><el-select v-if="batchField === 'priority'" v-model="batchValue"
              ><el-option
                v-for="(label, key) in Object.fromEntries(Object.entries(priorityLabels(selectedTypes[0])).filter(([id,name])=>selectedTypes.every(type=>priorityLabels(type)[id]===name)))"
                :key="key"
                :label="label"
                :value="key" /></el-select
            ><el-select
              v-else-if="batchField === 'iteration'"
              v-model="batchValue"
              placeholder="选择迭代"
              aria-label="新迭代"
              filterable
              ><el-option
                v-for="i in batchIterationOptions"
                :key="i.id"
                :label="i.name + ' · ' + iterationStates[i.status]"
                :value="i.name" />
              <el-option label="清空迭代" :value="false" /></el-select
            ><el-input-number
              v-else-if="batchField === 'duration'"
              v-model="batchValue as number"
              :min="0.01" /><el-input
              v-else
              v-model="batchValue as string"
              :type="batchField === 'description' ? 'textarea' : 'text'"
          /></el-form-item>
          <p v-if="batchIterationHint" class="hint">{{ batchIterationHint }}</p>
          <p v-if="batchField === 'duration'" class="hint">
            保留每个任务原有的工期单位，变更后按依赖规则重算排期。
          </p></template
        > </el-form
      ><template #footer
        ><el-button @click="batchOpen = false">取消</el-button
        ><el-button
          :type="batchKind === 'delete' ? 'danger' : 'primary'"
          :loading="batchBusy"
          :disabled="batchKind === 'attribute' && batchField === 'iteration' && batchValue === ''"
          @click="submitBatch"
          >{{ batchKind === "delete" ? "确认删除" : "确认变更" }}</el-button
        ></template
      >
    </el-dialog>
    <el-dialog v-model="open" title="保存任务视图" width="480"
      ><el-form label-position="top"
        ><el-form-item label="视图名称" required
          ><el-input v-model="viewName" /></el-form-item
        ><el-form-item label="可见范围" required
          ><el-radio-group v-model="scope"
            ><el-radio value="personal">仅自己</el-radio
            ><el-radio v-if="project?.can_manage" value="project"
              >项目公共视图</el-radio
            ></el-radio-group
          ></el-form-item
        ></el-form
      ><template #footer
        ><el-button @click="open = false">取消</el-button
        ><el-button type="primary" @click="save()"
          >保存视图</el-button
        ></template
      ></el-dialog
    >
  </div>
</template>

<style scoped>
:global(.el-dropdown-menu__item.hierarchy-selected) {
  color: var(--el-color-primary);
  background: var(--el-color-primary-light-9);
  font-weight: 500;
}
.hierarchy-check {
  margin-left: auto;
  margin-right: 0;
  padding-left: 8px;
}
</style>

<style scoped>
.group-load-more{display:flex;justify-content:center;padding:8px 12px}

/* Pointer deselection restores the number immediately, while keyboard selection keeps its focus cue. */
.task-data-table :deep(.el-table__row.task-selection-released:not(.task-row-selected):not(:has(.task-row-checkbox :focus-visible)) .task-row-checkbox){opacity:0}
.task-data-table :deep(.el-table__row.task-selection-released:not(.task-row-selected):not(:has(.task-row-checkbox :focus-visible)) .task-selection-cell .task-outline){visibility:visible}
.task-data-table :deep(.el-table__row:not(:hover):not(.task-row-selected):not(:has(.task-row-checkbox :focus-visible)) .task-row-checkbox){opacity:0}
.task-data-table :deep(.el-table__row:not(:hover):not(.task-row-selected):not(:has(.task-row-checkbox :focus-visible)) .task-selection-cell .task-outline){visibility:visible}
.task-board-layout{min-width:0;max-width:100%}
.task-board-layout>.view-bar{max-width:100%;overflow-x:auto;overflow-y:hidden;padding-bottom:4px}
.board{display:grid;grid-template-columns:repeat(var(--board-column-count),minmax(280px,1fr));align-items:start;width:100%;min-width:0;max-width:100%;gap:16px;padding-bottom:8px;overflow-x:auto}
.board>.column{width:auto;min-width:0;max-width:none;box-sizing:border-box}
.board .task-card{min-width:0;overflow-wrap:anywhere}
@media(max-width:700px){.board{grid-template-columns:repeat(var(--board-column-count),minmax(min(280px,100%),1fr));gap:12px}}

.task-outline {display:inline-block;font-variant-numeric:tabular-nums;white-space:nowrap;}
</style>

<style scoped>
.task-column-header {display:flex;align-items:center;gap:7px;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;cursor:grab;user-select:none;padding:0;}
.task-column-header > span {overflow:hidden;text-overflow:ellipsis;}
.task-field-icon {flex:none;font-size:15px;color:var(--el-text-color-secondary);}
.task-column-header.dragging {opacity:.45;}.task-column-header[draggable=false]{cursor:default;}
</style>

<style scoped>
.task-data-table :deep(th.el-table__cell){border-right:1px solid var(--el-border-color);position:relative;background:var(--el-fill-color-light);padding-block:4px;}
.task-data-table :deep(td.el-table__cell){border-right:1px solid var(--el-border-color-lighter);}
.task-data-table :deep(th.el-table__cell .el-button){height:28px;}
.task-data-table :deep(th.el-table__cell:hover){background:var(--el-color-primary-light-9);}
.task-data-table :deep(th.el-table__cell::after){content:'';position:absolute;right:0;top:6px;bottom:6px;width:3px;background:transparent;pointer-events:none;}
.task-data-table :deep(th.el-table__cell:hover::after){background:var(--el-color-primary-light-5);}
.task-data-table :deep(.el-table__column-resize-proxy){border-left:2px solid var(--el-color-primary);background:var(--el-color-primary-light-9);width:3px;}
.task-data-table :deep(.column-drop-target){background:var(--el-color-primary-light-9)!important;box-shadow:inset 3px 0 var(--el-color-primary);}
</style>

<style scoped>
.board .column.board-drop-target {outline:2px solid var(--el-color-primary);outline-offset:-2px;background:var(--el-color-primary-light-9);}
.board .task-card[draggable=true]{cursor:grab;}.board .board-card-dragging{opacity:.45;}
</style>

<style scoped>
.column-autofit-handle {position:absolute;right:0;top:0;bottom:0;width:9px;cursor:col-resize;z-index:4;}
.column-autofit-handle:hover {background:color-mix(in srgb,var(--el-color-primary) 16%,transparent);}
.column-autofit-handle:focus-visible {outline:2px solid var(--el-color-primary);outline-offset:-2px;}
</style>

<style scoped>.task-column-header{width:100%}.column-sort-button.el-button{width:100%;min-width:0;justify-content:flex-start;color:var(--el-text-color-secondary);font-weight:400;padding:0;gap:6px}.column-sort-button :deep(>span){display:inline-flex;align-items:center;gap:4px;min-width:0}.column-sort-button:hover{color:var(--el-color-primary)}.column-sort-arrows{display:inline-flex;flex-direction:column;gap:0;flex:none;font-size:12px;line-height:8px;margin-left:3px;color:var(--el-text-color-placeholder)}.column-sort-arrows .el-icon{height:8px}.column-sort-arrows .active{color:var(--el-color-primary)}</style>

<style scoped>
:deep(.task-title-cell .cell){display:flex;align-items:center;min-width:0;}
:deep(.task-title-cell .task-cell-editor){width:auto;flex:1;min-width:0;}
:deep(.task-title-cell .el-table__expand-icon),:deep(.task-title-cell .el-table__placeholder),:deep(.task-title-cell .el-table__indent){flex-shrink:0;}
</style>

<style scoped>.task-order-handle{cursor:grab;flex:none;color:var(--el-text-color-placeholder);padding-right:5px;user-select:none;}</style>

<style scoped>.column-sort-button :deep(.el-icon+span){margin-left:0!important}.column-sort-button :deep(>span){gap:4px}.column-sort-button :deep(.task-field-icon){margin-right:0}</style>

<style scoped>.group-actions{padding:10px 0!important;gap:8px}.group-field-menu{grid-column:1/-1;display:flex;flex-direction:column;gap:3px;max-height:65vh;overflow:auto}.group-field-menu>button{display:flex;justify-content:space-between;width:100%;padding:8px 10px;border:0;background:transparent;color:var(--el-text-color-primary);text-align:left;font:inherit;cursor:pointer;border-radius:4px}.group-field-menu>button:hover,.group-field-menu>button.active{color:var(--el-color-primary);background:var(--el-color-primary-light-9)}.group-order-menu{display:flex;flex-direction:column;gap:8px;padding:10px;border-top:1px solid var(--el-border-color-light)}</style>

<style scoped>
.task-column-heading{container-type:inline-size;container-name:task-column;display:flex;align-items:center;gap:8px;min-width:0;width:100%;padding-right:8px}.task-column-heading>.el-dropdown{flex:1;min-width:0}
.task-title-create.el-button,.task-child-create.el-button{width:28px;height:28px;padding:4px;margin:0;flex:none;color:var(--el-text-color-secondary)}
.task-title-create:hover,.task-child-create:hover{color:var(--el-color-primary);background:var(--el-fill-color)}
.task-child-create{opacity:0}.task-data-table :deep(tr:hover .task-child-create),.task-child-create:focus-visible{opacity:1}
.task-data-table :deep(.quick-task-input-table-row .cell){display:block;text-align:left;padding:0 12px}
.task-data-table :deep(.quick-task-input-table-row .el-table__indent),.task-data-table :deep(.quick-task-input-table-row .el-table__placeholder){display:none}
.task-data-table :deep(.quick-task-input-table-row){background:var(--el-color-primary-light-9)}
@media(hover:none){.task-child-create{opacity:1}}
</style>

<style scoped>
.task-column-label{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:left}
@container task-column (max-width:132px){.task-field-icon{display:none}.column-sort-button :deep(>span){gap:4px}}
</style>

<style scoped>.task-column-heading.compact-header .task-field-icon{display:none}.filter-required{font-size:12px;line-height:18px;grid-column:1/-1}.filter-required summary{cursor:pointer;color:var(--el-text-color-secondary)}</style>

<style scoped>
:global(.task-columns-dialog) {
  height: min(640px, calc(100dvh - 64px));
  display: flex;
  flex-direction: column;
  overflow: hidden;
  box-sizing: border-box;
}
:global(.task-columns-dialog > .el-dialog__header) {
  flex: none;
}
:global(.task-columns-dialog > .el-dialog__body) {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
  overflow: hidden;
}
:global(.task-columns-dialog .el-dialog__body > .el-form) {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-gutter: stable;
}
:global(.task-columns-dialog .popover-actions) {
  flex: none;
}
:deep(.task-view-operation .el-button) {
  font-size: var(--el-font-size-small);
  line-height: 20px;
  font-weight: 400;
}
</style>

<style scoped>
/* 状态列：颜色做成标签底色（淡底+同色描边+同色文字），文字不再裸色 */
.task-status-chip{display:inline-flex;align-items:center;height:22px;padding:0 9px;border:1px solid transparent;border-radius:11px;font-size:var(--el-font-size-small);font-weight:400;line-height:20px;white-space:nowrap}
/* 分组表头置顶（13608）：独立表头表格只渲染表头行，隐藏空表体 */
.task-header-table :deep(.el-table__body-wrapper),.task-header-table :deep(.el-table__empty-block){display:none}
.task-header-table{margin-bottom:6px}
/* 分组标题行：本组全选 + 折叠开关 + 快捷创建 */
.group-heading-row{display:flex;align-items:center;gap:4px}
.group-heading-row .group-heading.group-toggle{flex:1;min-width:0}
.group-heading-row .group-heading-select{margin:0 4px 0 10px;flex:none}
.group-heading-row .task-title-create{flex:none}
</style>

<style scoped>
.task-field-toggle{display:flex;justify-content:flex-end;padding-bottom:4px}
</style>
