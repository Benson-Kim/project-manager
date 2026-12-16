"use client";

const contain = (event: React.SyntheticEvent) => event.stopPropagation();

/**
 * For a dialog opened from a control inside a form. A dialog is drawn elsewhere on the page, but
 * React still hands its events to the form that opened it: without this, saving the dialog would
 * submit that form too, and leaving a field would check it.
 */
export function OwnEvents({ children }: { children: React.ReactNode }) {
  return (
    <span
      className="contents"
      onSubmit={contain}
      onChange={contain}
      onInput={contain}
      onFocus={contain}
      onBlur={contain}
      onClick={contain}
      onKeyDown={contain}
    >
      {children}
    </span>
  );
}
