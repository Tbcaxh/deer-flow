// Only notification links to PMS task details may survive authentication.
export function taskLoginTarget(value: unknown): string | undefined {
  if (typeof value !== "string") return;
  if (/^\/project\/[\w-]+\?task=[\w-]+$/.test(value)) return value;
}

const storageKey = "pms.ding.task-login-target";

export function rememberDingTask(target: unknown) {
  try {
    sessionStorage.removeItem(storageKey);
    const path = taskLoginTarget(target);
    if (path) sessionStorage.setItem(storageKey, path);
  } catch {
    // Login still works when the browser blocks session storage.
  }
}

export function takeDingTask() {
  try {
    const target = sessionStorage.getItem(storageKey);
    sessionStorage.removeItem(storageKey);
    return taskLoginTarget(target);
  } catch {
    return undefined;
  }
}
