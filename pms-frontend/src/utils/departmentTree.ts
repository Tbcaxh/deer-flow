export interface PmsDepartment {
  id: string;
  name: string;
  parent_id: string | null;
  position: number;
  _version: number;
  user_count?: number;
}

export interface PmsDepartmentNode extends PmsDepartment {
  label: string;
  children: PmsDepartmentNode[];
  disabled?: boolean;
}

export function buildDepartmentTree(
  rows: PmsDepartment[],
  disabled?: (id: string) => boolean,
): PmsDepartmentNode[] {
  const known = new Set(rows.map((row) => row.id));
  const children = new Map<string | null, PmsDepartment[]>();
  for (const row of rows) {
    const parent = row.parent_id && known.has(row.parent_id) ? row.parent_id : null;
    const bucket = children.get(parent) || [];
    bucket.push(row);
    children.set(parent, bucket);
  }
  for (const bucket of children.values())
    bucket.sort((a, b) => a.position - b.position || a.id.localeCompare(b.id));
  const make = (row: PmsDepartment): PmsDepartmentNode => ({
    ...row,
    label: row.name,
    disabled: disabled?.(row.id) || false,
    children: (children.get(row.id) || []).map(make),
  });
  return (children.get(null) || []).map(make);
}

export function departmentDescendants(
  rows: { id: string; parent_id: string | null }[],
  id: string,
): string[] {
  const found = new Set<string>();
  const visit = (current: string) => {
    if (found.has(current)) return;
    found.add(current);
    for (const row of rows) if (row.parent_id === current && row.id !== current) visit(row.id);
  };
  visit(id);
  return [...found];
}
