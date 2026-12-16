"use client";

import { downloads as downloadsMessages } from "@/lib/messages/common";
import { buttonClass, type ButtonSize, type ButtonVariant } from "./button-styles";
import { Chevron } from "./chevron";
import { Menu, MenuLink } from "./menu";

const M = downloadsMessages;

/** The arrow into a tray that marks every download. */
export function DownloadIcon({ className = "size-4 shrink-0" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <path d="M12 4v11" />
      <path d="m7 10 5 5 5-5" />
      <path d="M5 20h14" />
    </svg>
  );
}

/**
 * One Download button for a document that comes in several forms: a Word file, a PDF and a page
 * to print. The forms a document lacks are left out, so the menu never offers what it cannot give.
 */
export function DownloadMenu({
  word,
  pdf,
  print,
  testId,
  variant = "secondary",
  size,
}: {
  /** Where the Word file is served from. */
  word?: string;
  pdf?: string;
  /** The printable page. */
  print?: string;
  testId?: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
}) {
  return (
    <Menu
      label={M.download}
      testId={testId}
      triggerClassName={buttonClass(variant, size)}
      trigger={
        <>
          <DownloadIcon />
          {M.download}
          <Chevron />
        </>
      }
    >
      {word ? (
        <MenuLink href={word} download testId={testId ? `${testId}-word` : undefined}>
          {M.word}
        </MenuLink>
      ) : null}
      {pdf ? (
        <MenuLink href={pdf} download testId={testId ? `${testId}-pdf` : undefined}>
          {M.pdf}
        </MenuLink>
      ) : null}
      {print ? (
        <MenuLink href={print} testId={testId ? `${testId}-print` : undefined}>
          {M.print}
        </MenuLink>
      ) : null}
    </Menu>
  );
}
