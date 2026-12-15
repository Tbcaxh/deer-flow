export type Role = string;
export interface User {
  id: string;
  username: string;
  name: string;
  role: Role;
  roles?: Role[];
  permissions?: string[];
  active: number;
  allowed: number;
  ding_id: string | null;
  department: string;
  department_name?:string;
  department_names?:string[];
  pms_department_id?: string | null;
  pms_department_name?: string | null;
  avatar_url?: string | null;
  directory_status?:string;
  preferences?: string[];
}
export type FieldValue = string | number | boolean | null | FieldRow[];
export interface FieldRow {
  [key: string]: FieldValue;
}
export interface FieldDef {
  attribute_id?: string | null;
  data_source_id?: string | null;
  label_aliases?: Record<string,string>;
  key: string;
  name: string;
  type:
    | "text"
    | "richtext"
    | "integer"
    | "decimal"
    | "percent"
    | "date"
    | "datetime"
    | "checkbox"
    | "select"
    | "table";
  required?: boolean;
  layout_columns?: number | null;
  options?: string[];
  columns?: FieldDef[];
}
export interface TaskState {
  color?: string;
  reject_status_ids?: string[];
  id: string;
  name: string;
  category: string;
}
export interface TaskFormLayoutItem {key:string;columns:number}
export interface TaskFormConfig {visible:string[];detail_visible?:string[];required:string[];layout?:TaskFormLayoutItem[]}
export interface TaskType {
  priority_mode_id?:string|null;
  detail_fields?:string[]|null;
  category?:string;
  form_templates?:{id:string;name:string;config:TaskFormConfig|null}[]|null;
  active_form_template?:string|null;
  creation_form?: TaskFormConfig|null;
  related_type_ids?: string[];
  relation_definitions?: {id:string;name:string;target_type_id:string}[];
  icon?: string;
  icon_color?: string;
  id: string;
  name: string;
  project_id: string | null;
  created_by?: string;
  description?: string;
  fields: FieldDef[];
  states: TaskState[];
  duration?: number;
  duration_unit?: "days" | "hours";
  _version: number;
}
export interface TaskPermission {view:boolean;edit:boolean;edit_scope?:'all'|'related'|'created';scope:'all'|'related'|'created'|'filtered';filter?:import('../components/RoleFilterGroup.vue').Group}
export interface ProjectRole {
  catalog_id?:string;
  default_permission?:TaskPermission;
  task_permissions?:Record<string,TaskPermission>;
  name: string;
  view_all: boolean;
  edit_related: boolean;
}
export interface LabelScheme {id:string;name:string;labels:{name:string;color:string}[];_version:number}
export interface Project {
  archived_at?: string | null;
  can_manage_admins?:boolean;
  creatable_type_ids?:string[];
  disabled_task_type_ids?:string[]|null;
  task_type_ids?: string[] | null;
  label_schemes?: Record<string,LabelScheme>;
  lines?: {id:string;name:string;milestone_ids:string[]}[];
  cover_id?: string | null;
  iteration_details?: import("../utils/iterations").Iteration[];
  components?: string[] | null;
  component_configs?: Record<
    string,
    { kind: string; name: string; type_ids: string[] | null; cards?: string[]; card_widths?: Record<string,"full"|"half">; layout_version?:number }
  > | null;
  id: string;
  name: string;
  description: string;
  owner: string;
  created_by: string;
  created_at: string;
  start: string;
  end: string;
  status: "normal" | "risk" | "critical";
  status_description: string;
  visibility: "related" | "read_all";
  roles: Record<string, ProjectRole>;
  members: Record<string, string[]>;
  field_defs: FieldDef[];
  fields: FieldRow;
  notify_events: string[];
  notify_personal_events: string[];
  ding_chat_id: string;
  iterations: string[];
  can_manage: boolean;
  task_count: number;
  done_count: number;
  tasks: Task[];
  types: TaskType[];
  _version: number;
}
export interface Task {
  likes?: {count:number;liked:boolean};
  number?:number;
  archived_at?:string|null;
  archived_by?:string|null;
  is_milestone?: boolean;
  line_ids?: string[];
  updated_by?: string | null;
  parent_id?: string | null;
  parent_task?: { id: string; title: string; number?: number } | null;
  children?: Task[];
  schedule_demo?: number;
  tags?: string[];
  id: string;
  project_id: string;
  title: string;
  type_id: string;
  created_by: string;
  created_at: string;
  updated_at: string;
  owner: string;
  participants: string[];
  start: string;
  due: string;
  description: string;
  status: string;
  priority: string;
  iteration: string;
  duration: number;
  duration_unit: "days" | "hours";
  dependencies: string[];
  access_mode: "inherit" | "restricted" | "private";
  allowed_roles: string[];
  fields: FieldRow;
  completed_at: string | null;
  actual_started_at?: string | null;
  start_date_only?: number | boolean;
  due_date_only?: number | boolean;
  can_edit: boolean;
  can_delete?: boolean;
  comments: Comment[];
  attachments: Attachment[];
  deleted_attachments?: Attachment[];
  _version: number;
}
export interface Comment {
  mentions?: string[];
  reply_to_id?:string|null;
  reply_to?:{id:string;author:string;excerpt:string;deleted:boolean}|null;
  can_delete?:boolean;
  id: string;
  task_id: string;
  author: string;
  text: string;
  created_at: string;
}
export interface Attachment {
  id: string;
  name: string;
  size: number;
  created_at: string;
}
export interface TemplatePayload {
  project: Pick<
    Project,
    | "description"
    | "roles"
    | "visibility"
    | "field_defs"
    | "fields"
    | "iterations"
  >;
  types: TaskType[];
  tasks: Task[];
}
export interface Template {
  updated_at?: string|null;
  id: string;
  name: string;
  payload: TemplatePayload;
  created_at: string;
}
export interface Approval {
  id: string;
  kind: "type" | "project";
  name: string;
  applicant: string;
  created_at: string;
  status: string;
  reason: string;
  payload?: TemplatePayload | TaskType;
}
export interface Notice {
  id: string;
  project_id: string;
  task_id: string | null;
  title: string;
  type: string;
  read: boolean;
  created_at: string;
  actor_name?: string | null;
}
export interface Calendar {
  official_holidays?: string[];
  official_workdays?: string[];
  weekdays: number[];
  intervals: string[][];
  holidays: string[];
  workdays: string[];
}
export interface Settings {
  holiday_sync?: {
    enabled?: boolean;
    last_success?: string;
    last_error?: string;
    next_refresh?: string;
    pending_years?: number[];
    years?: Record<
      string,
      {
        days: { date: string; name: string; isOffDay: boolean }[];
        papers: string[];
      }
    >;
  };
  login_policy: string;
  calendar: Calendar;
  sync_minutes: number;
  state_categories: Record<string, string>;
  ding_configured: boolean;
  integration: Record<string, string | number>;
}
export interface Outbox {
  id: string;
  title: string;
  chat_id: string | null;
  status: string;
  created_at: string;
  error?: string;
  result?: Record<string, unknown>;
}
