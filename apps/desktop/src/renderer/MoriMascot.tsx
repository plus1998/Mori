import { useEffect, useRef, useState } from "react";
import type { BuiltinMascotKey } from "../shared/mori-avatar";
import type { MoriIconMood } from "./MoriIcon";
import budBodyUrl from "./assets/mori-mascots/bud-body.png";
import shroomBodyUrl from "./assets/mori-mascots/shroom-body.png";
import chestnutBodyUrl from "./assets/mori-mascots/chestnut-body.png";
import bambooBodyUrl from "./assets/mori-mascots/bamboo-body.png";
import cloverBodyUrl from "./assets/mori-mascots/clover-body.png";
import shellBodyUrl from "./assets/mori-mascots/shell-body.png";
import jellyBodyUrl from "./assets/mori-mascots/jelly-body.png";
import starBodyUrl from "./assets/mori-mascots/star-body.png";
import whaleBodyUrl from "./assets/mori-mascots/whale-body.png";
import rayBodyUrl from "./assets/mori-mascots/ray-body.png";
import "./mori-mascot.css";

export interface MascotEyeSpec {
  x: number;
  y: number;
  rx: number;
  ry: number;
}

export interface BuiltinMascotDefinition {
  key: BuiltinMascotKey;
  series: "forest" | "ocean";
  label: string;
  zhLabel: string;
  bodyUrl: string;
  leftEye: MascotEyeSpec;
  rightEye: MascotEyeSpec;
  maxDx: number;
  maxDy: number;
}

export const BUILTIN_MASCOTS: Record<BuiltinMascotKey, BuiltinMascotDefinition> = {
  "builtin:bud": {
    key: "builtin:bud",
    series: "forest",
    label: "Bud",
    zhLabel: "小芽",
    bodyUrl: budBodyUrl,
    leftEye: { x: 40.5, y: 54.5, rx: 2.75, ry: 4.7 },
    rightEye: { x: 59.5, y: 54.5, rx: 2.75, ry: 4.7 },
    maxDx: 8.5,
    maxDy: 6.2,
  },
  "builtin:shroom": {
    key: "builtin:shroom",
    series: "forest",
    label: "Shroom",
    zhLabel: "小伞蘑菇",
    bodyUrl: shroomBodyUrl,
    leftEye: { x: 40.5, y: 58.0, rx: 2.45, ry: 4.2 },
    rightEye: { x: 59.5, y: 58.0, rx: 2.45, ry: 4.2 },
    maxDx: 6.8,
    maxDy: 4.8,
  },
  "builtin:chestnut": {
    key: "builtin:chestnut",
    series: "forest",
    label: "Chestnut",
    zhLabel: "栗子团子",
    bodyUrl: chestnutBodyUrl,
    leftEye: { x: 38.6, y: 63.5, rx: 2.7, ry: 4.5 },
    rightEye: { x: 61.4, y: 63.5, rx: 2.7, ry: 4.5 },
    maxDx: 7.4,
    maxDy: 5.0,
  },
  "builtin:bamboo": {
    key: "builtin:bamboo",
    series: "forest",
    label: "Bamboo",
    zhLabel: "竹笋胖胖",
    bodyUrl: bambooBodyUrl,
    leftEye: { x: 39.2, y: 58.5, rx: 2.5, ry: 4.3 },
    rightEye: { x: 60.8, y: 58.5, rx: 2.5, ry: 4.3 },
    maxDx: 6.4,
    maxDy: 4.6,
  },
  "builtin:clover": {
    key: "builtin:clover",
    series: "forest",
    label: "Clover",
    zhLabel: "四叶草团",
    bodyUrl: cloverBodyUrl,
    leftEye: { x: 40.2, y: 58.0, rx: 2.55, ry: 4.3 },
    rightEye: { x: 59.8, y: 58.0, rx: 2.55, ry: 4.3 },
    maxDx: 7.0,
    maxDy: 4.8,
  },
  "builtin:shell": {
    key: "builtin:shell",
    series: "ocean",
    label: "Shell",
    zhLabel: "贝壳小螺",
    bodyUrl: shellBodyUrl,
    leftEye: { x: 23.2, y: 64.2, rx: 2.1, ry: 3.75 },
    rightEye: { x: 38.0, y: 65.5, rx: 2.45, ry: 3.9 },
    maxDx: 4.2,
    maxDy: 3.6,
  },
  "builtin:jelly": {
    key: "builtin:jelly",
    series: "ocean",
    label: "Jelly",
    zhLabel: "水母小游",
    bodyUrl: jellyBodyUrl,
    leftEye: { x: 39.2, y: 35.5, rx: 2.9, ry: 4.7 },
    rightEye: { x: 60.8, y: 35.5, rx: 2.9, ry: 4.7 },
    maxDx: 7.5,
    maxDy: 5.2,
  },
  "builtin:star": {
    key: "builtin:star",
    series: "ocean",
    label: "Star",
    zhLabel: "海星小星",
    bodyUrl: starBodyUrl,
    leftEye: { x: 40.6, y: 49.0, rx: 2.75, ry: 4.5 },
    rightEye: { x: 59.4, y: 49.0, rx: 2.75, ry: 4.5 },
    maxDx: 7.0,
    maxDy: 5.0,
  },
  "builtin:whale": {
    key: "builtin:whale",
    series: "ocean",
    label: "Whale",
    zhLabel: "小鲸胖胖",
    bodyUrl: whaleBodyUrl,
    leftEye: { x: 14.5, y: 58.0, rx: 1.55, ry: 2.8 },
    rightEye: { x: 39.5, y: 59.5, rx: 2.3, ry: 3.3 },
    maxDx: 3.6,
    maxDy: 3.4,
  },
  "builtin:ray": {
    key: "builtin:ray",
    series: "ocean",
    label: "Ray",
    zhLabel: "蝠鲼小扁",
    bodyUrl: rayBodyUrl,
    leftEye: { x: 38.8, y: 42.5, rx: 2.0, ry: 2.6 },
    rightEye: { x: 59.8, y: 42.5, rx: 2.0, ry: 2.6 },
    maxDx: 5.2,
    maxDy: 3.4,
  },
};

