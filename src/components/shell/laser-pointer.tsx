"use client";

import { useEffect, useRef, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { app } from "@/lib/messages/common";
import { useAnnouncer } from "../ui/announcer";
import { MenuCheckbox } from "../ui/menu";
import { iconButtonClass } from "./icon-button-class";
import { laserSwitch } from "./laser-switch";
import {
  isLaserShortcut,
  litPoints,
  trailSegments,
  unlessTouch,
  type TrailPoint,
} from "./laser-trail";
import { LaserPointerIcon } from "./shell-icons";

const DOT_RADIUS = 6;
const GLOW_RADIUS = 16;

const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Sized from the canvas's own box, which unlike the window leaves out any scrollbar. */
function fitToBox(canvas: HTMLCanvasElement): void {
  const scale = window.devicePixelRatio || 1;
  canvas.width = Math.round(canvas.clientWidth * scale);
  canvas.height = Math.round(canvas.clientHeight * scale);
  canvas.getContext("2d")?.setTransform(scale, 0, 0, scale, 0, 0);
}

function draw(
  canvas: HTMLCanvasElement,
  color: string,
  at: TrailPoint | null,
  trail: readonly TrailPoint[],
  now: number,
): void {
  const context = canvas.getContext("2d");
  if (!context) return;
  context.clearRect(0, 0, canvas.clientWidth, canvas.clientHeight);
  context.strokeStyle = context.fillStyle = color;
  context.lineCap = "round";
  for (const { from, to, strength } of trailSegments(trail, now)) {
    context.lineWidth = 2 + strength * 5;
    context.beginPath();
    context.moveTo(from.x, from.y);
    context.lineTo(to.x, to.y);
    // Cleared first: two see-through lines would show darker where their ends meet.
    context.globalCompositeOperation = "destination-out";
    context.globalAlpha = 1;
    context.stroke();
    context.globalCompositeOperation = "source-over";
    context.globalAlpha = strength * 0.7;
    context.stroke();
  }
  if (!at) return;
  for (const [radius, alpha] of [
    [GLOW_RADIUS, 0.25],
    [DOT_RADIUS, 1],
  ] as const) {
    context.globalAlpha = alpha;
    context.beginPath();
    context.arc(at.x, at.y, radius, 0, Math.PI * 2);
    context.fill();
  }
  context.strokeStyle = "white";
  context.lineWidth = 1.5;
  context.stroke();
}

/**
 * The red dot that follows the pointer. It lies over everything, takes no clicks or keys, and is
 * only ever drawn on this screen.
 */
function LaserLayer() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const color = getComputedStyle(canvas).color;
    const still = reducedMotion();
    let at: TrailPoint | null = null;
    let trail: TrailPoint[] = [];
    let frame = 0;

    const paint = () => {
      frame = 0;
      const now = performance.now();
      trail = litPoints(trail, now);
      draw(canvas, color, at, trail, now);
      if (trail.length > 0) ask();
    };
    const ask = () => {
      frame ||= requestAnimationFrame(paint);
    };
    const follow = ({ clientX, clientY }: { clientX: number; clientY: number }) => {
      at = { x: clientX, y: clientY, at: performance.now() };
      if (!still) trail.push(at);
      ask();
    };
    const leave = () => {
      at = null;
      trail = [];
      ask();
    };
    const lift = (event: PointerEvent) => {
      if (event.pointerType === "touch") leave();
    };
    const followFinger = (event: TouchEvent) => {
      const finger = event.touches[0];
      if (finger) follow(finger);
    };
    const refit = () => {
      fitToBox(canvas);
      ask();
    };

    const box = new ResizeObserver(refit);
    box.observe(canvas);
    const listening = new AbortController();
    const { signal } = listening;
    const listen = { capture: true, passive: true, signal };
    window.addEventListener("pointermove", follow, listen);
    window.addEventListener("pointerdown", follow, listen);
    // A native drag sends no pointer events, only these.
    window.addEventListener("dragover", follow, listen);
    window.addEventListener("pointerup", lift, listen);
    // A scroll takes the pointer away from a finger that is still down; its touches go on.
    window.addEventListener("pointercancel", unlessTouch(leave), listen);
    document.documentElement.addEventListener("pointerleave", unlessTouch(leave), { signal });
    window.addEventListener("touchstart", followFinger, listen);
    window.addEventListener("touchmove", followFinger, listen);
    window.addEventListener("touchend", leave, listen);
    window.addEventListener("touchcancel", leave, listen);
    // A zoom or a change of display scale can leave the box the same size.
    window.addEventListener("resize", refit, { signal });
    return () => {
      cancelAnimationFrame(frame);
      box.disconnect();
      listening.abort();
    };
  }, []);

  return createPortal(
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      data-testid="laser-layer"
      className="pointer-events-none fixed inset-0 z-(--z-laser) size-full text-laser forced-color-adjust-none print:hidden"
    />,
    document.body,
  );
}

/** Switches the laser pointer on and off. It is off whenever the app is opened. */
const useLaserOn = () => useSyncExternalStore(laserSwitch.subscribe, laserSwitch.isOn, () => false);

const NARROW_SCREEN = "(max-width: 639.98px)";

function watchWidth(changed: () => void) {
  const media = window.matchMedia(NARROW_SCREEN);
  media.addEventListener("change", changed);
  return () => media.removeEventListener("change", changed);
}

/** The switch for a screen too narrow for the header's button. */
export function LaserMenuItem() {
  const on = useLaserOn();
  const narrow = useSyncExternalStore(
    watchWidth,
    () => window.matchMedia(NARROW_SCREEN).matches,
    () => false,
  );
  // Left out rather than hidden: a hidden item would stop the menu's arrow keys.
  if (!narrow) return null;
  return (
    <MenuCheckbox checked={on} onChange={laserSwitch.toggle} testId="laser-pointer-menu">
      {app.laserPointer}
    </MenuCheckbox>
  );
}

function LaserButton({ testId, className }: { testId: string; className: string }) {
  const on = useLaserOn();
  return (
    <button
      type="button"
      aria-label={app.laserPointer}
      title={app.laserPointerHint}
      aria-pressed={on}
      aria-keyshortcuts="Alt+L"
      data-testid={testId}
      className={`${iconButtonClass} print:hidden aria-pressed:bg-accent-soft aria-pressed:text-accent-strong ${className}`}
      onClick={laserSwitch.toggle}
    >
      <LaserPointerIcon />
    </button>
  );
}

/** The switch while a full-screen view hides the header. The header's own still draws the laser. */
export function FullscreenLaserButton() {
  return (
    <LaserButton
      testId="laser-pointer-fullscreen"
      className="hidden [:root:fullscreen_&]:flex [:root[data-canvas-fullscreen]_&]:flex"
    />
  );
}

export function LaserPointer() {
  const { announce } = useAnnouncer();
  const on = useLaserOn();

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!isLaserShortcut(event)) return;
      event.preventDefault();
      laserSwitch.toggle();
      announce(on ? app.laserPointerOff : app.laserPointerOn);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [announce, on]);

  return (
    <>
      <LaserButton testId="laser-pointer" className="[header_&]:max-sm:hidden" />
      {on ? <LaserLayer /> : null}
    </>
  );
}
