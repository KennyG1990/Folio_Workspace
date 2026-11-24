import { useEffect, useRef, useState } from 'react';

export type PresenceStage = 'unmounted' | 'entering' | 'entered' | 'exiting';

export interface PresenceTransitionResult<T> {
  shouldRender: boolean;
  stage: PresenceStage;
  isExiting: boolean;
  retainedValue: T | null;
}

/**
 * Coordinates smooth enter (`entering -> entered`) and exit (`exiting -> unmounted`)
 * CSS transitions while retaining the last non-null payload during exit so panels
 * like Side-Peek can slide out gracefully without flashing empty content.
 */
export function usePresenceTransition<T = boolean>(
  activeValue: T | null | undefined | false,
  exitDurationMs: number = 175
): PresenceTransitionResult<T> {
  const isTruthy = Boolean(activeValue);
  const [stage, setStage] = useState<PresenceStage>(() =>
    isTruthy ? 'entered' : 'unmounted'
  );
  const [retainedValue, setRetainedValue] = useState<T | null>(() =>
    activeValue ? (activeValue as T) : null
  );
  const prevTruthyRef = useRef<boolean>(isTruthy);

  useEffect(() => {
    if (activeValue) {
      setRetainedValue(activeValue as T);
    }
  }, [activeValue]);

  useEffect(() => {
    let raf1 = 0;
    let raf2 = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const reducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (isTruthy) {
      if (!prevTruthyRef.current) {
        if (reducedMotion) {
          setStage('entered');
        } else {
          setStage('entering');
          raf1 = window.requestAnimationFrame(() => {
            raf2 = window.requestAnimationFrame(() => {
              setStage('entered');
            });
          });
        }
      } else {
        setStage('entered');
      }
    } else if (prevTruthyRef.current) {
      if (reducedMotion || exitDurationMs <= 0) {
        setStage('unmounted');
        setRetainedValue(null);
      } else {
        setStage('exiting');
        timer = setTimeout(() => {
          setStage('unmounted');
          setRetainedValue(null);
        }, exitDurationMs);
      }
    }

    prevTruthyRef.current = isTruthy;

    return () => {
      if (raf1) window.cancelAnimationFrame(raf1);
      if (raf2) window.cancelAnimationFrame(raf2);
      if (timer) clearTimeout(timer);
    };
  }, [isTruthy, exitDurationMs]);

  const effectiveRetained = activeValue ? (activeValue as T) : retainedValue;
  const shouldRender = isTruthy || stage === 'exiting';

  return {
    shouldRender,
    stage: isTruthy && stage === 'unmounted' ? 'entering' : stage,
    isExiting: !isTruthy && stage === 'exiting',
    retainedValue: effectiveRetained,
  };
}
