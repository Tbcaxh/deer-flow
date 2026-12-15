export interface Iteration {
  id: string;
  name: string;
  owner?: string;
  start?: string;
  end?: string;
  status: string;
  description?: string;
  position?: number;
}
export const iterationStates: Record<string, string> = {
  planned: "未开始",
  active: "进行中",
  closed: "已完成",
};
/**
 * 多个项目的迭代候选取交集：只有全部项目都存在的迭代才能用于批量变更，
 * 否则后端会以“迭代不存在”拒绝整批提交。同名迭代保留首次出现的定义。
 */
export function sharedIterations(lists: Iteration[][]): Iteration[] {
  const unique = (list: Iteration[]) => {
    const seen = new Set<string>();
    return list.filter((row) => (seen.has(row.name) ? false : (seen.add(row.name), true)));
  };
  const [first = [], ...others] = lists.map(unique);
  if (!others.length) return suggestedIterations(first);
  return suggestedIterations(
    first.filter((row) => others.every((list) => list.some((item) => item.name === row.name))),
  );
}
export function suggestedIterations(rows: Iteration[]) {
  const time = (r: Iteration) => r.start || r.end || "9999";
  const pending = rows
    .filter((r) => r.status !== "closed")
    .sort(
      (a, b) =>
        time(a).localeCompare(time(b)) ||
        a.name.localeCompare(b.name, "zh-CN", { numeric: true }),
    );
  const closed = rows
    .filter((r) => r.status === "closed")
    .sort(
      (a, b) =>
        (b.end || b.start || "").localeCompare(a.end || a.start || "") ||
        b.name.localeCompare(a.name, "zh-CN", { numeric: true }),
    )
    .slice(0, 3);
  return [...pending, ...closed];
}
