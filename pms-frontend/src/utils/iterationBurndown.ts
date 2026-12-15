import type { Task } from "../types";
import type { Iteration } from "./iterations";

function dateString(value: Date) {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
}

// Only the tasks already visible in this iteration are supplied by the caller.
export function iterationBurndown(
  iteration: Iteration | undefined,
  tasks: Task[],
  isDone: (task: Task) => boolean,
  now = new Date(),
  width = 680,
) {
  if (!iteration || !tasks.length) return null;
  const today = dateString(now);
  const createdOf = (task: Task) => task.created_at?.slice(0, 10) || "0000-00-00";
  const remaining = (day: string) => tasks.filter((task) => {
    const completed = task.completed_at?.slice(0, 10);
    // Only tasks without a completion timestamp use today's status as a fallback.
    const doneBy = completed ? completed <= day : isDone(task) && day >= today;
    return createdOf(task) <= day && !doneBy;
  }).length;
  const earliest = tasks.map(createdOf).filter(day => day !== "0000-00-00").sort()[0];
  const start = iteration.start?.slice(0, 10) || earliest || today;
  let end = iteration.end?.slice(0, 10) || "";
  if (!end || end < start) end = today > start ? today : start;
  const days: string[] = [];
  for (const day = new Date(start + "T00:00:00"), last = new Date(end + "T00:00:00"); day <= last; day.setDate(day.getDate() + 1)) {
    days.push(dateString(day));
  }
  if (!days.length) return null;
  const last = days.length - 1;
  // A one-day window has one finite point, not a zero-length divisor.
  const span = Math.max(1, last);
  const idealStart = tasks.length;
  const points = days.map((d, i) => ({
    d,
    actual: d <= today ? remaining(d) : null,
    ideal: Math.max(0, idealStart * (1 - i / span)),
  }));
  const ymax = points.reduce((max, point) => Math.max(max, point.actual ?? 0), Math.max(idealStart, 1));
  // 绘图宽度跟随容器实际宽度（组件用 ResizeObserver 传入），最窄 320 保证刻度可读。
  const W = Math.max(320, Math.round(width)), H = 230, L = 40, R = 14, T = 14, B = 26;
  const x = (i: number) => L + (W - L - R) * i / span;
  const y = (value: number) => T + (H - T - B) * (1 - value / ymax);
  const step = Math.max(1, Math.ceil(ymax / 4));
  const yTicks: number[] = [];
  for (let value = 0; value <= ymax; value += step) yTicks.push(value);
  const tickCount = Math.min(6, days.length);
  const xTicks = Array.from({ length: tickCount }, (_, k) => ({ i: Math.round(k * last / (tickCount - 1 || 1)) }));
  const actualPts: [number, number][] = points.flatMap((point, i) => point.actual == null ? [] : [[x(i), y(point.actual)] as [number, number]]);
  const path = (coordinates: [number, number][]) => coordinates.length ? "M" + coordinates.map(([px, py]) => `${px.toFixed(1)},${py.toFixed(1)}`).join("L") : "";
  const actualPath = actualPts.length > 1 ? path(actualPts) : "";
  const idealPts: [number, number][] = points.map((point, i) => [x(i), y(point.ideal)]);
  return { points, x, y, ymax, yTicks, xTicks, actualPath, idealPath: path(idealPts), idealPts, actualPts, W, H, L, R, T, B };
}
