import React from 'react';
import {
  AlertCircle,
  Calendar as CalendarIcon,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  FileSpreadsheet,
  Plus,
  Settings2,
} from 'lucide-react';
import type {
  DatabaseFormConfig,
  DatabaseProperty,
  DatabaseRow,
  DatabaseRowTemplate,
  NotionDatabase,
  PropertyValue,
} from '../types/notion';
import {
  buildCalendarMonthGrid,
  buildCalendarWeekGrid,
  validateDatabaseFormSubmission,
} from '../lib/notionParity';
import { getRowDisplayTitle } from '../lib/beyondNotion';

// ---------------------------------------------------------------------------
// 1. Month / Week Database Calendar View
// ---------------------------------------------------------------------------

interface DatabaseCalendarViewProps {
  database: NotionDatabase;
  rows: DatabaseRow[];
  readOnly?: boolean;
  onOpenRow: (rowId: string) => void;
  onAddRowOnDate?: (isoDate: string, datePropId: string) => void;
  onUpdateRowDate?: (rowId: string, datePropId: string, nextIsoDate: string) => void;
}

const WEEKDAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

export const DatabaseCalendarView: React.FC<DatabaseCalendarViewProps> = ({
  database,
  rows,
  readOnly = false,
  onOpenRow,
  onAddRowOnDate,
  onUpdateRowDate,
}) => {
  const dateProps = React.useMemo(
    () =>
      database.properties.filter(
        (p) => p.type === 'date' || p.type === 'created_time' || p.type === 'last_edited_time'
      ),
    [database.properties]
  );

  const [selectedDatePropId, setSelectedDatePropId] = React.useState<string>(
    dateProps[0]?.id ?? ''
  );

  React.useEffect(() => {
    if (!dateProps.some((p) => p.id === selectedDatePropId)) {
      setSelectedDatePropId(dateProps[0]?.id ?? '');
    }
  }, [dateProps, selectedDatePropId]);

  const initialAnchor = React.useMemo(() => {
    // Anchor calendar to first scheduled row date if available so users immediately see their items
    if (selectedDatePropId) {
      for (const r of rows) {
        const v = String(r.properties[selectedDatePropId] ?? '');
        const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v);
        if (m) {
          return {
            year: Number(m[1]),
            monthIndex: Number(m[2]) - 1,
            isoDate: `${m[1]}-${m[2]}-${m[3]}`,
          };
        }
      }
    }
    const now = new Date();
    return {
      year: now.getUTCFullYear(),
      monthIndex: now.getUTCMonth(),
      isoDate: now.toISOString().slice(0, 10),
    };
  }, [rows, selectedDatePropId]);

  const [mode, setMode] = React.useState<'month' | 'week'>('month');
  const [cursorYear, setCursorYear] = React.useState<number>(initialAnchor.year);
  const [cursorMonth, setCursorMonth] = React.useState<number>(initialAnchor.monthIndex);
  const [cursorWeekIso, setCursorWeekIso] = React.useState<string>(initialAnchor.isoDate);
  const [dragRowId, setDragRowId] = React.useState<string | null>(null);

  const todayIso = React.useMemo(() => new Date().toISOString().slice(0, 10), []);

  const gridModel = React.useMemo(() => {
    if (!selectedDatePropId) {
      return { cells: [], unscheduledRows: rows, headerLabel: '' };
    }
    if (mode === 'week') {
      return buildCalendarWeekGrid({
        anchorDateIso: cursorWeekIso,
        rows,
        datePropId: selectedDatePropId,
        todayIso,
      });
    }
    return buildCalendarMonthGrid({
      year: cursorYear,
      monthIndex0: cursorMonth,
      rows,
      datePropId: selectedDatePropId,
      todayIso,
    });
  }, [cursorMonth, cursorWeekIso, cursorYear, mode, rows, selectedDatePropId, todayIso]);

  const { cells, unscheduledRows } = gridModel;

  const stepPrev = () => {
    if (mode === 'week') {
      const d = new Date(`${cursorWeekIso}T12:00:00Z`);
      d.setUTCDate(d.getUTCDate() - 7);
      const iso = d.toISOString().slice(0, 10);
      setCursorWeekIso(iso);
      setCursorYear(d.getUTCFullYear());
      setCursorMonth(d.getUTCMonth());
    } else if (cursorMonth === 0) {
      setCursorMonth(11);
      setCursorYear((y) => y - 1);
    } else {
      setCursorMonth((m) => m - 1);
    }
  };

  const stepNext = () => {
    if (mode === 'week') {
      const d = new Date(`${cursorWeekIso}T12:00:00Z`);
      d.setUTCDate(d.getUTCDate() + 7);
      const iso = d.toISOString().slice(0, 10);
      setCursorWeekIso(iso);
      setCursorYear(d.getUTCFullYear());
      setCursorMonth(d.getUTCMonth());
    } else if (cursorMonth === 11) {
      setCursorMonth(0);
      setCursorYear((y) => y + 1);
    } else {
      setCursorMonth((m) => m + 1);
    }
  };

  const jumpToday = () => {
    const now = new Date();
    setCursorYear(now.getUTCFullYear());
    setCursorMonth(now.getUTCMonth());
    setCursorWeekIso(now.toISOString().slice(0, 10));
  };

  if (!selectedDatePropId) {
    return (
      <div
        data-testid="database-calendar-empty"
        className="rounded-lg border border-black/[0.08] bg-[#FAFAFA] p-6 text-center text-xs text-[#6B6963] dark:border-white/[0.09] dark:bg-[#202020] dark:text-[#A3A29E]"
      >
        Add a Date property to this database to plot items on a Month or Week calendar.
      </div>
    );
  }

  const activeDateProp = database.properties.find((p) => p.id === selectedDatePropId);
  const canEditDates = !readOnly && activeDateProp?.type === 'date';

  return (
    <div
      data-testid="database-calendar-view"
      className="overflow-hidden rounded-lg border border-black/[0.08] bg-white dark:border-white/[0.09] dark:bg-[#1E1E1E]"
    >
      {/* Calendar Header Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black/[0.07] bg-[#FBFBFA] px-4 py-2.5 dark:border-white/[0.08] dark:bg-[#232322]">
        <div className="flex items-center gap-2">
          <CalendarIcon className="h-4 w-4 text-[#787774]" />
          <span className="text-sm font-semibold text-[#37352F] dark:text-[#F1F1EF]">
            {MONTH_NAMES[cursorMonth]} <span className="tabular-nums">{cursorYear}</span>
          </span>
          {dateProps.length > 1 && (
            <select
              aria-label="Calendar date property"
              value={selectedDatePropId}
              onChange={(e) => setSelectedDatePropId(e.target.value)}
              className="ml-2 h-7 rounded border border-black/[0.1] bg-white px-2 text-xs text-[#5A5852] outline-none dark:border-white/[0.12] dark:bg-[#1B1B1A] dark:text-[#C8C7C3]"
            >
              {dateProps.map((dp) => (
                <option key={dp.id} value={dp.id}>
                  by {dp.name}
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {/* Month / Week Segmented Control */}
          <div className="flex items-center gap-0.5 rounded-md bg-black/[0.05] p-0.5 dark:bg-white/[0.08]">
            {(['month', 'week'] as const).map((m) => (
              <button
                key={m}
                type="button"
                data-testid={`calendar-mode-${m}`}
                onClick={() => setMode(m)}
                className={`rounded px-2.5 py-1 text-xs font-medium capitalize whitespace-nowrap shrink-0 transition-colors ${
                  mode === m
                    ? 'bg-white text-[#37352F] shadow-2xs dark:bg-[#2E2E2C] dark:text-white'
                    : 'text-[#6B6963] hover:text-[#37352F] dark:text-[#A8A7A2] dark:hover:text-white'
                }`}
              >
                {m}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-0.5">
            <button
              type="button"
              aria-label="Previous calendar period"
              onClick={stepPrev}
              className="flex h-7 w-7 items-center justify-center rounded border border-black/[0.08] bg-white text-[#5A5852] hover:bg-black/[0.04] dark:border-white/[0.1] dark:bg-[#2A2A29] dark:text-[#C8C7C3]"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={jumpToday}
              className="h-7 rounded border border-black/[0.08] bg-white px-2.5 text-xs font-medium text-[#37352F] whitespace-nowrap shrink-0 hover:bg-black/[0.04] dark:border-white/[0.1] dark:bg-[#2A2A29] dark:text-[#E6E5E1]"
            >
              Today
            </button>
            <button
              type="button"
              aria-label="Next calendar period"
              onClick={stepNext}
              className="flex h-7 w-7 items-center justify-center rounded border border-black/[0.08] bg-white text-[#5A5852] hover:bg-black/[0.04] dark:border-white/[0.1] dark:bg-[#2A2A29] dark:text-[#C8C7C3]"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Weekday Header */}
      <div className="grid grid-cols-7 border-b border-black/[0.06] bg-[#FAFAFA] text-center text-[11px] font-medium text-[#787774] dark:border-white/[0.07] dark:bg-[#222221] dark:text-[#9B9A97]">
        {WEEKDAY_LABELS.map((wd) => (
          <div key={wd} className="border-r border-black/[0.04] py-1.5 last:border-r-0 dark:border-white/[0.05]">
            {wd}
          </div>
        ))}
      </div>

      {/* Calendar Grid */}
      <div className="grid grid-cols-7">
        {cells.map((cell) => (
          <div
            key={cell.dateIso}
            data-testid={`calendar-day-${cell.dateIso}`}
            onDragOver={(e) => {
              if (canEditDates) e.preventDefault();
            }}
            onDrop={(e) => {
              if (!canEditDates || !dragRowId || !onUpdateRowDate) return;
              e.preventDefault();
              onUpdateRowDate(dragRowId, selectedDatePropId, cell.dateIso);
              setDragRowId(null);
            }}
            className={`group/day flex flex-col border-r border-b border-black/[0.055] p-1.5 transition-colors last:border-r-0 dark:border-white/[0.06] ${
              mode === 'week' ? 'min-h-[190px]' : 'min-h-[96px]'
            } ${
              cell.isCurrentMonth
                ? 'bg-white dark:bg-[#1E1E1E]'
                : 'bg-[#FAFAFA]/75 text-[#9B9A97] dark:bg-[#181818]'
            }`}
          >
            <div className="mb-1 flex items-center justify-between">
              <span
                className={`inline-flex h-5 min-w-[20px] items-center justify-center rounded px-1 font-mono text-[11px] tabular-nums ${
                  cell.isToday
                    ? 'bg-[#2383E2] font-semibold text-white'
                    : cell.isCurrentMonth
                      ? 'text-[#5A5852] dark:text-[#C8C7C3]'
                      : 'text-[#A8A7A2] dark:text-[#666560]'
                }`}
              >
                {cell.dayOfMonth}
              </span>

              {canEditDates && onAddRowOnDate && (
                <button
                  type="button"
                  aria-label={`Add item on ${cell.dateIso}`}
                  onClick={() => onAddRowOnDate(cell.dateIso, selectedDatePropId)}
                  className="hidden h-5 w-5 items-center justify-center rounded text-[#787774] hover:bg-black/[0.06] hover:text-[#37352F] group-hover/day:flex dark:hover:bg-white/[0.08] dark:hover:text-white"
                >
                  <Plus className="h-3 w-3" />
                </button>
              )}
            </div>

            <div className="space-y-1">
              {cell.rows.map((row) => (
                <button
                  key={row.id}
                  type="button"
                  draggable={canEditDates}
                  onDragStart={() => {
                    if (canEditDates) setDragRowId(row.id);
                  }}
                  onClick={() => onOpenRow(row.id)}
                  className="flex w-full items-center gap-1 truncate rounded border border-black/[0.08] bg-[#F7F6F3] px-1.5 py-1 text-left text-[11.5px] font-medium text-[#37352F] hover:border-[#2383E2] dark:border-white/[0.1] dark:bg-[#292928] dark:text-[#E6E5E1]"
                >
                  <span className="shrink-0 text-[11px]">{row.icon || '📄'}</span>
                  <span className="truncate">{getRowDisplayTitle(row, database)}</span>
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>

      {/* Unscheduled Items Footer */}
      {unscheduledRows.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 border-t border-black/[0.06] bg-[#FAFAFA] px-3.5 py-2 text-xs text-[#6B6963] dark:border-white/[0.07] dark:bg-[#222221] dark:text-[#A3A29E]">
          <span className="font-medium tabular-nums">
            Unscheduled ({unscheduledRows.length}):
          </span>
          {unscheduledRows.slice(0, 6).map((r) => (
            <button
              key={r.id}
              type="button"
              onClick={() => onOpenRow(r.id)}
              className="underline decoration-black/25 underline-offset-2 hover:text-[#37352F] dark:decoration-white/25 dark:hover:text-white"
            >
              {getRowDisplayTitle(r, database)}
            </button>
          ))}
        </div>
      )}
    </div>
  );
};

// ---------------------------------------------------------------------------
// 2. Native Database Intake Form View (`'form'`)
// ---------------------------------------------------------------------------

interface DatabaseFormViewProps {
  database: NotionDatabase;
  readOnly?: boolean;
  onSubmitRow: (initialProps: Record<string, PropertyValue>) => string | void;
  onUpdateFormConfig?: (nextConfig: DatabaseFormConfig) => void;
}

const NON_INPUT_FORM_TYPES = new Set([
  'formula',
  'rollup',
  'button',
  'unique_id',
  'created_time',
  'last_edited_time',
]);

export const DatabaseFormView: React.FC<DatabaseFormViewProps> = ({
  database,
  readOnly = false,
  onSubmitRow,
  onUpdateFormConfig,
}) => {
  const formConfig: DatabaseFormConfig = database.formConfig ?? {
    title: `${database.title} Intake Form`,
    description: database.description || 'Submit a structured entry directly into this database.',
    submitLabel: 'Submit Entry',
    requiredPropIds: [],
    hiddenPropIds: [],
    fields: [],
  };

  const requiredSet = React.useMemo(
    () => new Set(formConfig.requiredPropIds ?? []),
    [formConfig.requiredPropIds]
  );

  const hiddenSet = React.useMemo(
    () => new Set(formConfig.hiddenPropIds ?? []),
    [formConfig.hiddenPropIds]
  );

  const editableProps = React.useMemo(
    () => database.properties.filter((p) => !NON_INPUT_FORM_TYPES.has(p.type)),
    [database.properties]
  );

  const visibleFormProps = React.useMemo(
    () => editableProps.filter((p) => p.type === 'title' || !hiddenSet.has(p.id)),
    [editableProps, hiddenSet]
  );

  const [values, setValues] = React.useState<Record<string, PropertyValue>>(() => {
    const init: Record<string, PropertyValue> = {};
    for (const p of editableProps) {
      if (p.type === 'checkbox') init[p.id] = false;
      else if (p.type === 'status' || p.type === 'select') init[p.id] = p.options?.[0] ?? '';
      else init[p.id] = '';
    }
    return init;
  });
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [submittedBanner, setSubmittedBanner] = React.useState<string | null>(null);
  const [showBuilder, setShowBuilder] = React.useState(false);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const validation = validateDatabaseFormSubmission(database, values, formConfig);
    if (!validation.ok) {
      setErrors(validation.fieldErrors);
      setSubmittedBanner(null);
      return;
    }
    setErrors({});
    onSubmitRow(validation.cleanedProperties);
    setSubmittedBanner(formConfig.confirmationMessage || 'Entry recorded in database.');
    // Reset text/title fields cleanly for next intake
    const nextVals: Record<string, PropertyValue> = {};
    for (const p of editableProps) {
      if (p.type === 'checkbox') nextVals[p.id] = false;
      else if (p.type === 'status' || p.type === 'select') nextVals[p.id] = p.options?.[0] ?? '';
      else nextVals[p.id] = '';
    }
    setValues(nextVals);
  };

  const renderFieldInput = (prop: DatabaseProperty) => {
    const val = values[prop.id];
    if (prop.type === 'checkbox') {
      return (
        <label className="inline-flex items-center gap-2 text-sm text-[#37352F] dark:text-[#E6E5E1]">
          <input
            type="checkbox"
            checked={Boolean(val)}
            onChange={(e) => setValues((prev) => ({ ...prev, [prop.id]: e.target.checked }))}
            className="h-4 w-4 rounded accent-[#2383E2]"
          />
          <span>Yes</span>
        </label>
      );
    }
    if (prop.type === 'status' || prop.type === 'select') {
      const opts = prop.options ?? ['Option A', 'Option B'];
      return (
        <select
          id={`form-field-${prop.id}`}
          value={String(val ?? '')}
          onChange={(e) => setValues((prev) => ({ ...prev, [prop.id]: e.target.value }))}
          className="h-9 w-full rounded-md border border-black/[0.12] bg-white px-3 text-sm text-[#37352F] outline-none focus:border-[#2383E2] dark:border-white/[0.14] dark:bg-[#191919] dark:text-[#E6E5E1]"
        >
          <option value="">Select an option...</option>
          {opts.map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </select>
      );
    }
    if (prop.type === 'date') {
      return (
        <input
          id={`form-field-${prop.id}`}
          type="date"
          value={String(val ?? '')}
          onChange={(e) => setValues((prev) => ({ ...prev, [prop.id]: e.target.value }))}
          className="h-9 w-full rounded-md border border-black/[0.12] bg-white px-3 text-sm tabular-nums text-[#37352F] outline-none focus:border-[#2383E2] dark:border-white/[0.14] dark:bg-[#191919] dark:text-[#E6E5E1]"
        />
      );
    }
    if (prop.type === 'number') {
      return (
        <input
          id={`form-field-${prop.id}`}
          type="number"
          value={val === '' || val === undefined ? '' : Number(val)}
          onChange={(e) =>
            setValues((prev) => ({
              ...prev,
              [prop.id]: e.target.value === '' ? '' : Number(e.target.value),
            }))
          }
          className="h-9 w-full rounded-md border border-black/[0.12] bg-white px-3 font-mono text-sm tabular-nums text-[#37352F] outline-none focus:border-[#2383E2] dark:border-white/[0.14] dark:bg-[#191919] dark:text-[#E6E5E1]"
        />
      );
    }
    return (
      <input
        id={`form-field-${prop.id}`}
        type={prop.type === 'email' ? 'email' : prop.type === 'url' ? 'url' : 'text'}
        data-testid={`db-form-input-${prop.id}`}
        value={Array.isArray(val) ? val.join(', ') : String(val ?? '')}
        placeholder={
          prop.type === 'email'
            ? 'name@company.com'
            : prop.type === 'url'
              ? 'https://...'
              : prop.type === 'phone'
                ? '+1 (555) 010-2000'
                : `Enter ${prop.name.toLowerCase()}...`
        }
        onChange={(e) => {
          setValues((prev) => ({
            ...prev,
            [prop.id]:
              prop.type === 'files' || prop.type === 'multi_select'
                ? e.target.value
                    .split(',')
                    .map((s) => s.trim())
                    .filter(Boolean)
                : e.target.value,
          }));
          if (errors[prop.id]) {
            setErrors((prev) => {
              const next = { ...prev };
              delete next[prop.id];
              return next;
            });
          }
        }}
        className="h-9 w-full rounded-md border border-black/[0.12] bg-white px-3 text-sm text-[#37352F] outline-none focus:border-[#2383E2] dark:border-white/[0.14] dark:bg-[#191919] dark:text-[#E6E5E1]"
      />
    );
  };

  return (
    <div
      data-testid="database-form-view"
      className="mx-auto max-w-2xl rounded-xl border border-black/[0.08] bg-white p-6 dark:border-white/[0.09] dark:bg-[#1E1E1E]"
    >
      <div className="mb-5 flex items-start justify-between gap-4 border-b border-black/[0.06] pb-4 dark:border-white/[0.07]">
        <div>
          <div className="flex items-center gap-2">
            <FileSpreadsheet className="h-4 w-4 text-[#2383E2]" />
            <h3 className="text-lg font-semibold text-[#37352F] dark:text-[#F1F1EF]">
              {formConfig.title || `${database.title} Form`}
            </h3>
          </div>
          {formConfig.description && (
            <p className="mt-1 text-xs leading-relaxed text-[#6B6963] dark:text-[#A3A29E]">
              {formConfig.description}
            </p>
          )}
        </div>

        {!readOnly && onUpdateFormConfig && (
          <button
            type="button"
            data-testid="db-form-configure-btn"
            onClick={() => setShowBuilder((v) => !v)}
            className="inline-flex h-7 items-center gap-1.5 rounded-md border border-black/[0.08] bg-[#FAFAFA] px-2.5 text-xs font-medium text-[#5A5852] whitespace-nowrap shrink-0 hover:bg-black/[0.05] dark:border-white/[0.1] dark:bg-[#262625] dark:text-[#C8C7C3]"
          >
            <Settings2 className="h-3.5 w-3.5" />
            <span>{showBuilder ? 'Close Builder' : 'Form Settings'}</span>
          </button>
        )}
      </div>

      {showBuilder && !readOnly && onUpdateFormConfig && (
        <div className="mb-5 space-y-2.5 rounded-lg border border-black/[0.08] bg-[#FAFAFA] p-3.5 text-xs dark:border-white/[0.09] dark:bg-[#252524]">
          <div className="font-medium text-[#37352F] dark:text-[#F1F1EF]">
            Field visibility &amp; required rules
          </div>
          <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
            {editableProps.map((prop) => {
              const isTitle = prop.type === 'title';
              const isRequired = isTitle ? true : requiredSet.has(prop.id);
              const isHidden = !isTitle && hiddenSet.has(prop.id);
              return (
                <div
                  key={prop.id}
                  className="flex items-center justify-between rounded border border-black/[0.06] bg-white px-2.5 py-1.5 dark:border-white/[0.08] dark:bg-[#1C1C1B]"
                >
                  <span className="truncate font-medium text-[#37352F] dark:text-[#E6E5E1]">
                    {prop.name}
                  </span>
                  <div className="flex items-center gap-2.5 shrink-0">
                    <label className="inline-flex items-center gap-1 text-[11px] text-[#6B6963] dark:text-[#A3A29E]">
                      <input
                        type="checkbox"
                        disabled={isTitle}
                        checked={isRequired}
                        onChange={(e) => {
                          const curReq = formConfig.requiredPropIds ?? [];
                          const nextReq = e.target.checked
                            ? Array.from(new Set([...curReq, prop.id]))
                            : curReq.filter((id) => id !== prop.id);
                          onUpdateFormConfig({
                            ...formConfig,
                            requiredPropIds: nextReq,
                          });
                        }}
                        className="h-3 w-3 accent-[#2383E2]"
                      />
                      <span>Req</span>
                    </label>
                    {!isTitle && (
                      <label className="inline-flex items-center gap-1 text-[11px] text-[#6B6963] dark:text-[#A3A29E]">
                        <input
                          type="checkbox"
                          checked={!isHidden}
                          onChange={(e) => {
                            const curHid = formConfig.hiddenPropIds ?? [];
                            const nextHid = !e.target.checked
                              ? Array.from(new Set([...curHid, prop.id]))
                              : curHid.filter((id) => id !== prop.id);
                            onUpdateFormConfig({
                              ...formConfig,
                              hiddenPropIds: nextHid,
                            });
                          }}
                          className="h-3 w-3 accent-[#2383E2]"
                        />
                        <span>Show</span>
                      </label>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {submittedBanner && (
        <div
          role="status"
          data-testid="db-form-success-banner"
          className="mb-4 flex items-center gap-2 rounded-md border border-emerald-600/25 bg-emerald-500/[0.08] px-3 py-2 text-xs text-emerald-800 dark:text-emerald-300"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{submittedBanner}</span>
        </div>
      )}

      <form onSubmit={handleSubmit} noValidate className="space-y-4">
        {visibleFormProps.map((prop) => {
          const fieldMeta = formConfig.fields?.find((f) => f.propId === prop.id);
          const isRequired = prop.type === 'title' ? true : requiredSet.has(prop.id);
          const fieldErr = errors[prop.id];
          return (
            <div key={prop.id} className="space-y-1">
              <label
                htmlFor={`form-field-${prop.id}`}
                className="block text-xs font-medium text-[#37352F] dark:text-[#E6E5E1]"
              >
                {fieldMeta?.label || prop.name}
                {isRequired && <span className="ml-1 text-red-600 dark:text-red-400">*</span>}
              </label>
              {renderFieldInput(prop)}
              {fieldErr && (
                <div
                  role="alert"
                  data-testid={`db-form-error-${prop.id}`}
                  className="flex items-center gap-1 text-xs text-red-600 dark:text-red-400"
                >
                  <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                  <span>{fieldErr}</span>
                </div>
              )}
            </div>
          );
        })}

        <div className="pt-2">
          <button
            type="submit"
            disabled={readOnly}
            data-testid="db-form-submit-btn"
            className="inline-flex h-9 items-center justify-center rounded-lg bg-[#2383E2] px-4 text-xs font-semibold text-white whitespace-nowrap shrink-0 transition-colors hover:bg-[#1B6EC2] disabled:opacity-50"
          >
            {formConfig.submitLabel || 'Submit Entry'}
          </button>
        </div>
      </form>
    </div>
  );
};

// ---------------------------------------------------------------------------
// 3. Split `New | ▾` Database Row Templates Menu
// ---------------------------------------------------------------------------

interface DatabaseTemplatesMenuProps {
  database: NotionDatabase;
  onAddBlankRow: () => void;
  onAddFromTemplate: (template: DatabaseRowTemplate) => void;
  onSaveNewTemplate?: (template: DatabaseRowTemplate) => void;
}

export const DatabaseTemplatesMenu: React.FC<DatabaseTemplatesMenuProps> = ({
  database,
  onAddBlankRow,
  onAddFromTemplate,
  onSaveNewTemplate,
}) => {
  const [open, setOpen] = React.useState(false);
  const [creating, setCreating] = React.useState(false);
  const [tplName, setTplName] = React.useState('');
  const [tplIcon, setTplIcon] = React.useState('📋');
  const [tplBody, setTplBody] = React.useState('## Context\n\n- [ ] Action item');
  const menuRef = React.useRef<HTMLDivElement | null>(null);

  React.useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setOpen(false);
        setCreating(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    return () => window.removeEventListener('mousedown', onPointerDown);
  }, [open]);

  const templates = database.templates ?? [];
  const statusProp = database.properties.find((p) => p.type === 'status' || p.type === 'select');

  return (
    <div ref={menuRef} className="relative inline-flex items-center">
      <button
        type="button"
        data-testid="db-primary-new-btn"
        onClick={onAddBlankRow}
        className="inline-flex h-8 items-center gap-1 rounded-l-xl bg-[#2383E2] pl-3 pr-2.5 text-[12.5px] font-medium text-white whitespace-nowrap shrink-0 transition-colors hover:bg-[#1B70C5]"
      >
        <Plus className="h-3.5 w-3.5" />
        <span>New</span>
      </button>
      <button
        type="button"
        data-testid="db-templates-dropdown-btn"
        aria-label="New row templates"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="inline-flex h-8 items-center justify-center rounded-r-xl border-l border-white/20 bg-[#2383E2] px-2 text-white transition-colors hover:bg-[#1B70C5]"
      >
        <ChevronDown className="h-3.5 w-3.5" />
      </button>

      {open && (
        <div
          role="menu"
          aria-label="Database row templates"
          data-testid="db-templates-popover"
          className="absolute right-0 top-9.5 z-40 w-72 rounded-xl border border-black/[0.09] bg-white p-2 text-xs shadow-xl dark:border-white/[0.12] dark:bg-[#252524]"
        >
          <div className="px-2 py-1 text-[11px] font-medium text-[#787774] dark:text-[#9B9A97]">
            Row templates
          </div>

          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onAddBlankRow();
              setOpen(false);
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[#37352F] hover:bg-black/[0.045] dark:text-[#E6E5E1] dark:hover:bg-white/[0.07]"
          >
            <span>📄</span>
            <span>Empty row</span>
          </button>

          {templates.map((tpl) => (
            <button
              key={tpl.id}
              type="button"
              role="menuitem"
              data-testid={`db-use-template-${tpl.id}`}
              onClick={() => {
                onAddFromTemplate(tpl);
                setOpen(false);
              }}
              className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-[#37352F] hover:bg-black/[0.045] dark:text-[#E6E5E1] dark:hover:bg-white/[0.07]"
            >
              <span className="flex min-w-0 items-center gap-2">
                <span>{tpl.icon || '📋'}</span>
                <span className="truncate font-medium">{tpl.name}</span>
              </span>
              <span className="text-[10.5px] text-[#787774]">Use</span>
            </button>
          ))}

          {onSaveNewTemplate && (
            <div className="mt-1.5 border-t border-black/[0.07] pt-1.5 dark:border-white/[0.08]">
              {!creating ? (
                <button
                  type="button"
                  data-testid="db-new-template-btn"
                  onClick={() => setCreating(true)}
                  className="flex w-full items-center gap-1.5 rounded-lg px-2 py-1.5 font-medium text-[#2383E2] hover:bg-[#2383E2]/[0.08] dark:text-[#6CB2F7]"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>New template</span>
                </button>
              ) : (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!tplName.trim()) return;
                    const defaultProps: Record<string, PropertyValue> = {
                      title: tplName.trim(),
                    };
                    if (statusProp?.options?.[0]) {
                      defaultProps[statusProp.id] = statusProp.options[0];
                    }
                    const created: DatabaseRowTemplate = {
                      id: `tpl_${Date.now().toString(36)}`,
                      name: tplName.trim(),
                      icon: tplIcon || '📋',
                      defaultProperties: defaultProps,
                      bodyMarkdown: tplBody,
                    };
                    onSaveNewTemplate(created);
                    setTplName('');
                    setCreating(false);
                  }}
                  className="space-y-2 p-1"
                >
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      aria-label="Template icon"
                      value={tplIcon}
                      onChange={(e) => setTplIcon(e.target.value)}
                      className="h-7 w-9 rounded border border-black/[0.1] bg-[#FAFAFA] text-center text-xs outline-none dark:border-white/[0.12] dark:bg-[#1B1B1A]"
                    />
                    <input
                      type="text"
                      aria-label="Template name"
                      data-testid="db-template-name-input"
                      value={tplName}
                      onChange={(e) => setTplName(e.target.value)}
                      placeholder="e.g. Bug Report or RFC"
                      required
                      className="h-7 flex-1 rounded border border-black/[0.1] bg-[#FAFAFA] px-2 text-xs text-[#37352F] outline-none dark:border-white/[0.12] dark:bg-[#1B1B1A] dark:text-[#E6E5E1]"
                    />
                  </div>
                  <textarea
                    rows={3}
                    aria-label="Template page body markdown"
                    value={tplBody}
                    onChange={(e) => setTplBody(e.target.value)}
                    placeholder="Starter Markdown blocks..."
                    className="w-full resize-none rounded border border-black/[0.1] bg-[#FAFAFA] p-2 font-mono text-[11px] text-[#37352F] outline-none dark:border-white/[0.12] dark:bg-[#1B1B1A] dark:text-[#E6E5E1]"
                  />
                  <div className="flex justify-end gap-1.5">
                    <button
                      type="button"
                      onClick={() => setCreating(false)}
                      className="h-6 px-2 text-[11px] text-[#787774]"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      data-testid="db-save-template-submit"
                      className="h-6 rounded bg-[#2383E2] px-2.5 text-[11px] font-medium text-white"
                    >
                      Save Template
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
