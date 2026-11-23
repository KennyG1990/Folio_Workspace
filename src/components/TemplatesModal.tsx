import React from 'react';
import { X } from 'lucide-react';
import { PAGE_TEMPLATES, type PageTemplate } from '../lib/seedData';

interface TemplatesModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectTemplate: (tpl: PageTemplate) => void;
}

export function TemplatesModal({ isOpen, onClose, onSelectTemplate }: TemplatesModalProps) {
  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-label="Workspace templates"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl overflow-hidden rounded-xl border border-black/[0.1] bg-white shadow-2xl dark:border-white/[0.12] dark:bg-[#222222]"
      >
        <div className="flex items-center justify-between border-b border-black/[0.08] px-5 py-3.5 dark:border-white/[0.08]">
          <div>
            <h2 className="text-sm font-semibold text-[#37352F] dark:text-white">
              Workspace Templates
            </h2>
            <p className="text-xs text-[#787774]">
              Create an encrypted, CRDT-synced page or database from a clean starting structure.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close templates"
            className="flex h-7 w-7 items-center justify-center rounded-md text-[#787774] hover:bg-black/[0.06] dark:hover:bg-white/[0.08]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="grid grid-cols-1 gap-3 p-5 sm:grid-cols-2">
          {PAGE_TEMPLATES.map((tpl) => (
            <button
              key={tpl.id}
              type="button"
              onClick={() => {
                onSelectTemplate(tpl);
                onClose();
              }}
              className="flex flex-col rounded-lg border border-black/[0.08] p-4 text-left transition-colors hover:bg-black/[0.025] dark:border-white/[0.1] dark:hover:bg-white/[0.04]"
            >
              <div className="flex items-center gap-2">
                <span className="text-xl leading-none">{tpl.icon}</span>
                <span className="text-sm font-semibold text-[#37352F] dark:text-white">
                  {tpl.name}
                </span>
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-[#787774] dark:text-[#9B9A97]">
                {tpl.description}
              </p>
              <span className="mt-3 text-[11px] font-medium text-[#2383E2]">
                Use {tpl.pageType === 'database' ? 'Database Template' : 'Page Template'} →
              </span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
