"use client";

import type { ReactNode, Ref } from "react";
import { Button } from "@/components/ui/button";
import { inputBase } from "@/components/ui/form/inputs";
import { richText as richTextMessages } from "@/lib/messages/notes";
import { ChevronDownIcon, ChevronUpIcon, CloseIcon } from "./icons";

const M = richTextMessages;

export const findField = `${inputBase} min-w-0 flex-1 py-1`;

export interface FindTestIds {
  input?: string;
  count?: string;
  previous?: string;
  next?: string;
  close?: string;
}

interface FindControlsProps {
  /** Names the search box, and is its placeholder. */
  label: string;
  inputRef: Ref<HTMLInputElement>;
  query: string;
  onQueryChange: (query: string) => void;
  /** What the count says: "2 of 5", "No matches", or nothing before a search. */
  status: string;
  canStep: boolean;
  /** Enter steps forward, Shift+Enter back, and so do the arrow buttons. */
  onStep: (direction: 1 | -1) => void;
  onClose: () => void;
  testIds?: FindTestIds;
  /** Buttons that sit between the arrows and Close. */
  children?: ReactNode;
}

/**
 * The search row of a find bar: the box, the count, the arrows and Close. The box stops its change
 * events, so typing a search neither submits nor dirties a form around the bar.
 */
export function FindControls({
  label,
  inputRef,
  query,
  onQueryChange,
  status,
  canStep,
  onStep,
  onClose,
  testIds = {},
  children,
}: FindControlsProps) {
  return (
    <div className="flex items-center gap-1">
      <input
        ref={inputRef}
        type="search"
        aria-label={label}
        placeholder={label}
        className={findField}
        value={query}
        data-testid={testIds.input}
        onChange={(event) => {
          event.stopPropagation();
          onQueryChange(event.target.value);
        }}
        onKeyDown={(event) => {
          if (event.key !== "Enter") return;
          event.preventDefault();
          onStep(event.shiftKey ? -1 : 1);
        }}
      />
      <span role="status" className="min-w-16 text-xs text-ink-muted" data-testid={testIds.count}>
        {status}
      </span>
      <Button
        variant="ghost"
        size="compact"
        aria-label={M.previousMatch}
        title={M.previousMatch}
        disabled={!canStep}
        data-testid={testIds.previous}
        onClick={() => onStep(-1)}
      >
        <ChevronUpIcon />
      </Button>
      <Button
        variant="ghost"
        size="compact"
        aria-label={M.nextMatch}
        title={M.nextMatch}
        disabled={!canStep}
        data-testid={testIds.next}
        onClick={() => onStep(1)}
      >
        <ChevronDownIcon />
      </Button>
      {children}
      <Button
        variant="ghost"
        size="compact"
        aria-label={M.closeFind}
        title={M.closeFind}
        data-testid={testIds.close}
        onClick={onClose}
      >
        <CloseIcon />
      </Button>
    </div>
  );
}
