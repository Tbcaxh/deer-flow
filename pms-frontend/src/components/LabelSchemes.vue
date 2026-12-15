<script setup lang="ts">
import ColorPalette from './ColorPalette.vue';
import {ref,onMounted} from 'vue';
import {api,run} from '../api';
import type {LabelScheme} from '../types';
import {clone} from '../store';
const rows=ref<LabelScheme[]>([]),open=ref(false),form=ref<Partial<LabelScheme>>({});
async function load(){rows.value=await api('/label-schemes')}
onMounted(()=>run(load));
function edit(row?:LabelScheme){form.value=row?clone(row):{name:'',labels:[{name:'',color:'#547cdf'}]};open.value=true}
async function save(){await run(async()=>{await api('/label-schemes'+(form.value.id?'/'+form.value.id:''),form.value.id?'PATCH':'POST',form.value);open.value=false;await load()},'标签方案已保存')}
</script>
<template><section class="label-schemes"><div class="section-head"><h2>标签方案</h2><el-button type="primary" @click="edit()">＋ 创建标签方案</el-button></div><p class="hint">维护方案名称、标签及颜色；在项目设置中为各任务类型选择方案。</p><el-table :data="rows"><el-table-column prop="name" label="方案名称"/><el-table-column label="标签"><template #default="{row}"><el-tag v-for="label in row.labels" :key="label.name" :style="{color:label.color,borderColor:label.color,margin:'2px 6px 2px 0'}">{{label.name}}</el-tag></template></el-table-column><el-table-column label="操作" width="100"><template #default="{row}"><el-button link type="primary" @click="edit(row as LabelScheme)">编辑</el-button></template></el-table-column></el-table><el-dialog v-model="open" title="标签方案" width="600"><el-form label-position="top"><el-form-item label="方案名称" required><el-input v-model="form.name" maxlength="100"/></el-form-item><div v-for="(label,index) in form.labels" :key="index" class="label-scheme-row"><ColorPalette v-model="label.color" label="标签颜色"/><el-input v-model="label.name" placeholder="标签名称" maxlength="40"/><el-button text type="danger" aria-label="删除标签" @click="form.labels?.splice(index,1)">×</el-button></div><el-button @click="form.labels?.push({name:'',color:'#547cdf'})">＋ 添加标签</el-button></el-form><template #footer><el-button @click="open=false">取消</el-button><el-button type="primary" @click="save">保存</el-button></template></el-dialog></section></template>
