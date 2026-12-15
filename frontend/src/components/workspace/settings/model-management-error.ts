import { GatewayApiError } from "@/core/api/errors";

/**
 * One localized message for any model-management failure.
 *
 * A 409 is a stale revision (someone else saved first); 422 carries the
 * server's "this key or capability set is invalid" code. Anything else stays a
 * generic failure so an upstream body never reaches the dialog.
 */
export function modelManagementError(
  error: unknown,
  text: {
    failed: string;
    revisionConflict: string;
    keyOrCapabilities: string;
    invalidModel: string;
  },
) {
  if (error instanceof GatewayApiError) {
    if (error.status === 409) return text.revisionConflict;
    if (error.code === "model_key_or_capabilities")
      return text.keyOrCapabilities;
    if (error.status === 422) return text.invalidModel;
    return text.failed;
  }
  return error instanceof Error ? error.message : text.failed;
}
