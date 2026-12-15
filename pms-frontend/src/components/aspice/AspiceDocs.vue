<script setup lang="ts">
import { computed, nextTick, onMounted, reactive, ref, watch } from "vue";
import { ElMessage, ElMessageBox } from "element-plus";
import { Delete, Document, EditPen, Folder, FolderAdd, Plus, Upload } from "@element-plus/icons-vue";
import { aspiceApi, formatAspiceDate, type AspiceDocument, type AspiceFolder } from "../../utils/aspiceApi";

const props = defineProps<{ projectId: string; refreshKey: number }>();
const emit = defineEmits<{ openDoc: [id: string]; changed: [] }>();
const folders = ref<AspiceFolder[]>([]);
const documents = ref<AspiceDocument[]>([]);
const currentFolder = ref("");
const selectedDoc = ref("");
const loading = ref(false);
const error = ref("");
const folderDialog = ref(false);
const folderSaving = ref(false);
const folderName = ref("");
const docDialog = ref(false);
const docSaving = ref(false);
const importing = ref(false);
const fileInput = ref<HTMLInputElement>();
const docForm = reactive({ name: "", folder_id: "", content: "" });
const activeFolder = computed(() => folders.value.find(folder => folder.id === currentFolder.value));
let sequence = 0;
let docSequence = 0;
async function loadFolders() {
  const result = await aspiceApi.listFolders(props.projectId);
  folders.value = result.items;
  if (!result.items.some(folder => folder.id === currentFolder.value)) currentFolder.value = result.items[0]?.id || "";
}
async function loadDocuments() {
  if (!currentFolder.value) { documents.value = []; return; }
  const request = ++docSequence;
  const result = await aspiceApi.listDocuments(props.projectId, currentFolder.value);
  if (request === docSequence) documents.value = result.items;
}
async function loadAll() {
  if (!props.projectId) return;
  const request = ++sequence; loading.value = true; error.value = ""; selectedDoc.value = "";
  try { await loadFolders(); await loadDocuments(); }
  catch (reason) { if (request === sequence) error.value = reason instanceof Error ? reason.message : "文档库加载失败"; }
  finally { if (request === sequence) loading.value = false; }
}
async function selectFolder(id: string) {
  if (currentFolder.value === id) return;
  currentFolder.value = id; selectedDoc.value = ""; loading.value = true; error.value = "";
  try { await loadDocuments(); } catch (reason) { error.value = reason instanceof Error ? reason.message : "文件列表加载失败"; }
  finally { loading.value = false; }
}
async function createFolder() {
  const name = folderName.value.trim();
  if (!name || folderSaving.value) return;
  folderSaving.value = true;
  try {
    const folder = await aspiceApi.createFolder(props.projectId, name); folderDialog.value = false; folderName.value = "";
    await loadFolders(); currentFolder.value = folder.id; await loadDocuments(); ElMessage.success("文件夹已创建"); emit("changed");
  } catch (reason) { ElMessage.error(reason instanceof Error ? reason.message : "文件夹创建失败"); }
  finally { folderSaving.value = false; }
}
async function renameFolder() {
  const folder = activeFolder.value; if (!folder) return;
  const result = await ElMessageBox.prompt("请输入新的文件夹名称", "重命名文件夹", { inputValue: folder.name, inputValidator: value => !!value.trim() && value.trim().length <= 100 || "请输入100字以内的名称", confirmButtonText: "保存", cancelButtonText: "取消" }).catch(() => null);
  if (!result) return;
  try { await aspiceApi.renameFolder(folder.id, result.value.trim()); await loadFolders(); ElMessage.success("文件夹已重命名"); emit("changed"); }
  catch (reason) { ElMessage.error(reason instanceof Error ? reason.message : "文件夹重命名失败"); }
}
function showCreateDocument() {
  Object.assign(docForm, { name: "", folder_id: currentFolder.value, content: "" }); docDialog.value = true;
}
function extension(name: string) { return (name.match(/\.([A-Za-z0-9]+)$/)?.[1] || "DOC").toUpperCase().slice(0, 10); }
async function createDocument() {
  if (!docForm.name.trim() || !docForm.folder_id || docSaving.value) return;
  docSaving.value = true;
  try {
    const created = await aspiceApi.createDocument({ project_id: props.projectId, folder_id: docForm.folder_id, name: docForm.name.trim(), file_type: extension(docForm.name), content: docForm.content });
    docDialog.value = false; currentFolder.value = created.folder_id; await loadFolders(); await loadDocuments(); selectedDoc.value = created.id;
    ElMessage.success(`${created.name} 已创建`); emit("changed");
  } catch (reason) { ElMessage.error(reason instanceof Error ? reason.message : "文档创建失败"); }
  finally { docSaving.value = false; }
}
async function importFiles(event: Event) {
  const input = event.target as HTMLInputElement;
  const files = Array.from(input.files || []); input.value = "";
  if (!files.length || !currentFolder.value) return;
  importing.value = true; let succeeded = 0; let firstError = "";
  for (const file of files) {
    try { await aspiceApi.createDocument({ project_id: props.projectId, folder_id: currentFolder.value, name: file.name, file_type: extension(file.name) }); succeeded++; }
    catch (reason) { if (!firstError) firstError = reason instanceof Error ? reason.message : "导入失败"; }
  }
  await loadFolders(); await loadDocuments(); emit("changed"); importing.value = false;
  if (firstError) ElMessage.error(`已导入 ${succeeded} 个文件，${files.length - succeeded} 个失败：${firstError}`);
  else ElMessage.success(`已导入 ${succeeded} 个文件（仅记录文件名和类型）`);
}
async function removeSelected() {
  const doc = documents.value.find(item => item.id === selectedDoc.value); if (!doc) return;
  const confirmed = await ElMessageBox.confirm(`确定删除“${doc.name}”？此操作不可撤销。`, "删除文档", { type: "warning", confirmButtonText: "删除", cancelButtonText: "取消" }).then(() => true).catch(() => false);
  if (!confirmed) return;
  try { await aspiceApi.deleteDocument(doc.id); selectedDoc.value = ""; await loadFolders(); await loadDocuments(); ElMessage.success("文档已删除"); emit("changed"); }
  catch (reason) { ElMessage.error(reason instanceof Error ? reason.message : "文档删除失败"); }
}
function openSelected(row: AspiceDocument) { selectedDoc.value = row.id; emit("openDoc", row.id); }
function rowKeydown(event: KeyboardEvent, row: AspiceDocument) { if (event.key === "Enter") { event.preventDefault(); openSelected(row); } }
onMounted(loadAll);
watch(() => [props.projectId, props.refreshKey], loadAll);
</script>