export interface PointerPosition {
  x: number;
  y: number;
}

type PointerListener = (pos: PointerPosition | null) => void;
const pointerListeners = new Set<PointerListener>();
let lastPointer: PointerPosition | null = null;
let rafId: number | null = null;
let pendingPointer: PointerPosition | null = null;
let hasPending = false;

function flushPointer() {
  rafId = null;
  if (!hasPending) return;
  hasPending = false;
  lastPointer = pendingPointer;
  for (const listener of pointerListeners) listener(lastPointer);
}

function handlePointerMove(event: PointerEvent) {
  pendingPointer = { x: event.clientX, y: event.clientY };
  hasPending = true;
  if (rafId === null) rafId = window.requestAnimationFrame(flushPointer);
}

function handlePointerReset() {
  pendingPointer = null;
  hasPending = true;
  if (rafId === null) rafId = window.requestAnimationFrame(flushPointer);
}

export function subscribeGlobalPointer(listener: PointerListener): () => void {
  pointerListeners.add(listener);
  if (pointerListeners.size === 1 && typeof window !== "undefined") {
    window.addEventListener("pointermove", handlePointerMove, { passive: true });
    window.addEventListener("blur", handlePointerReset);
    document.addEventListener("mouseleave", handlePointerReset);
  }
  if (lastPointer) listener(lastPointer);
  return () => {
    pointerListeners.delete(listener);
    if (pointerListeners.size === 0 && typeof window !== "undefined") {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("blur", handlePointerReset);
      document.removeEventListener("mouseleave", handlePointerReset);
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      hasPending = false;
    }
  };
}

/**
 * Compute lively normalized gaze vector in [-1, 1] x [-1, 1] from an element's
 * center toward the pointer, using a crisp cubic ease-out ramp so even small
 * cursor motions near the mascot feel immediately responsive.
 */
export function computeNormalizedGaze(
  center: { x: number; y: number },
  pointer: PointerPosition | null,
  reachPx = 120,
): { nx: number; ny: number } {
  if (!pointer) return { nx: 0, ny: 0 };
  const dx = pointer.x - center.x;
  const dy = pointer.y - center.y;
  const dist = Math.hypot(dx, dy);
  if (dist < 1) return { nx: 0, ny: 0 };
  const magnitude = Math.min(1, dist / Math.max(36, reachPx));
  const inv = 1 - magnitude;
  const eased = 1 - inv * inv * inv;
  return {
    nx: (dx / dist) * eased,
    ny: (dy / dist) * eased,
  };
}

/**
 * Map a pointer vector to MoriPetSprite v2's 16-direction gaze ring (0..15,
 * starting at East = 0 and moving clockwise, or null when very close/absent).
 */
