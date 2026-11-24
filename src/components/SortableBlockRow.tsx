import React from 'react';
import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import type { DraggableAttributes } from '@dnd-kit/core';
import type { SyntheticListenerMap } from '@dnd-kit/core/dist/hooks/utilities';

export interface SortableBlockRenderProps {
  setNodeRef: (node: HTMLElement | null) => void;
  style: React.CSSProperties;
  isDragging: boolean;
  isOver: boolean;
  handleAttributes: DraggableAttributes;
  handleListeners: SyntheticListenerMap | undefined;
}

interface SortableBlockRowProps {
  id: string;
  disabled?: boolean;
  children: (props: SortableBlockRenderProps) => React.ReactNode;
}

/**
 * Thin @dnd-kit/sortable bridge for individual BlockEditor rows.
 * Applies compositor-only transforms and exposes drag handle bindings
 * separately so typing, text selection, and multi-select remain unaffected.
 */
export const SortableBlockRow: React.FC<SortableBlockRowProps> = ({
  id,
  disabled = false,
  children,
}) => {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
    isOver,
  } = useSortable({ id, disabled });

  const style: React.CSSProperties = {
    transform: CSS.Translate.toString(transform),
    transition,
  };

  return (
    <>
      {children({
        setNodeRef,
        style,
        isDragging,
        isOver,
        handleAttributes: attributes,
        handleListeners: listeners,
      })}
    </>
  );
};
