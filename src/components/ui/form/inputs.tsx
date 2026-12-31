"use client";

import { forwardRef } from "react";
import { useFieldAria } from "./field";

/**
 * Native-first inputs : the platform's controls are the best mobile
 * UX. All pick up id/aria wiring from the surrounding <Field>.
 */
export const inputBase =
  "min-h-control w-full rounded-md border border-line bg-surface px-2.5 text-sm text-ink " +
  "aria-invalid:border-danger";

/**
 * Prose fields are spell-checked in the page language (checklist row 42; lang
 * comes from <html>). Usernames, codes and identifiers opt out with
 * spellCheck={false}; browsers never check password, email or number inputs.
 */
/** A caller's own width or minimum height replaces the base one rather than losing to it. */
export function fieldClass(base: string, className?: string): string {
  if (!className) return base;
  let own = base;
  if (/(^|\s)w-/.test(className)) own = own.replace(/(^|\s)w-full(?=\s|$)/, "$1");
  if (/(^|\s)min-h-/.test(className)) own = own.replace(/(^|\s)min-h-control(?=\s|$)/, "$1");
  return `${own} ${className}`;
}

const SPELLCHECKED_TYPES = new Set([undefined, "text", "search"]);

export const Input = forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(
  function Input({ className, spellCheck, ...props }, ref) {
    const aria = useFieldAria();
    return (
      <input
        ref={ref}
        className={fieldClass(inputBase, className)}
        spellCheck={spellCheck ?? (SPELLCHECKED_TYPES.has(props.type) ? true : undefined)}
        {...aria}
        {...props}
      />
    );
  },
);

export const Textarea = forwardRef<
  HTMLTextAreaElement,
  React.TextareaHTMLAttributes<HTMLTextAreaElement>
>(function Textarea({ className, spellCheck = true, ...props }, ref) {
  const aria = useFieldAria();
  return (
    <textarea
      ref={ref}
      rows={props.rows ?? 4}
      spellCheck={spellCheck}
      className={fieldClass(
        "w-full rounded-md border border-line bg-surface px-2.5 py-1.5 text-sm text-ink aria-invalid:border-danger",
        className,
      )}
      {...aria}
      {...props}
    />
  );
});

export const Select = forwardRef<HTMLSelectElement, React.SelectHTMLAttributes<HTMLSelectElement>>(
  function Select({ className, children, ...props }, ref) {
    const aria = useFieldAria();
    return (
      <select ref={ref} className={fieldClass(inputBase, className)} {...aria} {...props}>
        {children}
      </select>
    );
  },
);

/** Native date input: OS picker on mobile, typed entry on desktop. */
export const DatePicker = forwardRef<
  HTMLInputElement,
  Omit<React.InputHTMLAttributes<HTMLInputElement>, "type">
>(function DatePicker(props, ref) {
  return <Input ref={ref} type="date" {...props} />;
});

export interface SwitchProps extends Omit<
  React.InputHTMLAttributes<HTMLInputElement>,
  "type" | "role"
> {
  label: string;
}

/** Native checkbox styled as a switch; announced as a switch. */
export const Switch = forwardRef<HTMLInputElement, SwitchProps>(function Switch(
  { label, className, ...props },
  ref,
) {
  return (
    <label
      className={`flex min-h-control cursor-pointer items-center justify-between gap-3 ${className ?? ""}`}
    >
      <span className="min-w-0 break-words text-sm text-ink">{label}</span>
      <span className="relative inline-flex shrink-0">
        {/* Transparent over the track, so the native input itself takes the click. */}
        <input
          ref={ref}
          type="checkbox"
          role="switch"
          className="peer absolute inset-0 z-10 m-0 cursor-pointer appearance-none opacity-0"
          {...props}
        />
        <span
          aria-hidden="true"
          className="block h-6 w-10 rounded-full bg-ink-faint transition-colors duration-(--duration-fast) peer-checked:bg-accent peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-focus"
        />
        <span
          aria-hidden="true"
          className="absolute top-0.5 left-0.5 size-5 rounded-full bg-surface transition-transform duration-(--duration-fast) peer-checked:translate-x-4"
        />
      </span>
    </label>
  );
});
