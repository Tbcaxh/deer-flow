<script setup lang="ts">
import UserDisplay from "./UserDisplay.vue";
import UserSelect from "./UserSelect.vue";
import {computed,ref} from 'vue';
import {UserFilled,User,Avatar,Management,Setting,Plus,Search,RefreshLeft,EditPen,Checked,Close} from '@element-plus/icons-vue';
import {state,clone} from '../store';
import type {Project,ProjectRole} from '../types';
import ProjectRolePermissions from './ProjectRolePermissions.vue';
const props=defineProps<{project:Project;form:Project;members:{user:string;roles:string[]}[];catalog:(ProjectRole&{id:string;description?:string;builtin?:number})[]}>();
const emit=defineEmits<{(e:'role-removed',from:string,to:string):void;(e:'transfer'):void}>();
const removeOpen=ref(false),replacement=ref('member');
const replacementRoles=computed(()=>Object.entries(props.form.roles).filter(([key])=>!['owner','creator','assignee',selected.value].includes(key)&&(key!=='manager'||props.project.can_manage_admins)));
const selected=ref('member'),search=ref(''),roleDialog=ref(false),memberDialog=ref(false),chosen=ref(''),chosenPeople=ref<string[]>([]);
const movingPeople=ref(false);
const availablePeople=computed(()=>{
  const current=new Map(props.members.map(member=>[member.user,member.roles]));
  return state.users.filter(user=>user.id!==props.form.owner && (movingPeople.value
    ? !!current.get(user.id)?.length && !current.get(user.id)!.includes(selected.value) && !protectedUser(user.id)
    : user.active && !current.get(user.id)?.includes(selected.value)));
});
const automatic=computed(()=>['creator','assignee'].includes(selected.value));
const role=computed(()=>props.form.roles[selected.value]!);
const preset=computed(()=>props.catalog.find(r=>r.id===(role.value?.catalog_id||selected.value)));
const projectEntries=computed(()=>Object.entries(props.form.roles).filter(([k])=>!['creator','assignee'].includes(k)));
const taskEntries=computed(()=>Object.entries(props.form.roles).filter(([k])=>['creator','assignee'].includes(k)));
const available=computed(()=>props.catalog.filter(r=>!Object.values(props.form.roles).some(p=>p.catalog_id===r.id)));
const descriptions:Record<string,string>={owner:'负责项目整体管理，可指派及管理项目管理员。',manager:'管理项目配置、成员及角色权限，协调项目日常工作。',member:'参与项目日常执行，负责具体任务的执行与交付。',visitor:'查看项目进展与任务信息，默认仅拥有只读权限。',creator:'按任务创建人自动识别，权限仅对本人创建的任务生效。',assignee:'按任务负责人自动识别，权限仅对本人负责的任务生效。'};
const description=computed(()=>descriptions[selected.value]||preset.value?.description||'根据项目分工，为成员配置任务可见范围及编辑权限。');
const icon=(key:string)=>({owner:Management,manager:Checked,member:Avatar,visitor:User,creator:EditPen,assignee:UserFilled}[key]||Setting);
function ids(key:string):string[]{if(key==='owner')return [props.form.owner];if(key==='creator')return [...new Set(props.project.tasks.map(t=>t.created_by).filter(Boolean))] as string[];if(key==='assignee')return [...new Set(props.project.tasks.map(t=>t.owner).filter(Boolean))] as string[];return props.members.filter(m=>m.roles.includes(key)&&m.user!==props.form.owner).map(m=>m.user);}
// 兼任角色名一次预计算：模板每行只读一次 Map。
const otherRolesByUser=computed(()=>{const result=new Map<string,string>();for(const member of props.members)result.set(member.user,member.roles.filter(key=>key!==selected.value).map(key=>props.form.roles[key]?.name||key).join('、'));return result;});
const people=computed(()=>ids(selected.value).map(id=>state.users.find(u=>u.id===id)).filter((u):u is NonNullable<typeof u>=>!!u));
const visiblePeople=computed(()=>people.value.filter(u=>[u.name,u.department_name,...(u.department_names||[])].filter(Boolean).join(' ').toLocaleLowerCase().includes(search.value.trim().toLocaleLowerCase())));
const visibleChips=computed(()=>visiblePeople.value.map(u=>({user:u,extra:otherRolesByUser.value.get(u.id)||''})));
const canAssign=computed(()=>!automatic.value&&selected.value!=='owner'&&(selected.value!=='manager'||props.project.can_manage_admins));
const isDefault=computed(()=>preset.value&&JSON.stringify(role.value.default_permission)===JSON.stringify(preset.value.default_permission)&&JSON.stringify(role.value.task_permissions||{})===JSON.stringify(preset.value.task_permissions||{}));
function addRole(){const r=available.value.find(r=>r.id===chosen.value);if(!r)return;props.form.roles[r.id]={...clone(r),catalog_id:r.id};selected.value=r.id;chosen.value='';roleDialog.value=false;}
function restore(){if(!preset.value)return;role.value.default_permission=clone(preset.value.default_permission);role.value.task_permissions=clone(preset.value.task_permissions||{});}
function openPeople(move=false){movingPeople.value=move;chosenPeople.value=[];memberDialog.value=true;}
function protectedUser(id:string){return id===props.form.owner||(!props.project.can_manage_admins&&props.members.some(m=>m.user===id&&m.roles.includes('manager')));}
// 一人多角色：为成员追加所选角色（并集），已在其他角色中的成员继续保留原角色。
function assignPeople(){for(const id of chosenPeople.value){if(protectedUser(id))continue;const existing=props.members.find(m=>m.user===id);if(existing){if(!existing.roles.includes(selected.value))existing.roles.push(selected.value);}else props.members.push({user:id,roles:[selected.value]});}memberDialog.value=false;}
// 摘除当前角色；角色列表为空的成员随之移出项目。
function removePerson(id:string){if(protectedUser(id))return;const entry=props.members.find(m=>m.user===id);if(!entry||!entry.roles.includes(selected.value))return;entry.roles=entry.roles.filter(key=>key!==selected.value);if(!entry.roles.length){const i=props.members.indexOf(entry);if(i>=0)props.members.splice(i,1);}}
function removeRole(){replacement.value='member';removeOpen.value=true;}
function confirmRemoveRole(){const old=selected.value;if(!replacementRoles.value.some(([key])=>key===replacement.value))return;for(const m of props.members)if(m.roles.includes(old))m.roles=[...new Set(m.roles.map(key=>key===old?replacement.value:key))];delete props.form.roles[old];emit('role-removed',old,replacement.value);selected.value=replacement.value;removeOpen.value=false;}
</script>
<template>
<div class="role-workspace">
  <aside class="role-navigation">
    <div class="role-nav-heading"><h3>项目角色</h3><el-button :icon="Plus" size="small" @click="roleDialog=true">添加角色</el-button></div>
    <div class="project-role-mobile-selector"><el-select v-model="selected" :disabled="false" aria-label="选择配置角色"><el-option v-for="[key,r] in Object.entries(form.roles)" :key="key" :value="key" :label="r.name"/></el-select></div>
    <nav class="project-role-sidebar" aria-label="项目角色"><div class="project-role-list"><button v-for="[key,r] in projectEntries" :key="key" type="button" :class="{active:selected===key}" :aria-pressed="selected===key" :title="r.name" @click="selected=key;search='' "><el-icon :class="{crown:key==='owner'}"><component :is="icon(key)"/></el-icon><span>{{r.name}}</span><small>{{ids(key).length}}</small></button></div><strong class="task-role-heading">任务角色</strong><button v-for="[key,r] in taskEntries" :key="key" type="button" :class="{active:selected===key}" :aria-pressed="selected===key" :title="r.name" @click="selected=key;search='' "><el-icon><component :is="icon(key)"/></el-icon><span>{{r.name}}</span></button></nav>
  </aside>
  <div v-if="role" class="role-main">
    <section class="role-members-card">
      <div class="role-summary"><span class="role-summary-icon"><el-icon><component :is="icon(selected)"/></el-icon></span><div class="role-summary-copy"><div class="role-summary-title"><h2>{{role.name}}</h2><el-tag size="small">{{automatic?'任务角色':preset?.builtin?'系统角色':'自定义角色'}}</el-tag></div><p>{{description}}</p></div><div class="role-stat"><span>成员人数</span><b>{{people.length}}</b></div><div class="role-stat"><span>权限策略</span><strong>{{isDefault?'默认权限':'自定义配置'}}</strong></div><div class="role-stat"><span>适用范围</span><strong>{{automatic?'对应任务人员':'项目内角色成员'}}</strong></div></div>
      <div class="section-head role-members-heading"><div><h3>角色成员</h3><p class="hint">{{automatic?'根据任务中的实际人员自动识别。':'成员将继承该角色的权限配置，保存配置后生效。'}}</p></div><el-button v-if="!preset?.builtin" link type="danger" @click="removeRole">移出项目</el-button></div>
      <p v-if="automatic" class="hint">按任务的{{selected==='creator'?'创建人':'负责人'}}自动识别，仅对对应任务生效，无需手动分配。</p>
      <p v-if="selected==='manager'" class="hint">仅项目拥有者可指派或撤换项目管理员。</p>
      <el-button v-if="selected==='owner' && project.can_manage_admins" @click="$emit('transfer')">转让项目</el-button><div class="role-member-tools"><el-input v-model="search" :disabled="false" :prefix-icon="Search" clearable placeholder="搜索成员姓名、部门…" aria-label="搜索角色成员"/><el-button v-if="canAssign" :icon="Plus" type="primary" @click="openPeople()">添加成员</el-button><el-button v-if="canAssign" @click="openPeople(true)">为角色追加已有成员</el-button></div>
      <div class="role-member-chips"><span v-for="chip in visibleChips" :key="chip.user.id" class="role-member-chip"><UserDisplay :user="chip.user" :size="26"/><span v-if="chip.extra" class="role-member-extra" :title="'兼任：'+chip.extra">兼 {{chip.extra}}</span><el-button v-if="canAssign&&!protectedUser(chip.user.id)" link :aria-label="'移除'+chip.user.name" @click="removePerson(chip.user.id)" :icon="Close" /></span><p v-if="!visibleChips.length" class="hint">{{search?'没有匹配的成员':'暂无成员'}}</p></div>
    </section>
    <section class="role-permissions-card"><div class="section-head"><div><h3>权限配置</h3><p class="hint">设置该角色在不同任务类型下的可见范围和编辑权限。</p></div><el-button :icon="RefreshLeft" :disabled="!!project.archived_at || !preset || selected==='owner'" @click="restore">恢复默认权限</el-button></div><ProjectRolePermissions :role="role" :types="project.types" :lines="project.lines" :locked="!!project.archived_at || selected==='owner'"/></section>
  </div>
