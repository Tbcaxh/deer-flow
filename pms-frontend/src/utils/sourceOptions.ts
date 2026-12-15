import type {FieldDef} from '../types';

type SourceField=Pick<FieldDef,'type'|'data_source_id'|'options'|'label_aliases'>|undefined;

/** Resolve an old label only within the exact bound field, never by field name. */
export function sourceOptionValue(field:SourceField,value:unknown):unknown {
  if(field?.type!=='select'||!field.data_source_id||typeof value!=='string')return value;
  const aliases=field.label_aliases;
  if(!aliases||!Object.hasOwn(aliases,value))return value;
  const current=aliases[value];
  return typeof current==='string'&&field.options?.includes(current)?current:value;
}

/** Multi-choice filters resolve whole tokens. Partial “contains” text stays untouched. */
export function sourceConditionValue(field:SourceField,operator:string,value:string):string {
  if(field?.type!=='select'||!field.data_source_id)return value;
  if(['empty','filled'].includes(operator))return value;
  if(['in','notin'].includes(operator))return value.split(/[、,，;\n]/).map(token=>String(sourceOptionValue(field,token.trim()))).filter(Boolean).join('、');
  return String(sourceOptionValue(field,value));
}

/** A shared filter shows a renamed label only when every participating field agrees. */
export function sharedSourceConditionValue(fields:SourceField[],operator:string,value:string):string {
  const resolved=fields.map(field=>sourceConditionValue(field,operator,value));
  return resolved.length&&resolved.every(label=>label===resolved[0])?resolved[0]:value;
}
