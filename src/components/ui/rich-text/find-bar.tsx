"use client";

import { type Editor, useEditorState } from "@tiptap/react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { richText as richTextMessages } from "@/lib/messages/notes";
import { FindControls, findField } from "./find-controls";
import { readFind, replaceAll, replaceCurrent, setFind, stepFind } from "./find-replace";

const M = richTextMessages;

export interface FindRequest {
  replace: boolean;
  seed: string;
  /** Changes on every Ctrl+F / Ctrl+H, so a second press focuses the bar again. */
  id: number;
}

interface FindBarProps {
  editor: Editor;
  request: FindRequest;
  onClose: () => void;
}

/**
 * Its inputs carry no name and stop their change events, so typing a search
 * neither submits nor dirties the surrounding form.
 */
export function FindBar({ editor, request, onClose }: FindBarProps) {
  const findRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState(request.seed);
  const [replacement, setReplacement] = useState("");
  const [replaceOpen, setReplaceOpen] = useState(request.replace);
  const { current, total } = useEditorState({
    editor,
    selector: ({ editor: e }) => readFind(e.state),
  });

  const [seenRequest, setSeenRequest] = useState(request);
  if (seenRequest !== request) {
    setSeenRequest(request);
    if (request.seed) setQuery(request.seed);
    if (request.replace) setReplaceOpen(true);
  }

  useEffect(() => {
    if (request.seed) setFind(editor.view, request.seed);
    findRef.current?.focus();
    findRef.current?.select();
  }, [editor, request]);

  useEffect(() => () => setFind(editor.view, ""), [editor]);

  const close = () => {
    onClose();
    editor.commands.focus();
  };

  const onBarKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    const key = event.key.toLowerCase();
    if ((event.ctrlKey || event.metaKey) && !event.altKey && (key === "f" || key === "h")) {
      event.preventDefault();
      if (key === "h") setReplaceOpen(true);
      findRef.current?.focus();
      findRef.current?.select();
    }
  };

  const status = !query ? "" : total ? M.matchCount(current + 1, total) : M.noMatches;

  return (
    <div
      role="search"
      aria-label={M.find}
      className="flex flex-col gap-1 border-b border-line bg-surface p-1"
      onKeyDown={onBarKeyDown}
    >
      <FindControls
        label={M.find}
        inputRef={findRef}
        query={query}
        onQueryChange={(value) => {
          setQuery(value);
          setFind(editor.view, value);
        }}
        status={status}
        canStep={total > 0}
        onStep={(direction) => stepFind(editor.view, direction)}
        onClose={close}
        testIds={{ input: "find-input", count: "find-count" }}
      >
        <Button
          variant="ghost"
          size="compact"
          aria-pressed={replaceOpen}
          onClick={() => setReplaceOpen((open) => !open)}
        >
          {M.showReplace}
        </Button>
      </FindControls>
      {replaceOpen ? (
        <div className="flex items-center gap-1">
          <input
            type="text"
            aria-label={M.replaceWith}
            placeholder={M.replaceWith}
            className={findField}
            value={replacement}
            data-testid="replace-input"
            onChange={(event) => {
              event.stopPropagation();
              setReplacement(event.target.value);
            }}
            onKeyDown={(event) => {
              if (event.key !== "Enter") return;
              event.preventDefault();
              replaceCurrent(editor.view, replacement);
            }}
          />
          <Button
            variant="secondary"
            size="compact"
            disabled={!total}
            onClick={() => replaceCurrent(editor.view, replacement)}
          >
            {M.replace}
          </Button>
          <Button
            variant="secondary"
            size="compact"
            disabled={!total}
            onClick={() => replaceAll(editor.view, replacement)}
          >
            {M.replaceAll}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
