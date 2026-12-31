import { extensionOf } from "@/lib/file-names";
import { attachments } from "@/lib/messages/projects";

export const isSvg = (name: string, type = "") =>
  extensionOf(name) === ".svg" || type.split(";")[0]!.trim().toLowerCase() === "image/svg+xml";

/** What to say when a file's type is refused; `otherwise` for anything that is not SVG. */
export const typeRefusal = (file: { name: string; type?: string }, otherwise: string) =>
  isSvg(file.name, file.type) ? attachments.errors.svgNotAllowed : otherwise;
