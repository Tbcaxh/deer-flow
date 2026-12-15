<script setup lang="ts">
import {ref,onMounted} from 'vue';
import {ElMessage} from 'element-plus';
import {api,run} from '../api';
import {formatDate} from '../store';
interface Token {id:string;name:string;prefix:string;access:string;created_at:string;expires_at:string;revoked_at:string|null;last_used_at:string|null}
const tokens=ref<Token[]>([]),name=ref(''),days=ref(30),access=ref('read'),busy=ref(false),secret=ref(''),secretOpen=ref(false),revoking=ref('');
const endpoint=window.location.origin+'/api/open/v1';
const example=JSON.stringify({action:'tasks.query',project:'信息决策方案部',type:'AI_Coding_Corp',filters:{'系统名称':'PMS','状态':'接受'},limit:50},null,2);
async function load(){tokens.value=await api<Token[]>('/open-platform/tokens');}
onMounted(()=>run(load));
async function create(){if(busy.value)return;busy.value=true;try{await run(async()=>{const result=await api<Token&{token:string}>('/open-platform/tokens','POST',{name:name.value,days:days.value,access:access.value});secret.value=result.token;secretOpen.value=true;name.value='';await load();});}finally{busy.value=false;}}
async function revoke(token:Token){if(revoking.value)return;revoking.value=token.id;try{await run(async()=>{await api('/open-platform/tokens/'+token.id+'/revoke','POST',{});await load();},'Token 已停用');}finally{revoking.value='';}}
async function copy(){try{await navigator.clipboard.writeText(secret.value);ElMessage.success('已复制 Token');}catch{ElMessage.info('请选择并复制 Token');}}
function status(token:Token){return token.revoked_at?'已停用':new Date(token.expires_at).getTime()<=Date.now()?'已过期':'有效';}
</script>
<template>
  <section class="panel open-platform" aria-label="开放平台">
    <div class="section-head"><h3>开放平台</h3><el-button @click="run(load)">刷新 Token 列表</el-button></div>
    <p class="hint">Token 使用你的当前项目和任务权限。只读 Token 可查询和下载附件，读写 Token 还可创建、修改和上传附件；账号停用或权限收回后立即按最新权限生效。</p>
    <el-form label-position="top" class="token-form" @submit.prevent="create">
      <el-form-item label="Token 名称"><el-input v-model="name" maxlength="80" placeholder="例如：开发协作工具" aria-label="Token 名称"/></el-form-item>
      <el-form-item label="访问范围"><el-select v-model="access" aria-label="Token 访问范围"><el-option label="只读" value="read"/><el-option label="读写" value="write"/></el-select></el-form-item>
      <el-form-item label="有效天数"><el-input-number v-model="days" :min="1" :max="365" aria-label="Token 有效天数"/></el-form-item>
      <el-button type="primary" native-type="submit" :loading="busy" :disabled="!name.trim()">创建 Token</el-button>
    </el-form>
    <el-table :data="tokens" empty-text="暂无 Token">
      <el-table-column prop="name" label="名称" min-width="140"/><el-table-column label="标识" min-width="140"><template #default="{row}"><code>{{row.prefix}}…</code></template></el-table-column>
      <el-table-column label="范围" width="80"><template #default="{row}">{{row.access==='write'?'读写':'只读'}}</template></el-table-column>
      <el-table-column label="到期时间" min-width="150"><template #default="{row}">{{formatDate(row.expires_at)}}</template></el-table-column>
      <el-table-column label="最近使用" min-width="150"><template #default="{row}">{{formatDate(row.last_used_at)}}</template></el-table-column>
      <el-table-column label="状态" width="90"><template #default="{row}">{{status(row as Token)}}</template></el-table-column>
      <el-table-column label="操作" width="90"><template #default="{row}"><el-button link :disabled="!!row.revoked_at" :loading="revoking===row.id" :aria-label="'停用Token：'+row.name" @click="revoke(row as Token)">停用</el-button></template></el-table-column>
    </el-table>
    <details class="api-guide"><summary>API 使用说明</summary>
      <p>统一入口：<code>POST {{endpoint}}</code>。请求头：<code>Authorization: Bearer &lt;你的Token&gt;</code>、<code>X-PMS-Request: 1</code>、<code>Content-Type: application/json</code>。</p>
      <p>按项目、任务类型和属性名称精确查询：</p><pre>{{example}}</pre>
      <p>返回任务包含 <code>id</code>、<code>_version</code>、原始 <code>fields</code>、按属性名称展示的 <code>attributes</code> 和 <code>attachments</code>。分页使用 <code>offset</code> 与 <code>limit</code>（最多100）。同名项目请使用 <code>project_id</code>。</p>
      <p>读取单项：<code>{"action":"tasks.get","task_id":"任务ID"}</code>。也可用 <code>project</code> 与 <code>number</code> 定位任务。</p>
      <p>修改任务：<code>{"action":"tasks.update","task_id":"任务ID","_version":当前版本,"changes":{"状态":"处理中","完成情况":"处理记录"}}</code>。原生属性可用中文名或字段键，自定义属性可直接用名称；重名属性用字段键。版本冲突返回409，需重新查询后处理。</p>
      <p>创建任务：<code>{"action":"tasks.create","project":"项目名称","type":"任务类型名称","changes":{"任务标题":"新任务"}}</code>。</p>
      <p>项目操作：<code>projects.query</code> 查询可访问项目；<code>projects.create</code> 通过 <code>changes</code> 创建项目；<code>projects.update</code> 用 <code>project_id</code>、<code>_version</code> 和 <code>changes</code> 修改基本资料和项目属性，需项目管理权限。</p>
      <p>上传附件使用同一入口的 <code>multipart/form-data</code>：<code>payload</code> 为 <code>{"action":"attachments.upload","task_id":"任务ID"}</code>，<code>file</code> 为文件（最大50MB）。下载：<code>{"action":"attachments.download","attachment_id":"附件ID"}</code>，直接返回文件。删除为可恢复删除：<code>{"action":"attachments.delete","attachment_id":"附件ID","_version":任务当前版本}</code>。所有文件操作仍检查任务权限。</p>
      <p>富文本图片：同一入口使用 <code>multipart/form-data</code>，<code>payload</code> 为 <code>{"action":"images.upload","task_id":"任务ID"}</code>，<code>file</code> 为 PNG/JPEG/GIF/WebP 图片（最大5MB、四千万像素）。返回 <code>id</code> 和 <code>url</code>，图片直接绑定任务，不加入附件列表。重新读取最新任务版本后，用 <code>tasks.update</code> 在“完成情况”等富文本属性中追加 <code>&lt;img src="返回的url" alt="验收截图"&gt;</code>，保留原内容。API 下载使用 <code>{"action":"images.download","image_id":"图片ID"}</code>；网页图片由当前登录用户权限控制，不要在 URL 中放 Token。</p>
      <p>Token 仅创建时显示完整值，列表只显示标识；使用 HTTPS，放在请求头中，不放入 URL。遗失后停用并重新创建。</p>
    </details>
    <el-dialog v-model="secretOpen" title="Token 已创建" width="min(620px,92vw)" @closed="secret=''">
      <p>请立即复制并妥善保存，关闭后无法再次查看完整 Token。</p><el-input :model-value="secret" type="password" show-password readonly aria-label="新建的 Token"/>
      <template #footer><el-button @click="copy">复制 Token</el-button><el-button type="primary" @click="secretOpen=false">已保存，关闭</el-button></template>
    </el-dialog>
  </section>
</template>
<style scoped>
.token-form{display:grid;grid-template-columns:minmax(180px,1fr) 160px 160px auto;gap:12px;align-items:end;margin:16px 0}
.token-form .el-form-item{margin-bottom:0}.api-guide{margin-top:16px;line-height:1.6}.api-guide summary{cursor:pointer}.api-guide pre{overflow:auto;padding:12px;background:var(--el-fill-color-light);border-radius:4px}.api-guide code{overflow-wrap:anywhere}
@media(max-width:900px){.token-form{grid-template-columns:1fr 1fr}}
</style>