</div>
<el-dialog v-model="roleDialog" title="添加项目角色" width="460px" append-to-body><p class="hint">从后台维护的角色中选择，加入当前项目。</p><el-select v-model="chosen" filterable placeholder="从后台选择项目角色" aria-label="选择项目角色"><el-option v-for="r in available" :key="r.id" :value="r.id" :label="r.name"/></el-select><template #footer><el-button @click="roleDialog=false">取消</el-button><el-button type="primary" :disabled="!chosen" @click="addRole">加入项目</el-button></template></el-dialog>
<el-dialog v-model="memberDialog" :title="movingPeople ? '为'+role?.name+'追加已有成员' : '为'+role?.name+'添加成员'" width="520px" append-to-body>
  <p class="hint dialog-hint">一人可兼任多个项目角色，权限按并集生效；已在其他角色中的成员会保留原角色。</p>
  <UserSelect v-model="chosenPeople" multiple :users="availablePeople" :aria-label="role?.name+'的成员'" placeholder="选择部门或搜索姓名"/>
  <template #footer><el-button @click="memberDialog=false">取消</el-button><el-button type="primary" :disabled="!chosenPeople.length" @click="assignPeople">{{movingPeople?'追加成员':'添加成员'}}</el-button></template>
</el-dialog>
<el-dialog v-model="removeOpen" title="移除项目角色" width="480px" append-to-body><p>移除“{{role?.name}}”后，其 {{people.length}} 名成员将保留在项目中，并转入所选角色。保存项目配置后生效。</p><el-select v-model="replacement" aria-label="成员转入角色"><el-option v-for="[key,r] in replacementRoles" :key="key" :value="key" :label="r.name"/></el-select><template #footer><el-button @click="removeOpen=false">取消</el-button><el-button type="danger" @click="confirmRemoveRole">移除角色并迁移成员</el-button></template></el-dialog>
</template>

