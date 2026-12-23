/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useRef, useState } from 'react';

type Shape = 'square' | 'circle' | 'triangle' | 'oval' | 'heart' | 'pentagon' | 'hexagon';

type Point = { x: number; y: number };

const SHAPES: Shape[] = [
  'square',
  'circle',
  'triangle',
  'oval',
  'heart',
  'pentagon',
  'hexagon',
];

const GREEN_FILL = '#22c55e';
const DRAG_THRESHOLD_PX = 6;
const TILT_DEAD_ZONE_DEG = 1.5;
const TILT_MAX_DEG = 45;
const TILT_MAX_SPEED_PX_PER_SEC = 240;

type DeviceOrientationEventWithPermission = typeof DeviceOrientationEvent & {
  requestPermission?: () => Promise<'granted' | 'denied'>;
};

function requiresMotionPermission(): boolean {
  if (typeof window === 'undefined' || typeof DeviceOrientationEvent === 'undefined') {
    return false;
  }
  return (
    typeof (DeviceOrientationEvent as DeviceOrientationEventWithPermission).requestPermission ===
    'function'
  );
}

function applyDeadZone(delta: number): number {
  const clamped = Math.max(-TILT_MAX_DEG, Math.min(TILT_MAX_DEG, delta));
  if (Math.abs(clamped) <= TILT_DEAD_ZONE_DEG) return 0;
  return clamped - Math.sign(clamped) * TILT_DEAD_ZONE_DEG;
}

const INITIAL_DOT_POS: Record<Shape, Point> = {
  square: { x: 0.038, y: 1 - 0.025 },
  circle: { x: 0.26, y: 1 - 0.17 },
  triangle: { x: 0.065, y: 1 - 0.025 },
  oval: { x: 0.325, y: 1 - 0.13 },
  heart: { x: 0.37, y: 1 - 0.27 },
  pentagon: { x: 0.235, y: 1 - 0.145 },
  hexagon: { x: 0.25, y: 1 - 0.243 },
};

function getDotDiameter(width: number): number {
  return width >= 300 ? 12 : 9;
}

function getLineWidth(width: number): number {
  return width >= 300 ? 5 : 4;
}

function defineShapePath(
  ctx: CanvasRenderingContext2D,
  shape: Shape,
  w: number,
  h: number,
) {
  ctx.beginPath();

  if (shape === 'square') {
    ctx.rect(0, 0, w, h);
    return;
  }

  if (shape === 'triangle') {
    ctx.moveTo(w * 0.5, 0);
    ctx.lineTo(w, h);
    ctx.lineTo(0, h);
    ctx.closePath();
    return;
  }

  if (shape === 'oval') {
    ctx.ellipse(w * 0.5, h * 0.5, w * 0.34, h * 0.5, 0, 0, Math.PI * 2);
    return;
  }

  const size = Math.min(w, h);
  const s = size / 100;
  const ox = (w - size) / 2;
  const oy = (h - size) / 2;
  const px = (x: number) => ox + x * s;
  const py = (y: number) => oy + y * s;

  if (shape === 'circle') {
    ctx.arc(w / 2, h / 2, size / 2, 0, Math.PI * 2);
    return;
  }

  if (shape === 'heart') {
    ctx.moveTo(px(50), py(94));
    ctx.bezierCurveTo(px(44), py(88), px(4), py(62), px(4), py(32));
    ctx.bezierCurveTo(px(4), py(15), px(18), py(4), px(32), py(4));
    ctx.bezierCurveTo(px(41), py(4), px(47), py(9), px(50), py(16));
    ctx.bezierCurveTo(px(53), py(9), px(59), py(4), px(68), py(4));
    ctx.bezierCurveTo(px(82), py(4), px(96), py(15), px(96), py(32));
    ctx.bezierCurveTo(px(96), py(62), px(56), py(88), px(50), py(94));
    ctx.closePath();
    return;
  }

  if (shape === 'pentagon') {
    const pts: [number, number][] = [
      [50, 5],
      [97.6, 39.6],
      [79.4, 95.5],
      [20.6, 95.5],
      [2.4, 39.6],
    ];
    ctx.moveTo(px(pts[0][0]), py(pts[0][1]));
    for (let i = 1; i < pts.length; i++) {
      ctx.lineTo(px(pts[i][0]), py(pts[i][1]));
    }
    ctx.closePath();
    return;
  }

  // hexagon
  const pts: [number, number][] = [
    [50, 0],
    [93.3, 25],
    [93.3, 75],
    [50, 100],
    [6.7, 75],
    [6.7, 25],
  ];
  ctx.moveTo(px(pts[0][0]), py(pts[0][1]));
  for (let i = 1; i < pts.length; i++) {
    ctx.lineTo(px(pts[i][0]), py(pts[i][1]));
  }
  ctx.closePath();
}

