/** Returns the first field validation message from a failed ActionResult, falling back to the top-level message. */
export function firstError(error: {
  message: string;
  fieldErrors?: Record<string, string[]>;
}): string {
  return (error.fieldErrors && Object.values(error.fieldErrors).flat()[0]) || error.message;
}
