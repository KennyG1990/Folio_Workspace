import React, { useMemo, useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  Link2,
  Loader2,
  Plus,
  Printer,
  Trash2,
} from 'lucide-react';
import type {
  NotionPage,
  ProposalCurrencyCode,
  ProposalEstimateBlockConfig,
  ProposalLineItemSpec,
} from '../types/notion';
import {
  computeProposalTotals,
  createDefaultProposalEstimateConfig,
  formatProposalMoney,
  SUPPORTED_PROPOSAL_CURRENCIES,
} from '../lib/clientsAndFlowchartEngine';
import { getOrCreateInMemoryOwnerKey } from './PublicFormAndBookingViews';

interface ProposalEstimateBlockViewProps {
  blockId: string;
  pageId: string;
  senderName: string;
  config?: ProposalEstimateBlockConfig;
  projects?: NotionPage[];
  readOnly?: boolean;
  authToken?: string | null;
  onChange: (nextConfig: ProposalEstimateBlockConfig) => void;
  onPublished?: (token: string, nextConfig: ProposalEstimateBlockConfig) => void;
}

export function ProposalEstimateBlockView({
  blockId,
  pageId,
  senderName,
  config,
  projects = [],
  readOnly = false,
  authToken = null,
  onChange,
  onPublished,
}: ProposalEstimateBlockViewProps) {
  const resolved = useMemo(
    () => config ?? createDefaultProposalEstimateConfig(),
    [config]
  );

  const [publishing, setPublishing] = useState(false);
  const [copied, setCopied] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const isSignedLocked = Boolean(resolved.signatureReceipt || resolved.status === 'signed');
  const effectiveReadOnly = readOnly || isSignedLocked;

  const totals = useMemo(
    () =>
      computeProposalTotals({
        lineItems: resolved.lineItems,
        selectedOptionalIds: resolved.signatureReceipt?.selectedAddOnIds ?? null,
        discountPercent: resolved.discountPercent,
        taxPercent: resolved.taxPercent,
      }),
    [
      resolved.discountPercent,
      resolved.lineItems,
      resolved.signatureReceipt?.selectedAddOnIds,
      resolved.taxPercent,
    ]
  );

  const shareUrl = resolved.publishedToken
    ? `${window.location.origin}/?publicProposal=${encodeURIComponent(resolved.publishedToken)}`
    : '';

  const handleUpdateItem = (itemId: string, patch: Partial<ProposalLineItemSpec>) => {
    if (effectiveReadOnly) return;
    const nextItems = resolved.lineItems.map((item) =>
      item.id === itemId ? { ...item, ...patch } : item
    );
    onChange({ ...resolved, lineItems: nextItems });
  };

  const handleAddItem = (optional = false) => {
    if (effectiveReadOnly) return;
    const newItem: ProposalLineItemSpec = {
      id: `li_${Date.now().toString(36)}_${resolved.lineItems.length + 1}`,
      description: optional ? 'Optional Add-On Package' : 'New Deliverable Item',
      quantity: 1,
      unitPrice: optional ? 450 : 950,
      optional,
      selectedByDefault: !optional,
    };
    onChange({ ...resolved, lineItems: [...resolved.lineItems, newItem] });
  };

  const handleRemoveItem = (itemId: string) => {
    if (effectiveReadOnly || resolved.lineItems.length <= 1) return;
    onChange({
      ...resolved,
      lineItems: resolved.lineItems.filter((item) => item.id !== itemId),
    });
  };

  const handlePublishProposal = async () => {
    if (isSignedLocked) return;
    setPublishing(true);
    setErrorMsg(null);
    try {
      const resp = await fetch('/api/public-proposals/publish', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-folio-owner-key': getOrCreateInMemoryOwnerKey(),
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify({
          senderName,
          existingToken: resolved.publishedToken || undefined,
          sourcePageId: pageId,
          sourceBlockId: blockId,
          config: resolved,
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        proposal?: { token: string };
        error?: string;
      };
      if (!resp.ok || !data.proposal?.token) {
        setErrorMsg(data.error || 'Could not publish proposal link.');
        return;
      }
      const updatedConfig: ProposalEstimateBlockConfig = {
        ...resolved,
        publishedToken: data.proposal.token,
        status: 'sent',
      };
      onChange(updatedConfig);
      onPublished?.(data.proposal.token, updatedConfig);
    } catch {
      setErrorMsg('Network error publishing proposal link.');
    } finally {
      setPublishing(false);
    }
  };

  const statusText = isSignedLocked
    ? 'Signed & Locked'
    : resolved.publishedToken
      ? 'Sent · Awaiting Sign-Off'
      : 'Draft Estimate';

  const statusColor = isSignedLocked
    ? 'text-[#0F7B6C] dark:text-[#4DAB9A] font-semibold'
    : resolved.publishedToken
      ? 'text-[#D97706] dark:text-amber-400 font-medium'
      : 'text-[#757470] dark:text-[#9B9A97]';

  return (
    <section
      data-testid={`proposal-estimate-block-${blockId}`}
      aria-label={resolved.title || 'Proposal and Estimate'}
      className="my-4 rounded-2xl border border-black/[0.08] bg-white p-5 sm:p-6 print:border-0 print:p-0 print:shadow-none dark:border-white/[0.1] dark:bg-[#1E1E1D]"
    >
      {/* Top Unboxed Metadata + Actions */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-black/[0.06] pb-4 dark:border-white/[0.08]">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <span data-testid={`proposal-status-${blockId}`} className={statusColor}>
              {statusText}
            </span>
            <span aria-hidden="true" className="text-[#B4B3AE]">·</span>
            <span className="text-[#757470] dark:text-[#9B9A97]">
              Valid until <span className="font-mono tabular-nums">{resolved.validUntilDate}</span>
            </span>
            <span aria-hidden="true" className="text-[#B4B3AE]">·</span>
            <span className="font-mono text-[#757470] dark:text-[#9B9A97]">{resolved.currency}</span>
          </div>

          {effectiveReadOnly ? (
            <h3 className="mt-1.5 text-lg font-bold tracking-tight text-[#2C2B28] dark:text-[#F1F1EF]">
              {resolved.title}
            </h3>
          ) : (
            <input
              type="text"
              data-testid={`proposal-title-input-${blockId}`}
              value={resolved.title}
              onChange={(e) => onChange({ ...resolved, title: e.target.value })}
              placeholder="Proposal & Estimate Title"
              className="mt-1.5 w-full bg-transparent text-lg font-bold tracking-tight text-[#2C2B28] outline-none focus:underline dark:text-[#F1F1EF]"
            />
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 print:hidden">
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex h-8.5 items-center gap-1.5 rounded-xl border border-black/[0.1] bg-white px-3 text-xs font-medium text-[#2C2B28] whitespace-nowrap shrink-0 transition-colors hover:bg-black/[0.04] dark:border-white/[0.12] dark:bg-[#191918] dark:text-[#E6E5E1]"
          >
            <Printer className="h-3.5 w-3.5" />
            <span>Save PDF</span>
          </button>

          {!readOnly && !isSignedLocked && (
            <button
              type="button"
              data-testid={`proposal-publish-btn-${blockId}`}
              onClick={() => void handlePublishProposal()}
              disabled={publishing}
              className="inline-flex h-8.5 items-center gap-1.5 rounded-xl bg-[#2383E2] px-3.5 text-xs font-semibold text-white whitespace-nowrap shrink-0 transition-colors hover:bg-[#1B6EC2] disabled:opacity-50"
            >
              {publishing ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>Publishing...</span>
                </>
              ) : (
                <>
                  <Link2 className="h-3.5 w-3.5" />
                  <span>{resolved.publishedToken ? 'Update Client Link' : 'Publish Client Link'}</span>
                </>
              )}
            </button>
          )}
        </div>
      </div>

      {/* Client & Valid-Until Metadata Grid */}
      <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-4">
        <div className="sm:col-span-2">
          <label className="block text-[11px] font-medium text-[#757470] dark:text-[#9B9A97]">
            Prepared for
          </label>
          {effectiveReadOnly ? (
            <div className="mt-1 text-sm font-medium text-[#2C2B28] dark:text-[#F1F1EF]">
              {resolved.clientName}
            </div>
          ) : (
            <input
              type="text"
              data-testid={`proposal-client-input-${blockId}`}
              value={resolved.clientName}
              onChange={(e) => onChange({ ...resolved, clientName: e.target.value })}
              placeholder="Client name or company"
              className="mt-1 h-8.5 w-full rounded-lg border border-black/[0.12] bg-white px-2.5 text-xs text-[#2C2B28] outline-none focus:border-[#2383E2] dark:border-white/[0.14] dark:bg-[#161615] dark:text-[#F1F1EF]"
            />
          )}
        </div>

        <div>
          <label className="block text-[11px] font-medium text-[#757470] dark:text-[#9B9A97]">
            Valid until
          </label>
          {effectiveReadOnly ? (
            <div className="mt-1 font-mono text-xs tabular-nums text-[#2C2B28] dark:text-[#F1F1EF]">
              {resolved.validUntilDate}
            </div>
          ) : (
            <input
              type="date"
              value={resolved.validUntilDate}
              onChange={(e) => onChange({ ...resolved, validUntilDate: e.target.value })}
              className="mt-1 h-8.5 w-full rounded-lg border border-black/[0.12] bg-white px-2.5 font-mono text-xs tabular-nums text-[#2C2B28] outline-none focus:border-[#2383E2] dark:border-white/[0.14] dark:bg-[#161615] dark:text-[#F1F1EF]"
            />
          )}
        </div>

        <div>
          <label className="block text-[11px] font-medium text-[#757470] dark:text-[#9B9A97]">
            Currency
          </label>
          {effectiveReadOnly ? (
            <div className="mt-1 font-mono text-xs text-[#2C2B28] dark:text-[#F1F1EF]">
              {resolved.currency}
            </div>
          ) : (
            <select
              value={resolved.currency}
              onChange={(e) =>
                onChange({ ...resolved, currency: e.target.value as ProposalCurrencyCode })
              }
              className="mt-1 h-8.5 w-full rounded-lg border border-black/[0.12] bg-white px-2.5 font-mono text-xs text-[#2C2B28] outline-none dark:border-white/[0.14] dark:bg-[#161615] dark:text-[#F1F1EF]"
            >
              {SUPPORTED_PROPOSAL_CURRENCIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      {/* Linked Project (Optional) */}
      {!effectiveReadOnly && projects.length > 0 && (
        <div className="mt-3 print:hidden">
          <label className="inline-flex items-center gap-2 text-xs text-[#757470] dark:text-[#9B9A97]">
            <span>Link sign-off to Project:</span>
            <select
              value={resolved.linkedProjectId || ''}
              onChange={(e) =>
                onChange({ ...resolved, linkedProjectId: e.target.value || null })
              }
              className="h-7.5 rounded-lg border border-black/[0.1] bg-white px-2 text-xs text-[#2C2B28] outline-none dark:border-white/[0.12] dark:bg-[#161615] dark:text-[#E6E5E1]"
            >
              <option value="">None</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.icon || '📁'} {p.title}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}

      {/* Scope Summary */}
      <div className="mt-3">
        <label className="block text-[11px] font-medium text-[#757470] dark:text-[#9B9A97]">
          Scope summary
        </label>
        {effectiveReadOnly ? (
          <p className="mt-1 text-xs leading-relaxed text-[#5A5852] dark:text-[#C4C3BE]">
            {resolved.scopeSummary}
          </p>
        ) : (
          <textarea
            rows={2}
            value={resolved.scopeSummary}
            onChange={(e) => onChange({ ...resolved, scopeSummary: e.target.value })}
            className="mt-1 w-full rounded-lg border border-black/[0.12] bg-white p-2.5 text-xs leading-relaxed text-[#2C2B28] outline-none focus:border-[#2383E2] dark:border-white/[0.14] dark:bg-[#161615] dark:text-[#F1F1EF]"
          />
        )}
      </div>

      {/* Itemized Pricing Table */}
      <div className="mt-4 overflow-x-auto">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-black/[0.08] text-[11px] font-semibold text-[#757470] dark:border-white/[0.1] dark:text-[#9B9A97]">
              <th className="py-2 pr-3">Deliverable / Item</th>
              <th className="w-24 px-2 py-2 text-left">Type</th>
              <th className="w-20 px-2 py-2 text-right">Qty</th>
              <th className="w-28 px-2 py-2 text-right">Rate</th>
              <th className="w-28 py-2 pl-2 text-right">Amount</th>
              {!effectiveReadOnly && <th className="w-8 py-2 print:hidden" aria-label="Actions" />}
            </tr>
          </thead>
          <tbody className="divide-y divide-black/[0.05] dark:divide-white/[0.06]">
            {resolved.lineItems.map((item) => {
              const rowAmount = item.quantity * item.unitPrice;
              return (
                <tr key={item.id} className="group">
                  <td className="py-2.5 pr-3">
                    {effectiveReadOnly ? (
                      <span className="font-medium text-[#2C2B28] dark:text-[#F1F1EF]">
                        {item.description}
                      </span>
                    ) : (
                      <input
                        type="text"
                        value={item.description}
                        onChange={(e) =>
                          handleUpdateItem(item.id, { description: e.target.value })
                        }
                        className="w-full bg-transparent font-medium text-[#2C2B28] outline-none focus:underline dark:text-[#F1F1EF]"
                      />
                    )}
                  </td>
                  <td className="px-2 py-2.5">
                    {effectiveReadOnly ? (
                      <span className="text-[11px] text-[#757470] dark:text-[#9B9A97]">
                        {item.optional ? 'Optional add-on' : 'Core scope'}
                      </span>
                    ) : (
                      <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-[#5A5852] whitespace-nowrap dark:text-[#B4B3AE]">
                        <input
                          type="checkbox"
                          checked={item.optional}
                          onChange={(e) =>
                            handleUpdateItem(item.id, {
                              optional: e.target.checked,
                              selectedByDefault: e.target.checked ? false : true,
                            })
                          }
                          className="h-3.5 w-3.5 accent-[#2383E2]"
                        />
                        <span>Optional</span>
                      </label>
                    )}
                  </td>
                  <td className="px-2 py-2.5 text-right font-mono tabular-nums">
                    {effectiveReadOnly ? (
                      <span>{item.quantity}</span>
                    ) : (
                      <input
                        type="number"
                        min={1}
                        step={1}
                        value={item.quantity}
                        onChange={(e) =>
                          handleUpdateItem(item.id, {
                            quantity: Math.max(1, Number(e.target.value) || 1),
                          })
                        }
                        className="w-16 rounded border border-black/[0.1] bg-transparent px-1.5 py-0.5 text-right font-mono tabular-nums outline-none focus:border-[#2383E2] dark:border-white/[0.12]"
                      />
                    )}
                  </td>
                  <td className="px-2 py-2.5 text-right font-mono tabular-nums">
                    {effectiveReadOnly ? (
                      <span>{formatProposalMoney(item.unitPrice, resolved.currency)}</span>
                    ) : (
                      <input
                        type="number"
                        min={0}
                        step="0.01"
                        value={item.unitPrice}
                        onChange={(e) =>
                          handleUpdateItem(item.id, {
                            unitPrice: Math.max(0, Number(e.target.value) || 0),
                          })
                        }
                        className="w-24 rounded border border-black/[0.1] bg-transparent px-1.5 py-0.5 text-right font-mono tabular-nums outline-none focus:border-[#2383E2] dark:border-white/[0.12]"
                      />
                    )}
                  </td>
                  <td className="py-2.5 pl-2 text-right font-mono font-medium tabular-nums text-[#2C2B28] dark:text-[#F1F1EF]">
                    {formatProposalMoney(rowAmount, resolved.currency)}
                  </td>
                  {!effectiveReadOnly && (
                    <td className="py-2.5 pl-1 text-right print:hidden">
                      {resolved.lineItems.length > 1 && (
                        <button
                          type="button"
                          onClick={() => handleRemoveItem(item.id)}
                          aria-label={`Remove ${item.description}`}
                          className="rounded p-1 text-[#9B9A97] opacity-0 transition-opacity group-hover:opacity-100 hover:text-rose-600"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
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

      {/* Add Line Item Buttons + Totals Summary */}
      <div className="mt-4 flex flex-col justify-between gap-4 border-t border-black/[0.07] pt-4 sm:flex-row sm:items-start dark:border-white/[0.09]">
        <div className="flex flex-wrap items-center gap-2 print:hidden">
          {!effectiveReadOnly && (
            <>
              <button
                type="button"
                data-testid={`proposal-add-core-item-${blockId}`}
                onClick={() => handleAddItem(false)}
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-black/[0.1] bg-[#F7F7F5] px-2.5 text-xs font-medium text-[#2C2B28] whitespace-nowrap shrink-0 hover:bg-black/[0.06] dark:border-white/[0.12] dark:bg-[#262625] dark:text-[#EAE9E5]"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Add Core Item</span>
              </button>
              <button
                type="button"
                data-testid={`proposal-add-optional-item-${blockId}`}
                onClick={() => handleAddItem(true)}
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-black/[0.1] bg-white px-2.5 text-xs font-medium text-[#5A5852] whitespace-nowrap shrink-0 hover:bg-black/[0.04] dark:border-white/[0.12] dark:bg-[#191918] dark:text-[#C8C7C3]"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Add Optional Add-On</span>
              </button>
            </>
          )}
        </div>

        <div className="w-full max-w-xs space-y-1.5 self-end text-xs">
          <div className="flex items-center justify-between text-[#5A5852] dark:text-[#B4B3AE]">
            <span>Core scope subtotal</span>
            <span className="font-mono tabular-nums">
              {formatProposalMoney(totals.coreSubtotal, resolved.currency)}
            </span>
          </div>

          {resolved.lineItems.some((li) => li.optional) && (
            <div className="flex items-center justify-between text-[#5A5852] dark:text-[#B4B3AE]">
              <span>Selected optional add-ons</span>
              <span className="font-mono tabular-nums">
                {formatProposalMoney(totals.selectedAddOnsSubtotal, resolved.currency)}
              </span>
            </div>
          )}

          <div className="flex items-center justify-between text-[#5A5852] dark:text-[#B4B3AE]">
            <span className="inline-flex items-center gap-1.5">
              <span>Discount (%)</span>
              {!effectiveReadOnly && (
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={resolved.discountPercent}
                  onChange={(e) =>
                    onChange({
                      ...resolved,
                      discountPercent: Math.max(0, Math.min(100, Number(e.target.value) || 0)),
                    })
                  }
                  className="w-12 rounded border border-black/[0.1] bg-transparent px-1 py-0.5 text-right font-mono tabular-nums outline-none print:hidden dark:border-white/[0.12]"
                />
              )}
            </span>
            <span className="font-mono tabular-nums">
              -{formatProposalMoney(totals.discountAmount, resolved.currency)}
            </span>
          </div>

          <div className="flex items-center justify-between text-[#5A5852] dark:text-[#B4B3AE]">
            <span className="inline-flex items-center gap-1.5">
              <span>Tax (%)</span>
              {!effectiveReadOnly && (
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={resolved.taxPercent}
                  onChange={(e) =>
                    onChange({
                      ...resolved,
                      taxPercent: Math.max(0, Math.min(100, Number(e.target.value) || 0)),
                    })
                  }
                  className="w-12 rounded border border-black/[0.1] bg-transparent px-1 py-0.5 text-right font-mono tabular-nums outline-none print:hidden dark:border-white/[0.12]"
                />
              )}
            </span>
            <span className="font-mono tabular-nums">
              {formatProposalMoney(totals.taxAmount, resolved.currency)}
            </span>
          </div>

          <div className="flex items-center justify-between border-t border-black/[0.08] pt-2 text-sm font-bold text-[#2C2B28] dark:border-white/[0.1] dark:text-[#F1F1EF]">
            <span>{isSignedLocked ? 'Accepted Total' : 'Estimated Total'}</span>
            <span
              data-testid={`proposal-grand-total-${blockId}`}
              className="font-mono tabular-nums"
            >
              {formatProposalMoney(
                resolved.signatureReceipt?.acceptedTotal ?? totals.grandTotal,
                resolved.currency
              )}
            </span>
          </div>
        </div>
      </div>

      {/* Signed Receipt Banner */}
      {resolved.signatureReceipt && (
        <div
          data-testid={`proposal-signed-receipt-${blockId}`}
          className="mt-4 rounded-xl border border-[#0F7B6C]/30 bg-[#0F7B6C]/[0.06] p-3.5 text-xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-[#0F7B6C] dark:text-[#4DAB9A]">
              Signed &amp; Accepted by {resolved.signatureReceipt.signerName} (
              {resolved.signatureReceipt.signerEmail})
            </span>
            <span className="font-mono tabular-nums text-[#5A5852] dark:text-[#B4B3AE]">
              {new Date(resolved.signatureReceipt.signedAtIso).toLocaleString()}
            </span>
          </div>
          {resolved.signatureReceipt.clientNote && (
            <p className="mt-1 text-[#5A5852] dark:text-[#C4C3BE]">
              Client note: &ldquo;{resolved.signatureReceipt.clientNote}&rdquo;
            </p>
          )}
        </div>
      )}

      {/* Shareable Link Box */}
      {resolved.publishedToken && (
        <div
          data-testid={`proposal-published-box-${blockId}`}
          className="mt-4 space-y-2 rounded-xl border border-black/[0.08] bg-[#F8F8F6] p-3.5 print:hidden dark:border-white/[0.1] dark:bg-[#252524]"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-medium text-[#2C2B28] dark:text-[#EAE9E5]">
              Shareable Client Proposal &amp; Sign-Off Link
            </span>
            <a
              href={shareUrl}
              data-testid={`proposal-preview-guest-link-${blockId}`}
              onClick={(e) => {
                e.preventDefault();
                window.history.pushState(null, '', shareUrl);
                window.dispatchEvent(
                  new CustomEvent('folio:open-public-preview', {
                    detail: { publicProposal: resolved.publishedToken },
                  })
                );
              }}
              className="inline-flex items-center gap-1 text-xs font-medium text-[#2383E2] whitespace-nowrap shrink-0 hover:underline dark:text-[#6CB2F7]"
            >
              <span>Preview client view</span>
              <ExternalLink className="h-3 w-3" />
            </a>
          </div>
          <div className="flex items-center gap-2">
            <input
              type="text"
              readOnly
              value={shareUrl}
              className="h-8 flex-1 rounded-lg border border-black/[0.1] bg-white px-2.5 font-mono text-[11.5px] text-[#2C2B28] outline-none dark:border-white/[0.12] dark:bg-[#161615] dark:text-[#E6E5E1]"
            />
            <button
              type="button"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(shareUrl);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1800);
                } catch {
                  // Ignore clipboard errors
                }
              }}
              className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#2C2B28] px-3 text-xs font-medium text-white whitespace-nowrap shrink-0 dark:bg-[#EAE9E5] dark:text-[#191919]"
            >
              {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              <span>{copied ? 'Copied' : 'Copy link'}</span>
            </button>
          </div>
        </div>
      )}

      {errorMsg && (
        <div
          role="alert"
          className="mt-3 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300"
        >
          {errorMsg}
        </div>
      )}
    </section>
  );
}
