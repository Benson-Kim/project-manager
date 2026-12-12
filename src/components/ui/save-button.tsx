"use client";

import { Button, type ButtonProps } from "./button";

/**
 * The Save of a form that edits something already saved. It is the page's main action only
 * while there is something to save: with nothing changed it steps back to a plain, unavailable
 * button, so a filled button always means "your changes are waiting" (STANDARDS §5.4).
 */
export function SaveButton({
  dirty,
  disabled,
  ...rest
}: Omit<ButtonProps, "variant"> & { dirty: boolean }) {
  return (
    <Button
      {...rest}
      type={rest.type ?? "button"}
      variant={dirty ? "primary" : "secondary"}
      disabled={disabled || !dirty}
    />
  );
}