<style scoped>
.role-workspace{gap:16px;grid-template-columns:240px minmax(0,1fr)}
.role-navigation{padding:16px;position:static;max-height:none}
.role-nav-heading{margin-bottom:16px}
.role-summary{display:grid;grid-template-columns:minmax(0,1fr) repeat(3,max-content);gap:16px;background:transparent;border-bottom:1px solid var(--el-border-color-light);border-radius:0;margin:0 0 16px;padding:0 0 16px}
.role-summary-icon{display:none}
.role-summary-copy{min-width:0;flex-basis:auto}
.role-summary-title{gap:8px}
.role-summary-title h2{font-size:16px;line-height:24px;font-weight:600}
.role-summary-copy p{font-size:12px;line-height:18px;margin-top:8px}
.role-summary-title :deep(.el-tag){background:transparent;color:var(--el-text-color-secondary);border-color:var(--el-border-color)}
.role-summary .role-stat{gap:4px;padding:0 0 0 16px;margin:0}
.role-summary .role-stat>span{font-size:12px;line-height:18px}
.role-summary .role-stat b,.role-summary .role-stat strong{font-size:13px;line-height:20px;font-weight:400;color:var(--el-text-color-primary)}
.project-role-sidebar button .el-icon{color:var(--el-text-color-secondary)}
.role-navigation .project-role-sidebar button{font-size:13px;line-height:20px;gap:8px;padding:8px 12px;min-height:36px;border-radius:4px}
.role-navigation .task-role-heading{font-size:12px;line-height:18px;font-weight:500;margin:16px 0 8px;padding-top:16px}
.role-member-chip{background:transparent;border:1px solid var(--el-border-color-light);border-radius:4px;padding:4px 8px}
.role-member-extra{font-size:12px;line-height:18px;color:var(--el-text-color-secondary);max-width:160px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dialog-hint{font-size:12px;line-height:18px;color:var(--el-text-color-secondary);margin:0 0 8px}
.role-main{gap:16px}
.role-members-heading .hint,.role-permissions-card>.section-head .hint{font-size:12px;line-height:18px;margin:4px 0 0}
.role-permissions-card>.section-head{margin-top:0}
@media(max-width:1200px){.role-summary{grid-template-columns:repeat(3,minmax(0,1fr))}.role-summary-copy{grid-column:1/-1}.role-summary .role-stat{border:0;padding:0;white-space:normal}}
@media(max-width:700px){.role-workspace{grid-template-columns:minmax(0,1fr)}.role-member-tools{flex-wrap:wrap}.role-member-tools>.el-input{flex-basis:100%}.role-summary .role-stat>span,.role-summary .role-stat strong{font-size:12px;line-height:18px}}
</style>
