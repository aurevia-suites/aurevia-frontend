import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { Search, Eye, FileText, ShieldCheck, Plus, Trash2 } from 'lucide-react';
import { bookingApi } from '../../services/booking.api';
import { openDocUrl } from '../../services/api';
import { useUI } from '../../store/ui';
import { useAuth } from '../../store/auth';
import { useMutate } from '../../hooks/useMutate';
import { PageHeader, Card, DataTable, QueryBoundary, Badge, Pager, EmptyState, ConfirmDialog } from '../../components/common/ui';
import { fmtDate, money, STATUS } from '../../utils/format';

// Rooms sharing the same bookingNumber are one reservation — merge them into a single row
// with combined rooms/total/balance instead of showing each room as a separate booking.
const paymentStatusFor = (paid, total) => (paid <= 0 ? 'pending' : paid + 0.005 >= total ? 'paid' : 'partial');
const groupBookings = (items) => {
  const order = [];
  const map = new Map();
  for (const b of items) {
    const key = b.bookingNumber;
    if (!map.has(key)) {
      map.set(key, { ...b, _ids: [b._id], rooms: [{ roomNumber: b.room?.roomNumber, roomType: b.roomType?.name }] });
      order.push(key);
    } else {
      const g = map.get(key);
      g._ids.push(b._id);
      g.rooms.push({ roomNumber: b.room?.roomNumber, roomType: b.roomType?.name });
      g.totalAmount = (g.totalAmount || 0) + (b.totalAmount || 0);
      g.discount = (g.discount || 0) + (b.discount || 0);
      g.paidAmount = (g.paidAmount || 0) + (b.paidAmount || 0);
    }
  }
  // balanceAmount/paymentStatus are derived from the raw total/paid sums, not summed per-room
  // balanceAmount: a payment bigger than one room's own slice floors that room's balance at 0,
  // which would under-count the group's real remaining balance if balances were summed instead.
  for (const g of map.values()) {
    g.balanceAmount = Math.max(0, (g.totalAmount || 0) - (g.paidAmount || 0));
    g.paymentStatus = paymentStatusFor(g.paidAmount || 0, g.totalAmount || 0);
  }
  return order.map((k) => map.get(k));
};

