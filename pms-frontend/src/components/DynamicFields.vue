<script setup lang="ts">
import { ref, inject, nextTick } from "vue";
import {ElMessage} from "element-plus";
import { clone } from "../store";
import type { FieldDef, FieldRow, FieldValue } from "../types";
import ValueInput from "./ValueInput.vue";
import {richTextContext} from '../utils/richtext';
const media=inject(richTextContext,undefined);
import {inlineEditingKey,focusField} from '../utils/inlineEditing';
const inline=inject(inlineEditingKey,undefined);
const props = defineProps<{
  definitions: FieldDef[];
  modelValue: FieldRow;
  disabled?: boolean;
  inlineEdit?: boolean;
  saveField?:(key:string,value:unknown)=>Promise<void>;
}>();
const emit = defineEmits<{ (e: "update:modelValue", value: FieldRow): void }>();
function set(key: string, value: FieldValue) {
  emit("update:modelValue", { ...props.modelValue, [key]: value });
}
function rows(key: string): FieldRow[] {
  const v = props.modelValue[key];
  return Array.isArray(v) ? v : [];
}
function setCell(
  key: string,
  index: number,
  column: string,
  value: FieldValue,
) {
  const copy = clone(rows(key));
  copy[index][column] = value;
  set(key, copy);
}
const editing=ref(''),busy=ref(false);let before:FieldValue;
function isDisabled(key:string){return !!props.disabled && (editing.value!==key || busy.value);}
async function start(key:string,event:MouseEvent){if(!props.inlineEdit || !props.disabled || editing.value===key)return;const element=event.currentTarget as HTMLElement;const begin=async()=>{before=props.modelValue[key]===undefined?null:clone(props.modelValue[key]);editing.value=key;await nextTick();await focusField(element);};if(inline)await inline.activate({element,save,cancel},begin);else await begin();}
function cancel(){if(busy.value)return;set(editing.value,before);editing.value='';inline?.release();}
async function save(explicit=false){if(!editing.value)return true;if(busy.value || !props.saveField || media?.uploads.value)return false;const key=editing.value,value=props.modelValue[key];if(JSON.stringify(value ?? null)===JSON.stringify(before)){editing.value='';inline?.release();return true;}if(props.definitions.find(f=>f.key===key)?.type==='richtext' && !explicit)return false;busy.value=true;try{await props.saveField(key,value);editing.value='';inline?.release();return true;}catch(error){ElMessage.error(error instanceof Error?error.message:'保存失败');return false;}finally{busy.value=false;}}
async function choiceChanged(key:string){if(editing.value!==key || !props.inlineEdit || !props.disabled)return;await nextTick();if(inline)await inline.commit();else await save();}
</script>
<template>
  <div class="dynamic-fields-grid">
    <el-form-item
      v-for="f in definitions.filter((f) => f.key !== 'wt_source')"
      :key="f.key"
      :label="f.name"
      :class="{'inline-custom-field':inlineEdit && disabled,'inline-custom-active':editing===f.key}"
      @click="start(f.key,$event)"
      :required="f.required"
      :style="{
        gridColumn:
          'span ' +
          12 /
            (f.layout_columns ||
              (['table', 'richtext'].includes(f.type) ? 1 : 2)),
      }"
      ><template #label><span>{{f.name}}</span></template><template v-if="f.type === 'table'"
        ><el-table :data="rows(f.key)" border
          ><el-table-column
            v-for="col in f.columns"
            :key="col.key"
            :label="(col.required ? '* ' : '') + col.name"
            min-width="160"
            ><template #default="{ row, $index }"
              ><ValueInput
                :field="col"
                :model-value="row[col.key]"
                :disabled="isDisabled(f.key)"
                image-preview
                @update:model-value="
                  (v) => setCell(f.key, $index, col.key, v)
                " /></template></el-table-column
          ><el-table-column v-if="!isDisabled(f.key)" width="75"
            ><template #default="{ $index }"
              ><el-button
                link
                type="danger"
                @click="
                  set(
                    f.key,
                    rows(f.key).filter((_, i) => i !== $index),
                  )
                "
                >删除</el-button
              ></template
            ></el-table-column
          ></el-table
        ><el-button
          v-if="!isDisabled(f.key)"
          style="margin-top: 10px"
          @click="set(f.key, [...rows(f.key), {}])"
          >＋ 添加检查项</el-button
        ></template
      ><ValueInput
        v-else
        :field="f"
        :model-value="modelValue[f.key]"
        :disabled="isDisabled(f.key)"
        image-preview
        @update:model-value="(v) => set(f.key, v)"
        @change="choiceChanged(f.key)"
    /><div v-if="disabled && editing===f.key && f.type==='richtext'" class="inline-custom-actions" @click.stop><el-button type="primary" :loading="busy" :disabled="!!media?.uploads.value" @click="save(true)">保存</el-button><el-button :disabled="busy" @click="cancel">取消</el-button></div></el-form-item>
  </div>
</template>

<style scoped>
.inline-custom-field {padding:6px;margin:-6px;border:1px solid transparent;border-radius:5px;cursor:pointer;}.inline-custom-field:hover {border-color:var(--el-border-color);}.inline-custom-pencil {opacity:0;background:transparent;border:0;color:var(--el-color-primary);cursor:pointer;margin-left:8px;font-size:16px;}.inline-custom-field:hover .inline-custom-pencil,.inline-custom-pencil:focus-visible{opacity:1;}.inline-custom-actions{width:100%;display:flex;gap:6px;margin-top:8px;}.inline-custom-actions .el-button{margin:0;}
.inline-custom-field:not(.inline-custom-active) :deep(.is-disabled){pointer-events:none;}
.inline-custom-field:not(.inline-custom-active) :deep(.el-input__wrapper),.inline-custom-field:not(.inline-custom-active) :deep(.el-select__wrapper){box-shadow:none;background:transparent;}
.inline-custom-field:not(.inline-custom-active) :deep(input){-webkit-text-fill-color:var(--el-text-color-primary);cursor:pointer;}
</style>

<style scoped>
.inline-custom-field,.inline-custom-field:hover,.inline-custom-active{border-color:transparent!important;background:transparent!important}
</style>