export default function App() {
  const [shapeIndex, setShapeIndex] = useState(0);
  const [needsMotionPermission, setNeedsMotionPermission] = useState<boolean>(() =>
    requiresMotionPermission(),
  );
  const [motionEnabled, setMotionEnabled] = useState<boolean>(() => !requiresMotionPermission());
  const currentShape = SHAPES[shapeIndex];

  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const trailCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const shapeRef = useRef<Shape>(currentShape);
  const sizeRef = useRef<{ w: number; h: number; dpr: number }>({ w: 0, h: 0, dpr: 1 });
  const dotRef = useRef<Point>({ ...INITIAL_DOT_POS[currentShape] });
  const strokesRef = useRef<Point[][]>([]);
  const tiltRef = useRef<{
    hasReading: boolean;
    baseBeta: number | null;
    baseGamma: number | null;
    beta: number;
    gamma: number;
    lastFrameTime: number;
    activeStroke: boolean;
  }>({
    hasReading: false,
    baseBeta: null,
    baseGamma: null,
    beta: 0,
    gamma: 0,
    lastFrameTime: 0,
    activeStroke: false,
  });

  const pointerStateRef = useRef<{
    isDown: boolean;
    startedInside: boolean;
    downClient: Point;
    lastClient: Point;
    dragDistance: number;
    activeHoverStroke: boolean;
  }>({
    isDown: false,
    startedInside: false,
    downClient: { x: 0, y: 0 },
    lastClient: { x: 0, y: 0 },
    dragDistance: 0,
    activeHoverStroke: false,
  });

  const renderCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    const trailCanvas = trailCanvasRef.current;
    const { w, h, dpr } = sizeRef.current;
    if (!canvas || w === 0 || h === 0) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    ctx.save();
    defineShapePath(ctx, shapeRef.current, w, h);
    ctx.clip();

    // Green shape fill
    ctx.fillStyle = GREEN_FILL;
    ctx.fillRect(0, 0, w, h);

    // Persistent white trail kept at its original thickness
    if (trailCanvas) {
      ctx.drawImage(trailCanvas, 0, 0, w, h);
    }

    // Current white circle at active position
    const dotDiameter = getDotDiameter(w);
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(dotRef.current.x * w, dotRef.current.y * h, dotDiameter / 2, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }, []);

  const rebuildTrailCanvas = useCallback(() => {
    const { w, h, dpr } = sizeRef.current;
    if (w === 0 || h === 0) return;

    let trailCanvas = trailCanvasRef.current;
    if (!trailCanvas) {
      trailCanvas = document.createElement('canvas');
      trailCanvasRef.current = trailCanvas;
    }

    trailCanvas.width = Math.max(1, Math.round(w * dpr));
    trailCanvas.height = Math.max(1, Math.round(h * dpr));

    const tctx = trailCanvas.getContext('2d');
    if (!tctx) return;

    tctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    tctx.clearRect(0, 0, w, h);
    tctx.strokeStyle = '#ffffff';
    tctx.lineWidth = getLineWidth(w);
    tctx.lineCap = 'round';
    tctx.lineJoin = 'round';

    for (const stroke of strokesRef.current) {
      if (stroke.length === 0) continue;
      tctx.beginPath();
      tctx.moveTo(stroke[0].x * w, stroke[0].y * h);
      for (let i = 1; i < stroke.length; i++) {
        tctx.lineTo(stroke[i].x * w, stroke[i].y * h);
      }
      if (stroke.length === 1) {
        tctx.lineTo(stroke[0].x * w, stroke[0].y * h);
      }
      tctx.stroke();
    }
  }, []);

  const appendSegmentToTrail = useCallback((from: Point, to: Point) => {
    const trailCanvas = trailCanvasRef.current;
    const { w, h, dpr } = sizeRef.current;
    if (!trailCanvas || w === 0 || h === 0) return;

    const tctx = trailCanvas.getContext('2d');
    if (!tctx) return;

    tctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    tctx.strokeStyle = '#ffffff';
    tctx.lineWidth = getLineWidth(w);
    tctx.lineCap = 'round';
    tctx.lineJoin = 'round';
    tctx.beginPath();
    tctx.moveTo(from.x * w, from.y * h);
    tctx.lineTo(to.x * w, to.y * h);
    tctx.stroke();
  }, []);

  const advanceShape = useCallback(() => {
    setShapeIndex((prev) => (prev + 1) % SHAPES.length);
  }, []);

  const handleReset = useCallback(() => {
    const shape = shapeRef.current;
    dotRef.current = { ...INITIAL_DOT_POS[shape] };
    strokesRef.current = [];
    pointerStateRef.current.activeHoverStroke = false;
    pointerStateRef.current.isDown = false;
    pointerStateRef.current.startedInside = false;
    pointerStateRef.current.dragDistance = 0;
    tiltRef.current.baseBeta = null;
    tiltRef.current.baseGamma = null;
    tiltRef.current.activeStroke = false;
    rebuildTrailCanvas();
    renderCanvas();
  }, [rebuildTrailCanvas, renderCanvas]);

  const requestMotionPermission = useCallback(async () => {
    if (!requiresMotionPermission()) {
      setNeedsMotionPermission(false);
      setMotionEnabled(true);
      return;
    }
    try {
      const result = await (
        DeviceOrientationEvent as DeviceOrientationEventWithPermission
      ).requestPermission?.();
      if (result === 'granted') {
        setNeedsMotionPermission(false);
        setMotionEnabled(true);
      }
    } catch {
      // Ignore permission rejection/unsupported environments
    }
  }, []);


  // Reset dot, trail & tilt baseline when shape changes
  useEffect(() => {
    shapeRef.current = currentShape;
    dotRef.current = { ...INITIAL_DOT_POS[currentShape] };
    strokesRef.current = [];
    pointerStateRef.current.activeHoverStroke = false;
    tiltRef.current.baseBeta = null;
    tiltRef.current.baseGamma = null;
    tiltRef.current.activeStroke = false;
    rebuildTrailCanvas();
    renderCanvas();
  }, [currentShape, rebuildTrailCanvas, renderCanvas]);

  // Hands-free mobile motion/tilt tracking via device orientation
  useEffect(() => {
    if (!motionEnabled || typeof window === 'undefined' || !('DeviceOrientationEvent' in window)) {
      return;
    }

    const handleOrientation = (e: DeviceOrientationEvent) => {
      if (e.beta === null || e.gamma === null) return;
      const tilt = tiltRef.current;
      tilt.hasReading = true;
      tilt.beta = e.beta;
      tilt.gamma = e.gamma;
      if (tilt.baseBeta === null || tilt.baseGamma === null) {
        tilt.baseBeta = e.beta;
        tilt.baseGamma = e.gamma;
      }
    };

    window.addEventListener('deviceorientation', handleOrientation, true);

    let rafId = 0;
    const step = (now: number) => {
      const tilt = tiltRef.current;
      const { w, h } = sizeRef.current;

      if (tilt.lastFrameTime === 0) {
        tilt.lastFrameTime = now;
      }
      const dt = Math.min((now - tilt.lastFrameTime) / 1000, 0.05);
      tilt.lastFrameTime = now;

      if (
        tilt.hasReading &&
        tilt.baseBeta !== null &&
        tilt.baseGamma !== null &&
        !pointerStateRef.current.isDown &&
        w > 0 &&
        h > 0
      ) {
        const effGamma = applyDeadZone(tilt.gamma - tilt.baseGamma);
        const effBeta = applyDeadZone(tilt.beta - tilt.baseBeta);

        if (effGamma !== 0 || effBeta !== 0) {
          const maxEff = TILT_MAX_DEG - TILT_DEAD_ZONE_DEG;
          const vxPx = (effGamma / maxEff) * TILT_MAX_SPEED_PX_PER_SEC;
          const vyPx = (effBeta / maxEff) * TILT_MAX_SPEED_PX_PER_SEC;

          const prevDot = { ...dotRef.current };
          const nextDot = {
            x: Math.min(1, Math.max(0, prevDot.x + (vxPx * dt) / w)),
            y: Math.min(1, Math.max(0, prevDot.y + (vyPx * dt) / h)),
          };

          const movedPx = Math.hypot((nextDot.x - prevDot.x) * w, (nextDot.y - prevDot.y) * h);
          if (movedPx >= 0.25) {
            if (!tilt.activeStroke) {
              tilt.activeStroke = true;
              strokesRef.current.push([prevDot, nextDot]);
            } else {
              const currentStroke = strokesRef.current[strokesRef.current.length - 1];
              if (currentStroke) {
                const lastPt = currentStroke[currentStroke.length - 1];
                const distFromLast = Math.hypot((nextDot.x - lastPt.x) * w, (nextDot.y - lastPt.y) * h);
                if (distFromLast >= 1.5) {
                  currentStroke.push(nextDot);
                }
              } else {
                strokesRef.current.push([prevDot, nextDot]);
              }
            }

            dotRef.current = nextDot;
            appendSegmentToTrail(prevDot, nextDot);
            renderCanvas();
          }
        }
      }

      rafId = window.requestAnimationFrame(step);
    };

    rafId = window.requestAnimationFrame(step);

    return () => {
      window.removeEventListener('deviceorientation', handleOrientation, true);
      window.cancelAnimationFrame(rafId);
      tiltRef.current.lastFrameTime = 0;
    };
  }, [motionEnabled, appendSegmentToTrail, renderCanvas]);

  // Keep canvas sized crisply to container and DPR
  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;

    const syncSize = () => {
      const rect = container.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(1, rect.width);
      const h = Math.max(1, rect.height);

      sizeRef.current = { w, h, dpr };
      canvas.width = Math.max(1, Math.round(w * dpr));
      canvas.height = Math.max(1, Math.round(h * dpr));

      rebuildTrailCanvas();
      renderCanvas();
    };

    syncSize();
    const observer = new ResizeObserver(syncSize);
    observer.observe(container);
    window.addEventListener('resize', syncSize);

    return () => {
      observer.disconnect();
      window.removeEventListener('resize', syncSize);
    };
  }, [rebuildTrailCanvas, renderCanvas]);

  const isInsideContainer = (clientX: number, clientY: number) => {
    const container = containerRef.current;
    if (!container) return false;
    const rect = container.getBoundingClientRect();
    return (
      clientX >= rect.left &&
      clientX <= rect.right &&
      clientY >= rect.top &&
      clientY <= rect.bottom
    );
  };

  const toNormalized = (clientX: number, clientY: number): Point => {
    const container = containerRef.current;
    if (!container) return { x: dotRef.current.x, y: dotRef.current.y };
    const rect = container.getBoundingClientRect();
    return {
      x: Math.min(1, Math.max(0, (clientX - rect.left) / rect.width)),
      y: Math.min(1, Math.max(0, (clientY - rect.top) / rect.height)),
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLElement>) => {
    if (needsMotionPermission) {
      void requestMotionPermission();
    }
    const inside = isInsideContainer(e.clientX, e.clientY);
    pointerStateRef.current = {
      isDown: true,
      startedInside: inside,
      downClient: { x: e.clientX, y: e.clientY },
      lastClient: { x: e.clientX, y: e.clientY },
      dragDistance: 0,
      activeHoverStroke: false,
    };
    tiltRef.current.activeStroke = false;
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLElement>) => {
    const state = pointerStateRef.current;
    const { w, h } = sizeRef.current;
    if (w === 0 || h === 0) return;

    const dxPx = e.clientX - state.lastClient.x;
    const dyPx = e.clientY - state.lastClient.y;
    const stepDist = Math.hypot(dxPx, dyPx);

    if (state.isDown) {
      state.dragDistance += stepDist;
      state.lastClient = { x: e.clientX, y: e.clientY };

      if (state.dragDistance < 2) return;

      const prevDot = { ...dotRef.current };
      const nextDot = state.startedInside
        ? toNormalized(e.clientX, e.clientY)
        : {
            x: Math.min(1, Math.max(0, prevDot.x + dxPx / w)),
            y: Math.min(1, Math.max(0, prevDot.y + dyPx / h)),
          };

      if (!state.activeHoverStroke) {
        state.activeHoverStroke = true;
        strokesRef.current.push([prevDot, nextDot]);
      } else {
        const currentStroke = strokesRef.current[strokesRef.current.length - 1];
        if (currentStroke) {
          currentStroke.push(nextDot);
        } else {
          strokesRef.current.push([prevDot, nextDot]);
        }
      }

      dotRef.current = nextDot;
      appendSegmentToTrail(prevDot, nextDot);
      renderCanvas();
      return;
    }

    // Mouse hover/move without pressing directly over the green shape
    if (e.pointerType === 'mouse') {
      const inside = isInsideContainer(e.clientX, e.clientY);
      if (!inside) {
        state.activeHoverStroke = false;
        return;
      }

      if (stepDist < 2 && !state.activeHoverStroke) return;

      const nextDot = toNormalized(e.clientX, e.clientY);
      if (!state.activeHoverStroke) {
        state.activeHoverStroke = true;
        dotRef.current = nextDot;
        strokesRef.current.push([nextDot]);
        appendSegmentToTrail(nextDot, nextDot);
      } else {
        const prevDot = { ...dotRef.current };
        const currentStroke = strokesRef.current[strokesRef.current.length - 1];
        if (currentStroke) {
          currentStroke.push(nextDot);
        } else {
          strokesRef.current.push([prevDot, nextDot]);
        }
        dotRef.current = nextDot;
        appendSegmentToTrail(prevDot, nextDot);
      }
      state.lastClient = { x: e.clientX, y: e.clientY };
      renderCanvas();
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLElement>) => {
    const state = pointerStateRef.current;
    const wasQuickTapInside =
      state.isDown && state.startedInside && state.dragDistance < DRAG_THRESHOLD_PX;

    state.isDown = false;
    state.startedInside = false;
    state.activeHoverStroke = false;
    state.dragDistance = 0;

    if (wasQuickTapInside && isInsideContainer(e.clientX, e.clientY)) {
      advanceShape();
    }
  };

  const handlePointerLeave = () => {
    const state = pointerStateRef.current;
    state.activeHoverStroke = false;
    state.isDown = false;
    state.startedInside = false;
    state.dragDistance = 0;
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      advanceShape();
    }
  };

  return (
    <main
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerLeave}
      onPointerLeave={handlePointerLeave}
      className="fixed inset-0 flex h-screen w-screen touch-none select-none flex-col items-center justify-center gap-6 overflow-hidden bg-white [-webkit-tap-highlight-color:transparent]"
      aria-label={`White screen with centered green ${currentShape}`}
    >
      <div
        ref={containerRef}
        role="button"
        tabIndex={0}
        onKeyDown={handleKeyDown}
        aria-label={`Green ${currentShape}. Tap to change shape, or tilt phone or move cursor to draw a white line.`}
        className="relative h-64 w-56 cursor-pointer select-none focus:outline-none focus-visible:ring-2 focus-visible:ring-green-700 focus-visible:ring-offset-4 sm:h-96 sm:w-80"
      >
        <canvas ref={canvasRef} className="pointer-events-none block h-full w-full" />
      </div>
      <button
        type="button"
        onPointerDown={(e) => e.stopPropagation()}
        onPointerUp={(e) => e.stopPropagation()}
        onClick={handleReset}
        className="cursor-pointer border-0 bg-green-500 px-6 py-2.5 text-sm font-semibold tracking-wider text-white uppercase transition-colors hover:bg-green-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-green-700 focus-visible:ring-offset-2 active:scale-95"
      >
        RESET
      </button>
    </main>
  );
}
