"use client";

import { useEffect, useRef, useState } from "react";
import { isClipped } from "./datasheet";

const reports = new WeakMap<Element, (clipped: boolean) => void>();
const measured = new WeakSet<Element>();
let sizes: ResizeObserver | null = null;
let sights: IntersectionObserver | null = null;

const measure = (box: Element) => reports.get(box)?.(isClipped(box.scrollHeight, box.clientHeight));

/** Observing again reports after the next layout, so nothing here forces one. */
function remeasure(box: Element) {
  if (!measured.has(box)) return;
  sizes?.unobserve(box);
  sizes?.observe(box);
}

/** One pair of observers for every cell: a box is measured once it has been on screen. */
function watch(box: Element, report: (clipped: boolean) => void) {
  sizes ??= new ResizeObserver((entries) => entries.forEach((entry) => measure(entry.target)));
  sights ??= new IntersectionObserver((entries) => {
    for (const { target, isIntersecting } of entries) {
      if (!isIntersecting) continue;
      sights?.unobserve(target);
      measured.add(target);
      sizes?.observe(target);
    }
  });
  reports.set(box, report);
  sights.observe(box);
  const onLoad = () => remeasure(box);
  box.addEventListener("load", onLoad, true);
  return () => {
    box.removeEventListener("load", onLoad, true);
    sights?.unobserve(box);
    sizes?.unobserve(box);
    measured.delete(box);
    reports.delete(box);
  };
}

/** Whether the box behind `ref` is cutting its content; `content` changing measures it again. */
export function useClipped<Box extends HTMLElement>(content: unknown, active = true) {
  const ref = useRef<Box>(null);
  const [clipped, setClipped] = useState(false);
  useEffect(() => {
    if (!active || !ref.current) return;
    return watch(ref.current, setClipped);
  }, [active]);
  useEffect(() => {
    if (ref.current) remeasure(ref.current);
  }, [content]);
  return [ref, active && clipped] as const;
}
