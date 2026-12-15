// Element Plus clears a single select to undefined by default. JSON omits
// undefined properties, so persist an explicit null for an unassigned person.
export function userSelectionValue(value:string|string[]|null|undefined,multiple=false):string|string[]|null{
  if(multiple)return Array.isArray(value)?value:[];
  return typeof value==='string' && value!=='' ? value : null;
}