export default function BookingsPage() {
  const [sp] = useSearchParams();
  const { openBooking: open, openWizard } = useUI();
  const isAdmin = useAuth((s) => s.user?.role === 'Admin');
  const [f, setF] = useState({ q: '', status: sp.get('status') || '', paymentStatus: '' });
  const [page, setPage] = useState(1);
  const [delBooking, setDelBooking] = useState(null);

  const q = useQuery({
    queryKey: ['bookings', f, page],
    queryFn: () => bookingApi.list({ ...Object.fromEntries(Object.entries(f).filter(([, v]) => v)), page, limit: 20 }),
    placeholderData: (p) => p,
  });

  const removeMut = useMutate((ids) => Promise.all(ids.map((id) => bookingApi.remove(id))), {
    success: 'Booking deleted',
    invalidate: ['bookings'],
    onSuccess: () => setDelBooking(null),
  });

  const groupedItems = groupBookings(q.data?.items || []);

  const set = (k) => (e) => {
    setF({ ...f, [k]: e.target.value });
    setPage(1);
  };

  return (
    <>
      <PageHeader title="All Bookings" subtitle="Comprehensive list of every reservation with guest identity documents." />
      <Card pad={false}>
        <div className="grid gap-2 border-b border-slate-100 p-4 sm:grid-cols-3">
          <div className="relative">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <input
              className="input pl-9"
              placeholder="Guest, phone, booking ID, room"
              value={f.q}
              onChange={set('q')}
              aria-label="Search bookings"
            />
          </div>
          <select className="input" value={f.status} onChange={set('status')} aria-label="Booking status">
            <option value="">All booking statuses</option>
            {['confirmed', 'hold', 'checked_in', 'checked_out', 'cancelled', 'no_show'].map((s) => (
              <option key={s} value={s}>
                {STATUS[s].label}
              </option>
            ))}
          </select>
          <select className="input" value={f.paymentStatus} onChange={set('paymentStatus')} aria-label="Payment status">
            <option value="">All payment statuses</option>
            {['pending', 'partial', 'paid', 'refunded'].map((s) => (
              <option key={s} value={s}>
                {STATUS[s].label}
              </option>
            ))}
          </select>
        </div>
        <QueryBoundary
          q={q}
          isEmpty={!q.data?.items.length}
          empty={
            <EmptyState
              title="No bookings available."
              message="Create your first booking to get started."
              action={
                <button className="btn-primary" onClick={() => openWizard()}>
                  <Plus className="h-4 w-4" /> New Booking
                </button>
              }
            />
          }
        >
        {/* Desktop Table View */}
        <div className="hidden md:block">
          <DataTable
            rows={groupedItems}
            onRowClick={(b) => open(b._id)}
            columns={[
              {
                key: 'n',
                header: 'Booking',
                render: (b) => (
                  <span className="flex items-center gap-1.5">
                    <b>{b.bookingNumber}</b>
                    {b.rooms.length > 1 && (
                      <span className="rounded-full bg-blue-100 px-1.5 py-0.2 text-[10px] font-black text-blue-700">{b.rooms.length} rooms</span>
                    )}
                  </span>
                ),
              },
              {
                key: 'g',
                header: 'Guest',
                render: (b) => (
                  <div>
                    <span className="font-bold text-slate-900">{b.guest?.name}</span>
                    <span className="block text-xs text-slate-500">{b.guest?.phone}</span>
                  </div>
                ),
              },
              {
                key: 'id',
                header: 'Identity Card / Aadhaar',
                render: (b) => {
                  const docUrl = b.guest?.idDocumentUrl;
                  const idType = b.guest?.idType || 'Aadhaar Card';
                  const idNum = b.guest?.idNumber;
                  if (docUrl) {
                    return (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          openDocUrl(docUrl);
                        }}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-50 px-2.5 py-1 text-xs font-extrabold text-emerald-700 border border-emerald-200 hover:bg-emerald-100 transition shadow-2xs"
                        title="Click to view/download ID document"
                      >
                        <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
                        <span className="truncate max-w-[110px]">{idType}</span>
                        <Eye className="h-3 w-3 text-emerald-600 ml-0.5" />
                      </button>
                    );
                  }
                  if (idNum) {
                    return (
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-slate-700">
                        <FileText className="h-3 w-3 text-slate-400" />
                        <span className="font-bold">{idType}:</span> {idNum}
                      </span>
                    );
                  }
                  return <span className="text-xs text-slate-400 italic">No document</span>;
                },
              },
              { key: 'r', header: 'Room', render: (b) => b.rooms.map((r) => r.roomNumber).join(', ') + ' · ' + [...new Set(b.rooms.map((r) => r.roomType).filter(Boolean))].join(', ') },
              { key: 'd', header: 'Stay', render: (b) => `${fmtDate(b.checkInDate, 'dd MMM')} → ${fmtDate(b.checkOutDate, 'dd MMM')} (${b.nights}n)` },
              { key: 's', header: 'Status', render: (b) => <Badge status={b.bookingStatus} /> },
              { key: 'p', header: 'Payment', render: (b) => <Badge status={b.paymentStatus} /> },
              {
                key: 't',
                header: 'Total',
                className: 'text-right',
                render: (b) => (
                  <span>
                    <b>{money(b.totalAmount)}</b>
                    {Boolean(b.discount) && <span className="block text-xs font-bold text-emerald-600">-{money(b.discount)} off</span>}
                    {b.balanceAmount > 0 && <span className="block text-xs text-red-600">{money(b.balanceAmount)} due</span>}
                  </span>
                ),
              },
              ...(isAdmin
                ? [
                    {
                      key: 'a',
                      header: '',
                      className: 'text-right',
                      render: (b) => (
                        <button
                          type="button"
                          onClick={(e) => { e.stopPropagation(); setDelBooking(b); }}
                          className="btn-ghost btn-sm text-red-600"
                          aria-label="Delete booking"
                          title="Delete booking (Admin only)"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      ),
                    },
                  ]
                : []),
            ]}
          />
        </div>

        {/* Mobile Card List View (< md) */}
        <div className="divide-y divide-slate-100 md:hidden">
          {groupedItems.map((b) => (
            <div
              key={b._id}
              onClick={() => open(b._id)}
              className="p-4 active:bg-slate-50 transition-colors space-y-2.5"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="font-black text-sm text-slate-900">{b.guest?.name || 'Guest'}</p>
                  <p className="text-xs font-bold text-blue-600 flex items-center gap-1.5">
                    {b.bookingNumber}
                    {b.rooms.length > 1 && (
                      <span className="rounded-full bg-blue-100 px-1.5 py-0.2 text-[10px] font-black text-blue-700">{b.rooms.length} rooms</span>
                    )}
                  </p>
                </div>
                <Badge status={b.bookingStatus} />
              </div>

              <div className="grid grid-cols-2 gap-2 text-xs text-slate-600 bg-slate-50/70 p-2.5 rounded-xl border border-slate-100">
                <div>
                  <span className="text-[10px] uppercase font-bold text-slate-400 block">Room{b.rooms.length > 1 ? 's' : ''}</span>
                  <span className="font-bold text-slate-900">{b.rooms.map((r) => r.roomNumber).join(', ') || '—'}</span>
                  <span className="text-[11px] text-slate-500 block truncate">{[...new Set(b.rooms.map((r) => r.roomType).filter(Boolean))].join(', ')}</span>
                </div>
                <div>
                  <span className="text-[10px] uppercase font-bold text-slate-400 block">Dates</span>
                  <span className="font-bold text-slate-900">{fmtDate(b.checkInDate, 'dd MMM')} → {fmtDate(b.checkOutDate, 'dd MMM')}</span>
                  <span className="text-[11px] text-slate-500 block">({b.nights} nights)</span>
                </div>
              </div>

              <div className="flex items-center justify-between pt-1 text-xs">
                <div>
                  <span className="font-black text-slate-900 text-sm">{money(b.totalAmount)}</span>
                  {b.balanceAmount > 0 && (
                    <span className="block text-[11px] font-bold text-red-600">{money(b.balanceAmount)} balance</span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <Badge status={b.paymentStatus} />
                  {isAdmin && (
                    <button
                      onClick={(e) => { e.stopPropagation(); setDelBooking(b); }}
                      className="btn-ghost btn-sm text-red-600 px-2 py-1.5"
                      aria-label="Delete booking"
                      title="Delete booking (Admin only)"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                  <button
                    onClick={(e) => { e.stopPropagation(); open(b._id); }}
                    className="btn-ghost btn-sm text-xs font-bold px-3 py-1.5"
                  >
                    View Details
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>

        <Pager page={page} total={q.data?.total || 0} limit={20} onPage={setPage} />
      </QueryBoundary>
    </Card>
    <ConfirmDialog
      open={!!delBooking}
      onClose={() => setDelBooking(null)}
      onConfirm={() => removeMut.mutate(delBooking._ids)}
      busy={removeMut.isPending}
      danger
      confirmLabel="Delete booking"
      title={`Delete booking ${delBooking?.bookingNumber || ''}?`}
      message={
        delBooking?.rooms?.length > 1
          ? `This permanently deletes all ${delBooking.rooms.length} rooms (${delBooking.rooms.map((r) => r.roomNumber).join(', ')}) in this booking, their payments and invoices, and frees the rooms. This cannot be undone.`
          : 'This permanently deletes the booking, its payments and invoice, and frees the room. This cannot be undone.'
      }
    />
    </>
  );
}
