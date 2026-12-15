import type { LabelScheme } from '../types';

export type TaskLabel = LabelScheme['labels'][number];

/** Only catalog colours are accepted; old labels keep a neutral presentation. */
export function taskLabelColor(name: string, labels: TaskLabel[] = []): string {
  const color = labels.find(label => label.name === name)?.color;
  return color && /^#[0-9a-f]{6}$/i.test(color) ? color : 'var(--el-text-color-secondary)';
}

export function taskLabelStyle(name: string, labels: TaskLabel[] = []) {
  return { '--task-label-color': taskLabelColor(name, labels) };
}
