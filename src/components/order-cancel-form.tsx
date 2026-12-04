'use client';
import { useRef, useState, useTransition, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { buttonClass } from './masters';

// Admin-only correction: cancel all or part of an order's un-received quantity (stock units).
export function OrderCancelForm({ orderId, toolId, remaining, requestKey }: { orderId: string; toolId: string; remaining: number; requestKey: string }) {
 const [quantity, setQuantity] = useState(String(remaining)), [saving, setSaving] = useState(false), [refreshing, startTransition] = useTransition(), [error, setError] = useState('');
 const inFlight = useRef(false), router = useRouter(), action = '/api/orders/' + orderId + '/cancel';
 const value = Number(quantity), valid = /^\d+$/.test(quantity) && value >= 1 && value <= remaining;
 async function cancel(event: FormEvent<HTMLFormElement>) {
  event.preventDefault();
  if (inFlight.current || refreshing || !valid) return;
  if (!window.confirm((value === remaining ? '未入庫分すべて' : '未入庫分のうち' + value) + 'を取り消します。よろしいですか？')) return;
  inFlight.current = true; setSaving(true); setError('');
  try {
   const response = await fetch(action, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tool_id: toolId, quantity: value, request_key: requestKey }) });
   if (response.status === 401) { router.replace('/login'); return; }
   const result = await response.json().catch(() => null);
   if (!response.ok) throw new Error(typeof result?.error === 'string' ? result.error : '取消に失敗しました。再試行してください。');
   startTransition(() => router.refresh());
  } catch (e) { setError(e instanceof Error ? e.message : '通信に失敗しました。再試行してください。'); }
  finally { inFlight.current = false; setSaving(false); }
 }
 return <form method="post" action={action} onSubmit={cancel} className="flex flex-wrap items-center gap-2" aria-busy={saving || refreshing}>
  <input type="hidden" name="request_key" value={requestKey} /><input type="hidden" name="tool_id" value={toolId} />
  <label className="flex items-center gap-1 whitespace-nowrap">取消数
   <input name="quantity" type="number" inputMode="numeric" min={1} max={remaining} step={1} required value={quantity} onChange={event => setQuantity(event.target.value)} className="w-24" />
  </label>
  <button disabled={saving || refreshing || !valid} className={buttonClass}>{saving || refreshing ? '取消中…' : '取消'}</button>
  {error && <p role="alert" className="w-full text-red-800">{error}</p>}
 </form>;
}
