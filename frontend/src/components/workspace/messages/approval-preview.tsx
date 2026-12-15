import { z } from "zod";

const previewSchema = z.object({
  title: z.string().min(1),
  confirm: z.string().min(1),
  fields: z.array(
    z.object({
      argument: z.string(),
      label: z.string(),
      override: z.string().optional(),
      empty: z.string().optional(),
      wide: z.boolean().optional(),
    }),
  ),
  changes: z.string().optional(),
  note: z.string().optional(),
});

export function readApprovalPreview(value: unknown) {
  const preview = previewSchema.safeParse(value);
  return preview.success ? preview.data : undefined;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function ApprovalPreview({
  preview,
  args,
}: {
  preview: z.infer<typeof previewSchema>;
  args: Record<string, unknown>;
}) {
  const changes = asRecord(
    preview.changes && Object.hasOwn(args, preview.changes)
      ? args[preview.changes]
      : undefined,
  );
  const usedChanges = new Set<string>();
  const fields = preview.fields.map((field) => {
    const override = field.override;
    if (override && Object.hasOwn(changes, override)) {
      usedChanges.add(override);
      return { ...field, value: changes[override], empty: undefined };
    }
    return {
      ...field,
      value: Object.hasOwn(args, field.argument)
        ? args[field.argument]
        : undefined,
    };
  });

  return (
    <div className="bg-background mt-2 space-y-3 rounded-md border p-3">
      {preview.note && (
        <p className="text-muted-foreground text-sm">{preview.note}</p>
      )}
      <dl className="grid grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2">
        {fields.map(({ argument, ...field }) => (
          <PreviewField key={argument} {...field} />
        ))}
        {Object.entries(changes)
          .filter(([label]) => !usedChanges.has(label))
          .map(([label, value]) => (
            <PreviewField
              key={`change:${label}`}
              label={label}
              value={value}
              wide
            />
          ))}
      </dl>
    </div>
  );
}

function PreviewField({
  label,
  value,
  empty,
  wide,
}: {
  label: string;
  value: unknown;
  empty?: string;
  wide?: boolean;
}) {
  const text =
    value === undefined || value === null || value === ""
      ? (empty ?? (JSON.stringify(value) || "—"))
      : typeof value === "string"
        ? value
        : JSON.stringify(value, null, 2);
  return (
    <div className={wide ? "min-w-0 sm:col-span-2" : "min-w-0"}>
      <dt className="text-muted-foreground text-sm break-words">{label}</dt>
      <dd className="bg-muted/40 mt-1 max-h-48 overflow-auto rounded-md border px-3 py-2 text-sm break-words whitespace-pre-wrap">
        {text}
      </dd>
    </div>
  );
}
