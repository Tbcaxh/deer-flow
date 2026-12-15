import { ElMessage } from "element-plus";

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

const REQUEST_TIMEOUT = 30000;
let unauthorizedHandler: (() => void) | null = null;

export function setUnauthorizedHandler(handler: () => void) {
  unauthorizedHandler = handler;
}

export async function api<T>(
  path: string,
  method = "GET",
  body?: unknown,
): Promise<T> {
  const headers: Record<string, string> = { "X-PMS-Request": "1" };
  const controller = new AbortController();
  const timeout = method === "GET" ? setTimeout(() => controller.abort(), REQUEST_TIMEOUT) : undefined;
  const options: RequestInit = {
    method,
    headers,
    credentials: "same-origin",
    signal: controller.signal,
  };
  if (body instanceof FormData) options.body = body;
  else if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    options.body = JSON.stringify(body);
  }
  let response: Response;
  let result;
  try {
    response = await fetch("/api" + path, options);
    result = await response.json().catch((error) => {
      if (controller.signal.aborted) throw error;
      return { detail: "服务器响应异常" };
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError")
      throw new ApiError(408, "请求超时，请重试");
    throw new ApiError(0, "网络连接失败");
  } finally {
    clearTimeout(timeout);
  }
  if (!response.ok) {
    const message =
      typeof result.detail === "string" ? result.detail : "请求内容无效";
    if (
      response.status === 401 &&
      path !== "/me" &&
      !path.includes("login") &&
      unauthorizedHandler
    )
      unauthorizedHandler();
    throw new ApiError(response.status, message);
  }
  return result as T;
}

export async function run(action: () => Promise<unknown>, success?: string) {
  try {
    await action();
    if (success) ElMessage.success(success);
  } catch (err) {
    ElMessage.error(err instanceof Error ? err.message : "操作失败");
  }
}
