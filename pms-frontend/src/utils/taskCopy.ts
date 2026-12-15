import type {Task} from '../types';

// Copy editable business values only. Identity, history and task relationships
// belong to the original task and must never reach the create request.
export function taskCopyDefaults(task:Task):Partial<Task>{
  const suffix='（副本）';
  return JSON.parse(JSON.stringify({
    title:Array.from(task.title).slice(0,300-suffix.length).join('')+suffix,
    type_id:task.type_id,
    description:task.description,
    owner:task.owner,
    participants:task.participants,
    // The create form sends strings; storage derives date-only flags from
    // YYYY-MM-DD, so normalize flagged values before opening the editor.
    start:task.start_date_only && task.start ? task.start.slice(0,10) : task.start,
    due:task.due_date_only && task.due ? task.due.slice(0,10) : task.due,
    start_date_only:task.start_date_only,
    due_date_only:task.due_date_only,
    priority:task.priority,
    line_ids:task.line_ids||[],
    tags:task.tags||[],
    iteration:task.iteration,
    duration:task.duration,
    duration_unit:task.duration_unit,
    is_milestone:task.is_milestone||false,
    fields:task.fields,
    access_mode:task.access_mode,
    allowed_roles:task.allowed_roles,
  }));
}
