import React from 'react';
import { Columns, Plus, Rows, Trash2 } from 'lucide-react';
import type { SimpleTableData } from '../types/notion';
import {
  addSimpleTableColumn,
  addSimpleTableRow,
  deleteSimpleTableColumn,
  deleteSimpleTableRow,
  normalizeSimpleTableData,
  updateSimpleTableCell,
} from '../lib/notionParity';

interface SimpleTableBlockProps {
  blockId: string;
  tableData?: SimpleTableData;
  readOnly?: boolean;
  onChange: (nextTableData: SimpleTableData) => void;
}

export const SimpleTableBlock: React.FC<SimpleTableBlockProps> = ({
  blockId,
  tableData,
  readOnly = false,
  onChange,
}) => {
  const normalized = React.useMemo(() => normalizeSimpleTableData(tableData), [tableData]);
  const colCount = normalized.rows[0]?.length ?? 2;

  return (
    <div
      data-testid={`simple-table-block-${blockId}`}
      className="my-2 rounded-lg border border-black/[0.08] bg-white overflow-hidden dark:border-white/[0.09] dark:bg-[#1E1E1E]"
    >
      {/* Subtle Top Table Controls */}
      {!readOnly && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black/[0.06] bg-[#FAFAFA] px-3 py-1.5 text-[11.5px] text-[#6B6963] dark:border-white/[0.07] dark:bg-[#232322] dark:text-[#A3A29E]">
          <div className="flex items-center gap-3">
            <span className="font-medium text-[#37352F] dark:text-[#E6E5E1]">Simple Table</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">
              {normalized.rows.length}×{colCount}
            </span>
            <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={Boolean(normalized.hasColumnHeader)}
                onChange={(e) =>
                  onChange({
                    ...normalized,
                    hasColumnHeader: e.target.checked,
                  })
                }
                className="h-3.5 w-3.5 rounded accent-[#2383E2]"
              />
              <span>Header row</span>
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={Boolean(normalized.hasRowHeader)}
                onChange={(e) =>
                  onChange({
                    ...normalized,
                    hasRowHeader: e.target.checked,
                  })
                }
                className="h-3.5 w-3.5 rounded accent-[#2383E2]"
              />
              <span>Header column</span>
            </label>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              data-testid={`simple-table-add-row-${blockId}`}
              onClick={() => onChange(addSimpleTableRow(normalized))}
              className="inline-flex h-6 items-center gap-1 rounded border border-black/[0.08] bg-white px-2 text-[11px] font-medium text-[#37352F] whitespace-nowrap shrink-0 hover:bg-black/[0.04] dark:border-white/[0.1] dark:bg-[#2A2A29] dark:text-[#E6E5E1] dark:hover:bg-white/[0.08]"
            >
              <Rows className="h-3 w-3" />
              <span>+ Row</span>
            </button>
            <button
              type="button"
              data-testid={`simple-table-add-col-${blockId}`}
              onClick={() => onChange(addSimpleTableColumn(normalized))}
              className="inline-flex h-6 items-center gap-1 rounded border border-black/[0.08] bg-white px-2 text-[11px] font-medium text-[#37352F] whitespace-nowrap shrink-0 hover:bg-black/[0.04] dark:border-white/[0.1] dark:bg-[#2A2A29] dark:text-[#E6E5E1] dark:hover:bg-white/[0.08]"
            >
              <Columns className="h-3 w-3" />
              <span>+ Column</span>
            </button>
          </div>
        </div>
      )}

      {/* 2D Grid */}
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left text-[13px]">
          <tbody>
            {normalized.rows.map((row, rowIdx) => {
              const isHeaderRow = Boolean(normalized.hasColumnHeader) && rowIdx === 0;
              return (
                <tr
                  key={rowIdx}
                  className={`border-b border-black/[0.06] last:border-b-0 dark:border-white/[0.07] ${
                    isHeaderRow ? 'bg-[#F7F6F3] dark:bg-[#262625]' : ''
                  }`}
                >
                  {row.map((cell, colIdx) => {
                    const isHeaderCell =
                      isHeaderRow || (Boolean(normalized.hasRowHeader) && colIdx === 0);
                    return (
                      <td
                        key={colIdx}
                        className={`relative border-r border-black/[0.06] p-0 align-top last:border-r-0 dark:border-white/[0.07] ${
                          isHeaderCell
                            ? 'bg-[#F7F6F3]/80 font-semibold text-[#37352F] dark:bg-[#262625]/80 dark:text-[#F1F1EF]'
                            : 'text-[#37352F] dark:text-[#E6E5E1]'
                        }`}
                      >
                        <div className="group/cell flex items-center">
                          {readOnly ? (
                            <div className="min-h-[34px] w-full px-3 py-1.5 tabular-nums">
                              {cell || <span className="text-[#9B9A97]">—</span>}
                            </div>
                          ) : (
                            <input
                              type="text"
                              aria-label={`Table row ${rowIdx + 1} column ${colIdx + 1}`}
                              value={cell}
                              placeholder={
                                isHeaderRow ? `Column ${colIdx + 1}` : ''
                              }
                              onChange={(e) =>
                                onChange(updateSimpleTableCell(normalized, rowIdx, colIdx, e.target.value))
                              }
                              className={`min-h-[34px] w-full min-w-[110px] bg-transparent px-3 py-1.5 tabular-nums outline-none focus:bg-[#2383E2]/[0.05] ${
                                isHeaderCell ? 'font-semibold' : ''
                              }`}
                            />
                          )}
                          {!readOnly && rowIdx === 0 && colCount > 1 && (
                            <button
                              type="button"
                              aria-label={`Delete column ${colIdx + 1}`}
                              title={`Delete column ${colIdx + 1}`}
                              onClick={() => onChange(deleteSimpleTableColumn(normalized, colIdx))}
                              className="mr-1 hidden h-5 w-5 shrink-0 items-center justify-center rounded text-[#9B9A97] hover:bg-red-500/10 hover:text-red-600 group-hover/cell:flex dark:hover:text-red-400"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          )}
                        </div>
                      </td>
                    );
                  })}

                  {!readOnly && (
                    <td className="w-8 px-1 text-center align-middle">
                      {normalized.rows.length > 1 && (
                        <button
                          type="button"
                          aria-label={`Delete row ${rowIdx + 1}`}
                          title={`Delete row ${rowIdx + 1}`}
                          onClick={() => onChange(deleteSimpleTableRow(normalized, rowIdx))}
                          className="inline-flex h-6 w-6 items-center justify-center rounded text-[#9B9A97] opacity-60 transition-opacity hover:bg-red-500/10 hover:text-red-600 hover:opacity-100 dark:hover:text-red-400"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      )}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {!readOnly && (
        <button
          type="button"
          onClick={() => onChange(addSimpleTableRow(normalized))}
          className="flex w-full items-center justify-center gap-1 border-t border-black/[0.05] py-1 text-[11.5px] text-[#787774] transition-colors hover:bg-black/[0.025] hover:text-[#37352F] dark:border-white/[0.06] dark:text-[#9B9A97] dark:hover:bg-white/[0.04] dark:hover:text-white"
        >
          <Plus className="h-3 w-3" />
          <span>New row</span>
        </button>
      )}
    </div>
  );
};
