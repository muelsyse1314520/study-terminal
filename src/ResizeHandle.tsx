import { useEffect, useRef, useState } from "react";
export function useSavedSize(
  key: string,
  initial: number,
  min: number,
  max: number,
) {
  const [size, setSize] = useState(() => {
    try {
      const saved = Number(localStorage.getItem(key));
      return saved >= min && saved <= max ? saved : initial;
    } catch {
      return initial;
    }
  });
  const change = (value: number) => {
    const next = Math.min(max, Math.max(min, value));
    setSize(next);
    try {
      localStorage.setItem(key, String(next));
    } catch {}
  };
  return [size, change] as const;
}
export function ResizeHandle({
  label,
  axis,
  value,
  min,
  max,
  change,
}: {
  label: string;
  axis: "x" | "y";
  value: number;
  min: number;
  max: number;
  change: (n: number) => void;
}) {
  const drag = useRef<{ pointer: number; at: number; size: number } | null>(
    null,
  );
  useEffect(
    () => () => {
      drag.current = null;
    },
    [],
  );
  return (
    <div
      className={"resize-handle resize-" + axis}
      role="separator"
      tabIndex={0}
      aria-label={label}
      aria-orientation={axis === "x" ? "vertical" : "horizontal"}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={Math.round(value)}
      title={label + "（拖动或使用方向键）"}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        drag.current = {
          pointer: e.pointerId,
          at: axis === "x" ? e.clientX : e.clientY,
          size: value,
        };
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (d && d.pointer === e.pointerId)
          change(
            Math.min(
              max,
              Math.max(
                min,
                d.size + d.at - (axis === "x" ? e.clientX : e.clientY),
              ),
            ),
          );
      }}
      onPointerUp={(e) => {
        drag.current = null;
        if (e.currentTarget.hasPointerCapture(e.pointerId))
          e.currentTarget.releasePointerCapture(e.pointerId);
      }}
      onLostPointerCapture={() => {
        drag.current = null;
      }}
      onKeyDown={(e) => {
        const lower = axis === "x" ? "ArrowRight" : "ArrowDown",
          higher = axis === "x" ? "ArrowLeft" : "ArrowUp";
        if ([lower, higher, "Home", "End"].includes(e.key)) {
          e.preventDefault();
          change(
            e.key === "Home"
              ? min
              : e.key === "End"
                ? max
                : Math.min(
                    max,
                    Math.max(min, value + (e.key === higher ? 20 : -20)),
                  ),
          );
        }
      }}
    />
  );
}
