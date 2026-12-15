interface CreationScope {
  types: { id: string }[];
  task_type_ids?: string[] | null;
  disabled_task_type_ids?: string[] | null;
  creatable_type_ids?: string[];
  can_manage?: boolean;
  component_configs?: Record<string, { type_ids?: string[] | null }> | null;
}

/** Restrict new-task choices while retaining complete project context for relations. */
export function taskCreationProject<T extends CreationScope>(project: T, componentId: string): T {
  const selected = project.component_configs?.[componentId]?.type_ids;
  const disabled = new Set(project.disabled_task_type_ids || []);
  const types = project.types.filter(type =>
    (selected == null || selected.includes(type.id)) &&
    (project.task_type_ids == null || project.task_type_ids.includes(type.id)) &&
    !disabled.has(type.id) &&
    (project.creatable_type_ids != null
      ? project.creatable_type_ids.includes(type.id)
      : !!project.can_manage),
  );
  return { ...project, types, creatable_type_ids: types.map(type => type.id) };
}
