"use client";

import { visibility as visibilityMessages } from "@/lib/messages/projects";
import { allowedVisibilityScopes, type VisibilityScope } from "@/lib/visibility";

const SELECT_CLS =
  "min-h-control w-full rounded-md border border-line bg-surface px-2.5 text-sm text-ink focus:border-accent focus:outline-none disabled:cursor-not-allowed disabled:opacity-60";

/**
 * Shared Internal / Shared visibility selector for project items.
 * External project members only see the Shared option.
 */
export function VisibilitySelect({
  id,
  name = "visibilityScope",
  value,
  defaultValue = "Shared",
  onChange,
  isExternal = false,
  disabled = false,
  ariaLabel,
  className = SELECT_CLS,
  testId,
}: {
  id?: string;
  name?: string;
  value?: VisibilityScope;
  defaultValue?: VisibilityScope;
  onChange?: (value: VisibilityScope) => void;
  isExternal?: boolean;
  disabled?: boolean;
  ariaLabel?: string;
  className?: string;
  testId?: string;
}) {
  const options = allowedVisibilityScopes(isExternal);
  const labels: Record<VisibilityScope, string> = {
    Shared: visibilityMessages.shared,
    Internal: visibilityMessages.internal,
  };
  const safeValue = value !== undefined && !options.includes(value) ? "Shared" : value;
  const safeDefault = !options.includes(defaultValue) ? "Shared" : defaultValue;

  return (
    <select
      id={id}
      name={name}
      aria-label={ariaLabel ?? visibilityMessages.label}
      data-testid={testId}
      disabled={disabled}
      {...(safeValue !== undefined ? { value: safeValue } : { defaultValue: safeDefault })}
      onChange={onChange ? (e) => onChange(e.target.value as VisibilityScope) : undefined}
      className={className}
    >
      {options.map((scope) => (
        <option key={scope} value={scope}>
          {labels[scope]}
        </option>
      ))}
    </select>
  );
}