<template>
  <div class="aspice-page">
    <div class="aspice-page-head"><div><h1><el-icon><Folder /></el-icon>原文档库</h1><p class="aspice-description">管理受控原文档、需求规格与历史资料</p></div></div>
    <el-alert v-if="error" class="aspice-load-error" :title="error" type="error" show-icon :closable="false" />
    <section class="aspice-card" style="overflow:hidden">
      <div class="aspice-toolbar"><el-button :icon="FolderAdd" @click="folderDialog=true">新建文件夹</el-button><el-button :icon="EditPen" :disabled="!activeFolder" @click="renameFolder">重命名文件夹</el-button><el-button :icon="Upload" :loading="importing" :disabled="!activeFolder" @click="fileInput?.click()">导入文件</el-button><el-button type="primary" :icon="Plus" :disabled="!folders.length" @click="showCreateDocument">新建文档</el-button><span class="aspice-spacer" /><el-button type="danger" plain :icon="Delete" :disabled="!selectedDoc" @click="removeSelected">删除选中</el-button></div>
      <div class="aspice-doc-layout" v-loading="loading">
        <aside class="aspice-folder-pane"><button v-for="folder in folders" :key="folder.id" class="aspice-folder-item" :class="{ active: folder.id === currentFolder }" @click="selectFolder(folder.id)"><el-icon><Folder /></el-icon>{{ folder.name }}<small>{{ folder.doc_count }}</small></button><div v-if="!folders.length && !loading" class="aspice-empty">暂无文件夹</div></aside>
        <div class="aspice-file-main">
          <div class="aspice-file-row header"><span>名称</span><span>类型</span><span>版本</span><span>修改日期</span></div>
          <div v-for="row in documents" :key="row.id" class="aspice-file-row" :class="{ selected: row.id === selectedDoc }" tabindex="0" @click="selectedDoc=row.id" @dblclick="openSelected(row)" @keydown="rowKeydown($event,row)"><span class="aspice-file-name"><el-icon><Document /></el-icon><span :title="row.name">{{ row.name }}</span></span><span>{{ row.file_type }}</span><span class="aspice-number">{{ row.rev }}</span><span>{{ formatAspiceDate(row.updated_at) }}</span></div>
          <div v-if="!documents.length && !loading" class="aspice-empty">此文件夹为空，点击「导入文件」或「新建文档」添加。</div>
        </div>
      </div>
    </section>
    <input ref="fileInput" type="file" multiple hidden @change="importFiles" />

    <el-dialog v-model="folderDialog" title="新建文件夹" width="min(440px,94vw)"><el-form label-position="top" @submit.prevent="createFolder"><el-form-item label="文件夹名称" required><el-input v-model="folderName" maxlength="100" placeholder="例如：04_评审记录" @keyup.enter="createFolder" /></el-form-item></el-form><template #footer><el-button @click="folderDialog=false">取消</el-button><el-button type="primary" :disabled="!folderName.trim()" :loading="folderSaving" @click="createFolder">确定</el-button></template></el-dialog>
    <el-dialog v-model="docDialog" title="新建文档" width="min(640px,94vw)" :close-on-click-modal="false"><el-form label-position="top" @submit.prevent="createDocument"><el-form-item label="文档名称" required><el-input v-model="docForm.name" maxlength="200" placeholder="例如：System_Requirements_Rev01.docx" /></el-form-item><el-form-item label="所属文件夹" required><el-select v-model="docForm.folder_id" style="width:100%"><el-option v-for="folder in folders" :key="folder.id" :label="folder.name" :value="folder.id" /></el-select></el-form-item><el-form-item label="版本说明"><el-input model-value="Rev 01（创建后自动生成）" disabled /></el-form-item><el-form-item label="正文"><el-input v-model="docForm.content" type="textarea" :rows="10" placeholder="请输入文档正文" /></el-form-item></el-form><template #footer><el-button @click="docDialog=false">取消</el-button><el-button type="primary" :disabled="!docForm.name.trim() || !docForm.folder_id" :loading="docSaving" @click="createDocument">创建</el-button></template></el-dialog>
  </div>
</template>