export function computePetGazeDirection(
  center: { x: number; y: number },
  pointer: PointerPosition | null,
): number | null {
  if (!pointer) return null;
  const dx = pointer.x - center.x;
  const dy = pointer.y - center.y;
  if (Math.hypot(dx, dy) < 18) return null;
  const angle = Math.atan2(dy, dx);
  const normalized = (angle + Math.PI * 2) % (Math.PI * 2);
  return Math.round((normalized / (Math.PI * 2)) * 16) % 16;
}

const SPRING_STIFFNESS = 300;
const SPRING_DAMPING = 22;

export function MoriMascot({
  mascot = "builtin:bud",
  size = 34,
  mood = "idle",
  gazeTracking = false,
  animated = false,
  className = "",
}: {
  mascot?: BuiltinMascotKey;
  size?: number;
  mood?: MoriIconMood;
  gazeTracking?: boolean;
  animated?: boolean;
  className?: string;
}) {
  const def = BUILTIN_MASCOTS[mascot] ?? BUILTIN_MASCOTS["builtin:bud"];
  const rootRef = useRef<HTMLSpanElement>(null);
  const gazeGroupRef = useRef<SVGGElement>(null);
  const leftEyeGroupRef = useRef<SVGGElement>(null);
  const rightEyeGroupRef = useRef<SVGGElement>(null);
  const leftHighlightRef = useRef<SVGEllipseElement>(null);
  const rightHighlightRef = useRef<SVGEllipseElement>(null);
  const [blinking, setBlinking] = useState(false);

  const springRef = useRef({
    nx: 0,
    ny: 0,
    vx: 0,
    vy: 0,
    targetNx: 0,
    targetNy: 0,
    pointerActive: false,
    frameId: null as number | null,
    lastTime: 0,
  });

  useEffect(() => {
    const { leftEye, rightEye, maxDx, maxDy } = def;
    const state = springRef.current;

    const applyVisuals = (nx: number, ny: number) => {
      const tx = mood === "thinking" ? maxDx * 0.55 : nx * maxDx;
      const ty = mood === "thinking" ? -maxDy * 0.65 : ny * maxDy;
      const gazeGroup = gazeGroupRef.current;
      if (gazeGroup) {
        gazeGroup.style.transform = `translate(${tx.toFixed(2)}px, ${ty.toFixed(2)}px)`;
      }

      // Subtle 3D curved-face foreshortening on the eyes only (body stays completely still).
      const effNx = mood === "thinking" ? 0.55 : nx;
      const effNy = mood === "thinking" ? -0.65 : ny;
      const leftScaleX = 1 - Math.max(0, -effNx) * 0.12 + Math.max(0, effNx) * 0.03;
      const rightScaleX = 1 - Math.max(0, effNx) * 0.12 + Math.max(0, -effNx) * 0.03;
      const eyeScaleY = 1 - effNy * 0.06;

      const leftGroup = leftEyeGroupRef.current;
      if (leftGroup) {
        leftGroup.style.transform = `scale(${leftScaleX.toFixed(3)}, ${eyeScaleY.toFixed(3)})`;
      }
      const rightGroup = rightEyeGroupRef.current;
      if (rightGroup) {
        rightGroup.style.transform = `scale(${rightScaleX.toFixed(3)}, ${eyeScaleY.toFixed(3)})`;
      }

      // Specular catchlight parallax gives glossy spherical depth as the eyes turn.
      const leftHl = leftHighlightRef.current;
      if (leftHl) {
        const hlx = leftEye.x - leftEye.rx * 0.28 + effNx * leftEye.rx * 0.34;
        const hly = leftEye.y - leftEye.ry * 0.34 + effNy * leftEye.ry * 0.24;
        leftHl.setAttribute("cx", hlx.toFixed(2));
        leftHl.setAttribute("cy", hly.toFixed(2));
      }
      const rightHl = rightHighlightRef.current;
      if (rightHl) {
        const hlx = rightEye.x - rightEye.rx * 0.28 + effNx * rightEye.rx * 0.34;
        const hly = rightEye.y - rightEye.ry * 0.34 + effNy * rightEye.ry * 0.24;
        rightHl.setAttribute("cx", hlx.toFixed(2));
        rightHl.setAttribute("cy", hly.toFixed(2));
      }
    };

    const stopLoop = () => {
      if (state.frameId !== null) {
        window.cancelAnimationFrame(state.frameId);
        state.frameId = null;
      }
    };

    const tick = (now: number) => {
      const dt = state.lastTime ? Math.min(0.032, Math.max(0.004, (now - state.lastTime) / 1000)) : 0.016;
      state.lastTime = now;

      const ax = (state.targetNx - state.nx) * SPRING_STIFFNESS - state.vx * SPRING_DAMPING;
      const ay = (state.targetNy - state.ny) * SPRING_STIFFNESS - state.vy * SPRING_DAMPING;
      state.vx += ax * dt;
      state.vy += ay * dt;
      state.nx += state.vx * dt;
      state.ny += state.vy * dt;

      const settled =
        Math.abs(state.targetNx - state.nx) < 0.0015 &&
        Math.abs(state.targetNy - state.ny) < 0.0015 &&
        Math.abs(state.vx) < 0.005 &&
        Math.abs(state.vy) < 0.005;

      if (settled) {
        state.nx = state.targetNx;
        state.ny = state.targetNy;
        state.vx = 0;
        state.vy = 0;
        applyVisuals(state.nx, state.ny);
        state.frameId = null;
        return;
      }

      applyVisuals(state.nx, state.ny);
      state.frameId = window.requestAnimationFrame(tick);
    };

    const wakeSpring = (nextNx: number, nextNy: number) => {
      state.targetNx = nextNx;
      state.targetNy = nextNy;
      if (state.frameId === null && typeof window !== "undefined") {
        state.lastTime = 0;
        state.frameId = window.requestAnimationFrame(tick);
      }
    };

    applyVisuals(state.nx, state.ny);

    if (!gazeTracking) {
      state.nx = 0;
      state.ny = 0;
      state.vx = 0;
      state.vy = 0;
      state.targetNx = 0;
      state.targetNy = 0;
      applyVisuals(0, 0);
      return stopLoop;
    }

    const reduced =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced) {
      applyVisuals(0, 0);
      return stopLoop;
    }

    const unsub = subscribeGlobalPointer((pointer) => {
      if (document.hidden) return;
      state.pointerActive = pointer !== null;
      if (!pointer) {
        wakeSpring(0, 0);
        return;
      }
      const el = rootRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const next = computeNormalizedGaze(
        { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 },
        pointer,
        120,
      );
      wakeSpring(next.nx, next.ny);
    });

    // Subtle curious glance when pointer is outside the window so idle eyes still feel alive.
    let glanceTimer: ReturnType<typeof setTimeout> | undefined;
    let returnTimer: ReturnType<typeof setTimeout> | undefined;
    const scheduleGlance = () => {
      glanceTimer = setTimeout(() => {
        if (!document.hidden && !state.pointerActive && mood === "idle") {
          const angle = (Math.random() - 0.5) * Math.PI * 1.4;
          const mag = 0.35 + Math.random() * 0.35;
          wakeSpring(Math.cos(angle) * mag, Math.sin(angle) * mag * 0.6);
          returnTimer = setTimeout(() => {
            if (!state.pointerActive) wakeSpring(0, 0);
          }, 900 + Math.random() * 700);
        }
        scheduleGlance();
      }, 3800 + Math.random() * 3200);
    };
    scheduleGlance();

    return () => {
      unsub();
      stopLoop();
      if (glanceTimer) clearTimeout(glanceTimer);
      if (returnTimer) clearTimeout(returnTimer);
    };
  }, [def, gazeTracking, mood]);

  useEffect(() => {
    if (!gazeTracking && !animated) return;
    if (mood !== "idle") {
      setBlinking(false);
      return;
    }
    const reduced =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced) return;

    const timers: Array<ReturnType<typeof setTimeout>> = [];
    const schedule = () => {
      const t1 = setTimeout(() => {
        if (!document.hidden) {
          setBlinking(true);
          const t2 = setTimeout(() => {
            setBlinking(false);
            // ~22% chance of a quick, expressive double-blink.
            if (Math.random() < 0.22 && !document.hidden) {
              const t3 = setTimeout(() => {
                setBlinking(true);
                const t4 = setTimeout(() => setBlinking(false), 105);
                timers.push(t4);
              }, 125);
              timers.push(t3);
            }
          }, 115);
          timers.push(t2);
        }
        schedule();
      }, 2800 + Math.random() * 2800);
      timers.push(t1);
    };
    schedule();
    return () => {
      for (const id of timers) clearTimeout(id);
    };
  }, [gazeTracking, animated, mood]);

  const { leftEye, rightEye } = def;
  const eyeCenterX = (leftEye.x + rightEye.x) / 2;
  const eyeCenterY = (leftEye.y + rightEye.y) / 2;

  const archSpan = Math.max(2.6, Math.min(4.4, (leftEye.rx + rightEye.rx) * 0.8));
  const archStroke = Math.max(2.1, Math.min(3.1, (leftEye.rx + rightEye.rx) * 0.56));

  return (
    <span
      ref={rootRef}
      className={`mori-mascot is-${mood}${gazeTracking ? " is-gaze" : ""}${animated ? " is-animated" : ""}${className ? ` ${className}` : ""}`}
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <span className="mori-mascot-stage">
        <img className="mori-mascot-body" src={def.bodyUrl} alt="" draggable={false} />
        <svg className="mori-mascot-eyes" viewBox="0 0 100 100" aria-hidden="true">
          <g ref={gazeGroupRef} className="mori-mascot-eye-gaze">
            <g
              className={`mori-mascot-eye-blink${blinking ? " is-blinking" : ""}`}
              style={{
                transformOrigin: `${eyeCenterX.toFixed(1)}px ${eyeCenterY.toFixed(1)}px`,
              }}
            >
              {mood === "waiting" ? (
                <>
                  <path
                    d={`M ${(leftEye.x - archSpan).toFixed(1)} ${(leftEye.y + 1.4).toFixed(1)} Q ${leftEye.x.toFixed(1)} ${(leftEye.y - archSpan * 1.05).toFixed(1)} ${(leftEye.x + archSpan).toFixed(1)} ${(leftEye.y + 1.4).toFixed(1)}`}
                    fill="none"
                    stroke="#202224"
                    strokeWidth={archStroke.toFixed(1)}
                    strokeLinecap="round"
                  />
                  <path
                    d={`M ${(rightEye.x - archSpan).toFixed(1)} ${(rightEye.y + 1.4).toFixed(1)} Q ${rightEye.x.toFixed(1)} ${(rightEye.y - archSpan * 1.05).toFixed(1)} ${(rightEye.x + archSpan).toFixed(1)} ${(rightEye.y + 1.4).toFixed(1)}`}
                    fill="none"
                    stroke="#202224"
                    strokeWidth={archStroke.toFixed(1)}
                    strokeLinecap="round"
                  />
                </>
              ) : mood === "error" ? (
                <>
                  <ellipse
                    cx={leftEye.x}
                    cy={leftEye.y + 0.9}
                    rx={leftEye.rx}
                    ry={leftEye.ry * 0.88}
                    transform={`rotate(-14 ${leftEye.x} ${leftEye.y + 0.9})`}
                    fill="#202224"
                  />
                  <ellipse
                    cx={rightEye.x}
                    cy={rightEye.y + 0.9}
                    rx={rightEye.rx}
                    ry={rightEye.ry * 0.88}
                    transform={`rotate(14 ${rightEye.x} ${rightEye.y + 0.9})`}
                    fill="#202224"
                  />
                </>
              ) : (
                <>
                  <g
                    ref={leftEyeGroupRef}
                    style={{ transformOrigin: `${leftEye.x}px ${leftEye.y}px` }}
                  >
                    <ellipse
                      className="mori-mascot-eye"
                      cx={leftEye.x}
                      cy={leftEye.y}
                      rx={leftEye.rx}
                      ry={leftEye.ry}
                      fill="#1f2123"
                    />
                    <ellipse
                      ref={leftHighlightRef}
                      cx={leftEye.x - leftEye.rx * 0.28}
                      cy={leftEye.y - leftEye.ry * 0.34}
                      rx={Math.max(0.6, leftEye.rx * 0.32)}
                      ry={Math.max(0.75, leftEye.ry * 0.27)}
                      fill="rgba(255,255,255,0.58)"
                    />
                  </g>
                  <g
                    ref={rightEyeGroupRef}
                    style={{ transformOrigin: `${rightEye.x}px ${rightEye.y}px` }}
                  >
                    <ellipse
                      className="mori-mascot-eye"
                      cx={rightEye.x}
                      cy={rightEye.y}
                      rx={rightEye.rx}
                      ry={rightEye.ry}
                      fill="#1f2123"
                    />
                    <ellipse
                      ref={rightHighlightRef}
                      cx={rightEye.x - rightEye.rx * 0.28}
                      cy={rightEye.y - rightEye.ry * 0.34}
                      rx={Math.max(0.6, rightEye.rx * 0.32)}
                      ry={Math.max(0.75, rightEye.ry * 0.27)}
                      fill="rgba(255,255,255,0.58)"
                    />
                  </g>
                </>
              )}
            </g>
          </g>
        </svg>
      </span>
    </span>
  );
}
