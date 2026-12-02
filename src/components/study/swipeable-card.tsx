"use client";

import { useEffect, useRef, useState, useCallback, type ReactNode } from "react";

// Press has to travel this far before we treat it as a drag rather
// than a tap — keeps a tap-to-flip from being read as a micro-swipe.
const SLOP = 8;
const HOLD_MS = 500;
// Release past this = commit a grade (fly the card off-screen).
const DECIDE_THRESHOLD = 110;
// Max tilt (deg) at a full swipe — the Tinder-style lean.
const MAX_ROTATE = 14;
// How long the fly-off animation runs before we tell the parent to
// advance. Keep in sync with the transition duration below.
const EXIT_MS = 190;

interface SwipeableCardProps {
  children: ReactNode;
  /** Answer is showing — left/right swipes grade the card. On the front
   *  this is false, so the card isn't swipeable and every tap falls
   *  straight through to flip it (no dead zone). */
  enabled: boolean;
  /** Swiped right on the answer — "I knew it". */
  onSwipeRight: () => void;
  /** Swiped left on the answer — "I didn't know it". */
  onSwipeLeft: () => void;
}

/**
 * Tinder-style swipe wrapper around a flashcard. The interaction model:
 *
 *   Front  — NOT swipeable; a tap flips the card to reveal the answer
 *            (handled by the child's onClick, which we never intercept
 *            here while `enabled` is false).
 *   Answer — swipe right = known (green), left = unknown (red); a
 *            committed swipe flies the card off and advances, a short one
 *            springs back. A plain tap still flips back to the front.
 *
 * Works with mouse, touch, and pen via Pointer Events. A tap (no drag)
 * falls through to the child's onClick so tap-to-flip always works; a
 * real drag has its click suppressed so it never doubles as a flip.
 */
export function SwipeableCard({
  children,
  enabled,
  onSwipeRight,
  onSwipeLeft,
}: SwipeableCardProps) {
  const [dx, setDx] = useState(0);
  const [active, setActive] = useState(false); // finger currently down

  const press = useRef<{
    id: number; target: Element; x: number; started: number; canGrade: boolean;
  } | null>(null);
  const suppressClick = useRef(false);
  const exitTimer = useRef<number | null>(null);

  const release = useCallback(() => {
    const current = press.current;
    press.current = null;
    if (current?.target.hasPointerCapture?.(current.id)) {
      current.target.releasePointerCapture(current.id);
    }
    setActive(false);
  }, []);

  const cancel = useCallback(() => {
    if (!press.current) return;
    suppressClick.current = true;
    release();
    setDx(0);
  }, [release]);

  useEffect(() => {
    const hide = () => { if (document.hidden) cancel(); };
    window.addEventListener("blur", cancel);
    document.addEventListener("visibilitychange", hide);
    return () => {
      window.removeEventListener("blur", cancel);
      document.removeEventListener("visibilitychange", hide);
      if (exitTimer.current !== null) window.clearTimeout(exitTimer.current);
    };
  }, [cancel]);

  const onPointerDown = (e: React.PointerEvent) => {
    if (!e.isPrimary || e.button !== 0 || exitTimer.current !== null) return;
    cancel();
    suppressClick.current = false;
    const target = e.target as Element;
    if (target.closest("button, a, [role='button'], input")) return;
    press.current = {id: e.pointerId, target, x: e.clientX, started: e.timeStamp, canGrade: enabled};
    // Capture on the tapped child so an ordinary click still reaches its flip handler.
    try { target.setPointerCapture(e.pointerId); } catch { /* pointer already released */ }
    setActive(true);
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const current = press.current;
    if (!current || e.pointerId !== current.id) return;
    const offset = e.clientX - current.x;
    if (Math.abs(offset) > SLOP) suppressClick.current = true;
    if (enabled && current.canGrade) setDx(offset);
  };

  const onPointerUp = (e: React.PointerEvent) => {
    const current = press.current;
    if (!current || e.pointerId !== current.id) return;
    const offset = e.clientX - current.x;
    const held = e.timeStamp - current.started >= HOLD_MS;
    if (held || Math.abs(offset) > SLOP) suppressClick.current = true;
    release();
    if (!enabled || !current.canGrade || Math.abs(offset) <= DECIDE_THRESHOLD) {
      setDx(0);
      return;
    }
    const direction = Math.sign(offset);
    setDx(window.innerWidth * 1.2 * direction);
    exitTimer.current = window.setTimeout(() => {
      exitTimer.current = null;
      setDx(0);
      if (direction > 0) onSwipeRight();
      else onSwipeLeft();
    }, EXIT_MS);
  };

  const interruptPointer = (e: React.PointerEvent) => {
    if (press.current?.id === e.pointerId) cancel();
  };

  const onClickCapture = (e: React.MouseEvent) => {
    if (e.detail && suppressClick.current) {
      e.preventDefault();
      e.stopPropagation();
      suppressClick.current = false;
    }
  };

  const rot = Math.max(-MAX_ROTATE, Math.min(MAX_ROTATE, dx / 14));
  const knowOp = Math.max(0, Math.min(1, dx / DECIDE_THRESHOLD));
  const dontOp = Math.max(0, Math.min(1, -dx / DECIDE_THRESHOLD));

  return (
    <div
      className="study-touch-surface relative select-none"
      style={{
        touchAction: enabled ? "pan-y" : "auto",
        // Kill native image/text drag-and-drop. Without this, a mouse
        // drag that starts on the card's <img> fires `dragstart`, the
        // browser enters drag-and-drop mode, and pointermove events stop
        // — so the card never follows the cursor on desktop. Cancelling
        // dragstart keeps the pointer stream flowing to our handlers.
        WebkitUserDrag: "none",
      } as React.CSSProperties}
      onDragStart={(e) => e.preventDefault()}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={interruptPointer}
      onLostPointerCapture={interruptPointer}
      onContextMenu={(e) => { e.preventDefault(); cancel(); }}
      onClickCapture={onClickCapture}
    >
      <div
        style={{
          transform: `translateX(${dx}px) rotate(${rot}deg)`,
          transition: active
            ? "none"
            : `transform ${EXIT_MS}ms cubic-bezier(0.2,0.6,0.2,1)`,
          willChange: "transform",
        }}
      >
        {/* "Know it" stamp — top-left, leans in as you pull right. */}
        <div
          aria-hidden
          className="pointer-events-none absolute left-4 top-6 z-30 rotate-[-16deg] rounded-xl border-4 border-green-500 px-4 py-1 text-2xl font-extrabold uppercase tracking-wider text-green-500"
          style={{ opacity: knowOp }}
        >
          Secure
        </div>
        {/* "Don't know" stamp — top-right, leans in as you pull left. */}
        <div
          aria-hidden
          className="pointer-events-none absolute right-4 top-6 z-30 rotate-[16deg] rounded-xl border-4 border-red-500 px-4 py-1 text-2xl font-extrabold uppercase tracking-wider text-red-500"
          style={{ opacity: dontOp }}
        >
          Don&apos;t know
        </div>
        {children}
      </div>
    </div>
  );
}
