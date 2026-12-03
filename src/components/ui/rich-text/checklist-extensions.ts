import { Node, mergeAttributes, type CommandProps } from "@tiptap/core";
import { CHECKLIST_TYPE } from "@/lib/rich-text/formats";

/**
 * A checklist (client note 2026-12-01): a bullet list whose items can be ticked
 * where they stand, in the editor and in a saved note alike.
 *
 * Stored as `<ul data-type="checklist"><li data-checked="true">…</li></ul>`:
 * attributes only, because the sanitiser keeps those and drops style and any
 * tag outside its allow-list. The box itself is drawn by `.rich-text` CSS from
 * data-checked, so nothing has to survive the round trip but the two values,
 * and a printed copy shows a ticked or empty box the same way.
 */

const isChecklistElement = (element: HTMLElement) =>
  element.parentElement?.getAttribute("data-type") === CHECKLIST_TYPE;

const readChecked = (value: string | null) => value === "true";

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    checklist: {
      toggleChecklist: () => ReturnType;
      toggleChecked: () => ReturnType;
    };
  }
}

export const CheckList = Node.create({
  name: "checklist",
  group: "block list",
  content: "checklistItem+",

  parseHTML() {
    return [{ tag: `ul[data-type="${CHECKLIST_TYPE}"]`, priority: 100 }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["ul", mergeAttributes(HTMLAttributes, { "data-type": CHECKLIST_TYPE }), 0];
  },

  addCommands() {
    return {
      toggleChecklist:
        () =>
        ({ commands }: CommandProps) =>
          commands.toggleList(this.name, "checklistItem"),
    };
  },

  addKeyboardShortcuts() {
    return { "Mod-Shift-9": () => this.editor.commands.toggleChecklist() };
  },
});

export const CheckListItem = Node.create({
  name: "checklistItem",
  content: "paragraph block*",
  defining: true,

  addAttributes() {
    return {
      checked: {
        default: false,
        keepOnSplit: false,
        parseHTML: (element) => readChecked(element.getAttribute("data-checked")),
        renderHTML: (attributes) => ({ "data-checked": attributes.checked ? "true" : "false" }),
      },
    };
  },

  parseHTML() {
    return [{ tag: "li", getAttrs: (element) => (isChecklistElement(element) ? null : false) }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["li", mergeAttributes(HTMLAttributes), 0];
  },

  addCommands() {
    return {
      toggleChecked:
        () =>
        ({ editor, commands }: CommandProps) =>
          editor.isActive(this.name)
            ? commands.updateAttributes(this.name, {
                checked: !editor.getAttributes(this.name).checked,
              })
            : false,
    };
  },

  addKeyboardShortcuts() {
    return {
      Enter: () => this.editor.commands.splitListItem(this.name),
      "Shift-Tab": () => this.editor.commands.liftListItem(this.name),
      Tab: () => this.editor.commands.sinkListItem(this.name),
      "Mod-Enter": () => this.editor.commands.toggleChecked(),
    };
  },

  /**
   * The box is a part of the item nobody can type into; clicking it ticks the
   * item, and so does Space or Enter once it has the focus, which is how the
   * list is usable without a mouse.
   */
  addNodeView() {
    return ({ node, editor, getPos }) => {
      const item = document.createElement("li");
      const box = document.createElement("span");
      const content = document.createElement("div");

      box.contentEditable = "false";
      box.setAttribute("data-checkbox", "");
      box.setAttribute("role", "checkbox");
      box.tabIndex = 0;
      content.setAttribute("data-checklist-content", "");

      const draw = (checked: boolean) => {
        item.setAttribute("data-checked", checked ? "true" : "false");
        box.setAttribute("aria-checked", checked ? "true" : "false");
      };

      const tick = () => {
        if (!editor.isEditable) return;
        const pos = getPos();
        if (typeof pos !== "number") return;
        editor
          .chain()
          .focus(undefined, { scrollIntoView: false })
          .command(({ tr }) => {
            const current = tr.doc.nodeAt(pos);
            if (!current) return false;
            tr.setNodeMarkup(pos, undefined, { ...current.attrs, checked: !current.attrs.checked });
            return true;
          })
          .run();
      };

      box.addEventListener("mousedown", (event) => event.preventDefault());
      box.addEventListener("click", tick);
      box.addEventListener("keydown", (event) => {
        if (event.key !== " " && event.key !== "Enter") return;
        event.preventDefault();
        tick();
      });

      draw(Boolean(node.attrs.checked));
      item.append(box, content);

      return {
        dom: item,
        contentDOM: content,
        update: (updated) => {
          if (updated.type.name !== node.type.name) return false;
          draw(Boolean(updated.attrs.checked));
          return true;
        },
      };
    };
  },
});
