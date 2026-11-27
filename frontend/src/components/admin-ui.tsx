'use client';

import type { ReactNode } from 'react';

export function StatusBadge({ value }: { value: string }) {
  const name = value.replaceAll('_', ' ');
  return <span className={`status ${value.toLowerCase().replaceAll('_', '-')}`}><i />{name}</span>;
}

export function EmptyState({ title, detail, compact = false }: { title: string; detail: string; compact?: boolean }) {
  return <div className={`empty-state ${compact ? 'compact' : ''}`}><span>⌕</span><b>{title}</b><p>{detail}</p></div>;
}

export function Pagination({ page, pages, setPage, total, limit = 10 }: { page: number; pages: number; setPage: (n: number) => void; total: number; limit?: number }) {
  const start = total ? (page - 1) * limit + 1 : 0;
  return <div className="pagination"><span>Showing <b>{start}–{Math.min(page * limit, total)}</b> of <b>{total}</b></span><div><button aria-label="Previous page" disabled={page <= 1} onClick={() => setPage(page - 1)}>←</button><span>Page <b>{page}</b> of {Math.max(1, pages)}</span><button aria-label="Next page" disabled={page >= pages} onClick={() => setPage(page + 1)}>→</button></div></div>;
}

export function ConfirmationDialog({ label, busy = false, onCancel, onConfirm }: { label: string; busy?: boolean; onCancel: () => void; onConfirm: () => void }) {
  return <div className="modal-backdrop" role="presentation"><div className="confirm-modal" role="alertdialog" aria-modal="true" aria-labelledby="confirm-title" aria-describedby="confirm-description"><span className="confirm-mark">!</span><h2 id="confirm-title">Are you sure?</h2><p id="confirm-description">{label}</p><div className="modal-actions"><button className="button button-secondary" disabled={busy} onClick={onCancel}>Go back</button><button className="button button-primary" disabled={busy} onClick={onConfirm}>{busy ? 'Working…' : 'Confirm action'}</button></div></div></div>;
}

export function ImageUploadGuidance({ children }: { children?: ReactNode }) {
  return <div className="image-guidance"><b>Image requirements</b><span>JPG or PNG · up to 5 MB per image · one airline logo or up to five hotel photos.</span>{children}</div>;
}
