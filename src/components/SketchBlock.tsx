import React, { useRef, useState } from 'react';
import { Eraser, PenTool, Undo2 } from 'lucide-react';
import type { CanvasInkPoint, CanvasInkStroke } from '../types/notion';
import { inkStrokeToSvgPath } from '../lib/beyondNotion';

interface SketchBlockProps {
  blockId: string;
  strokes: CanvasInkStroke[];
  height?: number;
  caption?: string;
  readOnly?: boolean;
  onChange: (patch: { sketchStrokes?: CanvasInkStroke[]; content?: string }) => void;
}

const INK_SWATCHES = [
  { color: '#37352F', label: 'Ink' },
  { color: '#2383E2', label: 'Cobalt' },
  { color: '#0F7B6C', label: 'Teal' },
  { color: '#D9730D', label: 'Amber' },
  { color: '#D44C47', label: 'Crimson' },
];

export function SketchBlock({
  blockId,
  strokes,
  height = 220,
  caption = '',
  readOnly = false,
  onChange,
}: SketchBlockProps) {
  const [inkColor, setInkColor] = useState<string>('#2383E2');
  const [strokeWidth, setStrokeWidth] = useState<number>(2.5);
  const [draftPoints, setDraftPoints] = useState<CanvasInkPoint[]>([]);
  const drawingRef = useRef(false);
  const svgRef = useRef<SVGSVGElement | null>(null);

  const liveStrokes = strokes.filter((s) => !s.deleted && s.points.length > 0);

  const toLocalPoint = (e: React.PointerEvent<SVGSVGElement>): CanvasInkPoint => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return {
      x: Math.max(0, Math.min(rect.width, Number((e.clientX - rect.left).toFixed(1)))),
      y: Math.max(0, Math.min(rect.height, Number((e.clientY - rect.top).toFixed(1)))),
    };
  };

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (readOnly || e.button !== 0) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    drawingRef.current = true;
    setDraftPoints([toLocalPoint(e)]);
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!drawingRef.current || readOnly) return;
    const pt = toLocalPoint(e);
    setDraftPoints((prev) => {
      const last = prev[prev.length - 1];
      if (last && Math.hypot(pt.x - last.x, pt.y - last.y) < 2) return prev;
      return [...prev, pt];
    });
  };

  const finishStroke = () => {
    if (!drawingRef.current) return;
    drawingRef.current = false;
    if (draftPoints.length >= 1) {
      const created: CanvasInkStroke = {
        id: `stk_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        color: inkColor,
        width: strokeWidth,
        points: draftPoints.length === 1 ? [draftPoints[0], { x: draftPoints[0].x + 0.5, y: draftPoints[0].y + 0.5 }] : draftPoints,
        hlc: `${Date.now()}`,
      };
      onChange({ sketchStrokes: [...strokes, created] });
    }
    setDraftPoints([]);
  };

  const handleUndoStroke = () => {
    if (readOnly || liveStrokes.length === 0) return;
    const lastLive = liveStrokes[liveStrokes.length - 1];
    onChange({
      sketchStrokes: strokes.map((s) => (s.id === lastLive.id ? { ...s, deleted: true } : s)),
    });
  };

  const handleClear = () => {
    if (readOnly || liveStrokes.length === 0) return;
    onChange({
      sketchStrokes: strokes.map((s) => ({ ...s, deleted: true })),
    });
  };

  return (
    <div
      data-testid={`sketch-block-${blockId}`}
      className="my-2 overflow-hidden rounded-lg border border-black/[0.08] bg-[#FCFCFB] dark:border-white/[0.1] dark:bg-[#1E1E1E]"
    >
      {!readOnly && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black/[0.06] bg-white px-3 py-1.5 text-xs dark:border-white/[0.08] dark:bg-[#242424]">
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1 font-medium text-[#5A5852] dark:text-[#C4C3BE]">
              <PenTool className="h-3.5 w-3.5 text-[#2383E2]" />
              Sketch Pad
            </span>
            <div className="flex items-center gap-1" role="radiogroup" aria-label="Ink color">
              {INK_SWATCHES.map((sw) => (
                <button
                  key={sw.color}
                  type="button"
                  aria-label={`Ink color ${sw.label}`}
                  aria-checked={inkColor === sw.color}
                  role="radio"
                  onClick={() => setInkColor(sw.color)}
                  className={`h-4 w-4 rounded-full border transition-transform ${
                    inkColor === sw.color ? 'scale-110 border-[#2383E2] ring-1 ring-[#2383E2]' : 'border-black/20 dark:border-white/25'
                  }`}
                  style={{ backgroundColor: sw.color }}
                />
              ))}
            </div>
            <select
              aria-label="Stroke thickness"
              value={strokeWidth}
              onChange={(e) => setStrokeWidth(Number(e.target.value))}
              className="rounded border border-black/[0.1] bg-transparent px-1.5 py-0.5 font-mono text-[11px] tabular-nums text-[#5A5852] outline-none dark:border-white/[0.14] dark:text-[#C4C3BE]"
            >
              <option value={1.75} className="bg-white dark:bg-[#242424]">Fine</option>
              <option value={2.5} className="bg-white dark:bg-[#242424]">Medium</option>
              <option value={4.5} className="bg-white dark:bg-[#242424]">Marker</option>
            </select>
          </div>

          <div className="flex items-center gap-1">
            <span className="mr-1 font-mono text-[11px] tabular-nums text-[#787774]">
              {liveStrokes.length} {liveStrokes.length === 1 ? 'stroke' : 'strokes'}
            </span>
            <button
              type="button"
              disabled={liveStrokes.length === 0}
              onClick={handleUndoStroke}
              aria-label="Undo last stroke"
              className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] text-[#5A5852] hover:bg-black/[0.05] disabled:opacity-40 dark:text-[#C4C3BE] dark:hover:bg-white/[0.08]"
            >
              <Undo2 className="h-3 w-3" />
              Undo
            </button>
            <button
              type="button"
              disabled={liveStrokes.length === 0}
              onClick={handleClear}
              aria-label="Clear sketch"
              className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] text-[#5A5852] hover:bg-black/[0.05] disabled:opacity-40 dark:text-[#C4C3BE] dark:hover:bg-white/[0.08]"
            >
              <Eraser className="h-3 w-3" />
              Clear
            </button>
          </div>
        </div>
      )}

      <svg
        ref={svgRef}
        data-testid={`sketch-svg-${blockId}`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishStroke}
        onPointerCancel={finishStroke}
        className={`block w-full touch-none select-none ${readOnly ? 'cursor-default' : 'cursor-crosshair'}`}
        style={{
          height: `${height}px`,
          backgroundImage: 'radial-gradient(circle, rgba(55,53,47,0.12) 1px, transparent 1px)',
          backgroundSize: '18px 18px',
        }}
      >
        {liveStrokes.map((s) => (
          <path
            key={s.id}
            d={inkStrokeToSvgPath(s.points)}
            fill="none"
            stroke={s.color}
            strokeWidth={s.width}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        ))}
        {draftPoints.length > 0 && (
          <path
            d={inkStrokeToSvgPath(draftPoints)}
            fill="none"
            stroke={inkColor}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}
      </svg>

      {!readOnly ? (
        <div className="border-t border-black/[0.06] bg-white px-3 py-1.5 dark:border-white/[0.08] dark:bg-[#242424]">
          <input
            type="text"
            aria-label="Sketch caption"
            value={caption}
            onChange={(e) => onChange({ content: e.target.value })}
            placeholder="Add sketch caption or architecture label..."
            className="w-full bg-transparent text-xs text-[#787774] outline-none placeholder:text-[#9B9A97] dark:text-[#B4B3AE]"
          />
        </div>
      ) : caption ? (
        <div className="border-t border-black/[0.06] px-3 py-1.5 text-xs text-[#787774] dark:border-white/[0.08]">
          {caption}
        </div>
      ) : null}
    </div>
  );
}
