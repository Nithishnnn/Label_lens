import React, { useEffect, useState, useMemo } from 'react';
import {
  Search, RefreshCw, Eye, Download, Trash2, X, MessageSquare,
  ExternalLink, Edit3, FileText, MapPin, Camera, AlertCircle, CheckCircle2
} from 'lucide-react';
import {
  listComplaints,
  deleteComplaintRecord,
  downloadComplaintPdf,
  generateWhatsAppAlert,
} from '../lib/api';

const STATUS_META = {
  draft: { label: 'Draft', cls: 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-white/[0.08] dark:text-slate-300 dark:border-white/[0.15]' },
  saved: { label: 'Saved', cls: 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-500/15 dark:text-blue-300 dark:border-blue-500/30' },
  ready_to_submit: { label: 'Ready to submit', cls: 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30' },
  submitted: { label: 'Submitted', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30' },
  under_review: { label: 'Under review', cls: 'bg-purple-50 text-purple-800 border-purple-200 dark:bg-purple-500/15 dark:text-purple-300 dark:border-purple-500/30' },
  resolved: { label: 'Resolved', cls: 'bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-500/20 dark:text-emerald-200 dark:border-emerald-500/40' },
  rejected: { label: 'Rejected', cls: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-500/15 dark:text-rose-300 dark:border-rose-500/30' },
};

function StatusBadge({ status }) {
  const key = String(status || 'saved').toLowerCase().replace(/\s+/g, '_');
  const meta = STATUS_META[key] || STATUS_META.saved;
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold border whitespace-nowrap ${meta.cls}`}>
      {meta.label}
    </span>
  );
}

function formatDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso).slice(0, 10);
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

export default function ComplaintHistoryPanel({ onResumeDraft = null, refreshTrigger = 0 }) {
  const [items, setItems] = useState([]);
  const [storageTable, setStorageTable] = useState('');
  const [portals, setPortals] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [selected, setSelected] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const [notice, setNotice] = useState('');

  const loadComplaints = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await listComplaints({ limit: 100 });
      setItems(Array.isArray(res.complaints) ? res.complaints : []);
      setStorageTable(res.storage_table || '');
      setPortals(Array.isArray(res.official_portals) ? res.official_portals : []);
    } catch (err) {
      setError(err.message || 'Unable to load complaint history. Please make sure you are signed in.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadComplaints();
  }, [refreshTrigger]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((c) => {
      if (statusFilter !== 'all' && String(c.status || '').toLowerCase() !== statusFilter) return false;
      if (!q) return true;
      return [
        c.complaint_id,
        c.product_name,
        c.brand,
        c.store_name,
        c.complaint_category,
      ].some((v) => String(v || '').toLowerCase().includes(q));
    });
  }, [items, search, statusFilter]);

  const handleDownloadPdf = async (c) => {
    setBusyId(c.complaint_id);
    setNotice('');
    try {
      await downloadComplaintPdf(c.complaint_id);
    } catch (err) {
      setError(err.message || 'Failed to download complaint PDF.');
    } finally {
      setBusyId(null);
    }
  };

  const handleOpenWhatsApp = async (c) => {
    setBusyId(c.complaint_id);
    setNotice('');
    try {
      const res = await generateWhatsAppAlert({ complaint: c });
      window.open(res.whatsapp_mobile_url || res.whatsapp_web_url, '_blank', 'noopener,noreferrer');
      setNotice('WhatsApp opened with your prepared summary. Select a recipient and press Send manually.');
    } catch (err) {
      setError(err.message || 'Failed to prepare WhatsApp message.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (c) => {
    if (!window.confirm(`Delete complaint ${c.complaint_id}? This removes its stored evidence too.`)) return;
    setBusyId(c.complaint_id);
    setError('');
    try {
      await deleteComplaintRecord(c.complaint_id);
      setItems((prev) => prev.filter((x) => x.complaint_id !== c.complaint_id));
      if (selected?.complaint_id === c.complaint_id) setSelected(null);
      setNotice(`Deleted complaint ${c.complaint_id}.`);
    } catch (err) {
      setError(err.message || 'Failed to delete complaint.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-4 w-full min-w-0">
      {/* Toolbar */}
      <div className="app-card p-4 bg-white dark:bg-[#0C2340] flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 flex-1 min-w-0">
          <div className="relative flex-1 min-w-[200px] max-w-sm">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search ID, product, brand, store..."
              className="w-full pl-8 pr-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-white/[0.06] border border-slate-200 dark:border-white/[0.1] text-[#0C2340] dark:text-white focus:outline-none focus:ring-1 focus:ring-emerald-500"
            />
          </div>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-white/[0.06] border border-slate-200 dark:border-white/[0.1] text-[#0C2340] dark:text-white focus:outline-none focus:ring-1 focus:ring-emerald-500"
          >
            <option value="all">All Statuses</option>
            {Object.entries(STATUS_META).map(([k, v]) => (
              <option key={k} value={k}>{v.label}</option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-2">
          {storageTable && (
            <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400 bg-slate-100 dark:bg-white/[0.06] px-2 py-1 rounded">
              Supabase: {storageTable}
            </span>
          )}
          <button
            type="button"
            onClick={loadComplaints}
            disabled={loading}
            className="px-3 py-2 text-xs font-bold rounded-lg bg-[#0C2340] hover:bg-[#15325B] text-white inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {notice && (
        <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-500/30 text-xs text-emerald-800 dark:text-emerald-300 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {error && (
        <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-500/30 text-xs text-rose-800 dark:text-rose-300 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* List */}
      <div className="app-card bg-white dark:bg-[#0C2340] overflow-hidden">
        {loading ? (
          <div className="p-10 text-center text-xs text-slate-500">Loading your complaints from Supabase…</div>
        ) : filtered.length === 0 ? (
          <div className="p-10 text-center space-y-1.5">
            <FileText className="w-7 h-7 mx-auto text-slate-300" />
            <p className="text-sm font-bold text-[#0C2340] dark:text-white">No complaints found</p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {items.length === 0
                ? 'Save a complaint from the File Complaint form to track it here.'
                : 'Try adjusting your search or status filter.'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-white/[0.04] border-b border-slate-100 dark:border-white/[0.08] text-[11px] font-bold uppercase text-slate-500 dark:text-slate-300">
                <tr>
                  <th className="px-4 py-3">Complaint ID</th>
                  <th className="px-4 py-3">Product</th>
                  <th className="px-4 py-3">Date</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Evidence</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-white/[0.06]">
                {filtered.map((c) => {
                  const evCount = Array.isArray(c.evidence_urls) ? c.evidence_urls.length : 0;
                  const firstImg = (c.evidence_urls || []).find((e) => e.signed_url && String(e.mime_type || '').startsWith('image/'));
                  return (
                    <tr key={c.complaint_id} className="hover:bg-slate-50/70 dark:hover:bg-white/[0.03]">
                      <td className="px-4 py-3 font-mono font-bold text-[#0C2340] dark:text-white whitespace-nowrap">
                        {c.complaint_id}
                        {c.external_reference && (
                          <span className="block text-[10px] font-normal text-emerald-700 dark:text-emerald-300">
                            Ref: {c.external_reference}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 min-w-[160px]">
                        <span className="font-bold text-[#0C2340] dark:text-white block">{c.product_name}</span>
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">{c.brand || c.store_name || '—'}</span>
                      </td>
                      <td className="px-4 py-3 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        {formatDate(c.created_at || c.purchase_date)}
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge status={c.status} />
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-1.5">
                          {firstImg ? (
                            <img src={firstImg.signed_url} alt="Proof" className="w-8 h-8 rounded object-cover border border-slate-200 dark:border-white/[0.1]" />
                          ) : (
                            <Camera className="w-4 h-4 text-slate-400" />
                          )}
                          <span className="text-slate-600 dark:text-slate-300 font-mono">{evCount}</span>
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => setSelected(c)}
                            className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-white/[0.08] text-[#0C2340] dark:text-slate-200 cursor-pointer"
                            title="View Details"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                          {onResumeDraft && (
                            <button
                              type="button"
                              onClick={() => onResumeDraft(c)}
                              className="p-1.5 rounded-lg hover:bg-blue-50 dark:hover:bg-blue-500/15 text-blue-700 dark:text-blue-300 cursor-pointer"
                              title="Edit / Resume"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={busyId === c.complaint_id}
                            onClick={() => handleDownloadPdf(c)}
                            className="p-1.5 rounded-lg hover:bg-emerald-50 dark:hover:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 cursor-pointer disabled:opacity-50"
                            title="Download Complaint PDF"
                          >
                            <Download className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={busyId === c.complaint_id}
                            onClick={() => handleOpenWhatsApp(c)}
                            className="p-1.5 rounded-lg hover:bg-emerald-50 dark:hover:bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 cursor-pointer disabled:opacity-50"
                            title="Prepare WhatsApp Message"
                          >
                            <MessageSquare className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={busyId === c.complaint_id}
                            onClick={() => handleDelete(c)}
                            className="p-1.5 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-500/15 text-rose-600 dark:text-rose-400 cursor-pointer disabled:opacity-50"
                            title="Delete Complaint"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Complaint Details Modal */}
      {selected && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="app-card bg-white dark:bg-[#0C2340] max-w-2xl w-full max-h-[90vh] overflow-y-auto p-5 sm:p-6 space-y-4 shadow-2xl">
            <div className="flex items-start justify-between gap-2 border-b border-slate-100 dark:border-white/[0.08] pb-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs font-bold text-emerald-700 dark:text-emerald-300">{selected.complaint_id}</span>
                  <StatusBadge status={selected.status} />
                </div>
                <h3 className="text-base font-extrabold text-[#0C2340] dark:text-white mt-0.5">{selected.product_name}</h3>
              </div>
              <button type="button" onClick={() => setSelected(null)} className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-white/[0.08] cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div><span className="text-slate-400 block text-[10px] font-bold uppercase">Brand</span><strong className="text-[#0C2340] dark:text-white">{selected.brand || '—'}</strong></div>
              <div><span className="text-slate-400 block text-[10px] font-bold uppercase">Category</span><strong className="text-[#0C2340] dark:text-white">{selected.product_category || '—'}</strong></div>
              <div><span className="text-slate-400 block text-[10px] font-bold uppercase">FSSAI Licence</span><strong className="font-mono text-[#0C2340] dark:text-white">{selected.fssai_license || '—'}</strong></div>
              <div><span className="text-slate-400 block text-[10px] font-bold uppercase">Batch / Dates</span><strong className="font-mono text-[#0C2340] dark:text-white">{[selected.batch_number, selected.manufacturing_date && `MFG ${selected.manufacturing_date}`, selected.expiry_date && `EXP ${selected.expiry_date}`].filter(Boolean).join(' • ') || '—'}</strong></div>
              <div><span className="text-slate-400 block text-[10px] font-bold uppercase">Retail Store</span><strong className="text-[#0C2340] dark:text-white">{selected.store_name || '—'}</strong><span className="block text-[11px] text-slate-500">{selected.store_address} {selected.store_contact && `• ${selected.store_contact}`}</span></div>
              <div>
                <span className="text-slate-400 block text-[10px] font-bold uppercase">Location</span>
                <span className="text-[#0C2340] dark:text-white flex items-start gap-1">
                  <MapPin className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                  <span>{selected.location_address || '—'}</span>
                </span>
                {(selected.latitude !== null && selected.longitude !== null) && (
                  <span className="text-[11px] font-mono text-slate-500 block">{selected.latitude}, {selected.longitude}</span>
                )}
              </div>
              <div className="sm:col-span-2"><span className="text-slate-400 block text-[10px] font-bold uppercase">Grievance Category</span><strong className="text-rose-700 dark:text-rose-300">{selected.complaint_category || '—'}</strong></div>
              <div className="sm:col-span-2"><span className="text-slate-400 block text-[10px] font-bold uppercase">Consumer Remarks</span><p className="mt-1 p-2.5 rounded-lg bg-slate-50 dark:bg-white/[0.04] border border-slate-200 dark:border-white/[0.08] text-slate-700 dark:text-slate-200">{selected.consumer_remarks || '—'}</p></div>
            </div>

            {Array.isArray(selected.evidence_urls) && selected.evidence_urls.length > 0 && (
              <div className="space-y-2">
                <span className="text-[10px] font-bold uppercase text-slate-400 block">Evidence Files</span>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                  {selected.evidence_urls.map((ev, i) => (
                    <a
                      key={`${ev.path}-${i}`}
                      href={ev.signed_url || '#'}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="rounded-lg border border-slate-200 dark:border-white/[0.1] overflow-hidden bg-slate-50 dark:bg-white/[0.03] block hover:border-emerald-400"
                    >
                      {ev.signed_url && String(ev.mime_type || '').startsWith('image/') ? (
                        <img src={ev.signed_url} alt={ev.slot} className="w-full h-24 object-cover" />
                      ) : (
                        <div className="h-24 flex items-center justify-center text-xs text-slate-500">
                          <FileText className="w-6 h-6 mr-1" /> PDF / File
                        </div>
                      )}
                      <span className="block px-2 py-1 text-[10px] font-bold uppercase text-slate-600 dark:text-slate-300 truncate">{ev.slot} • {ev.filename}</span>
                    </a>
                  ))}
                </div>
              </div>
            )}

            {portals.length > 0 && selected.status !== 'submitted' && (
              <div className="p-3 rounded-xl bg-amber-50/70 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 space-y-1.5 text-xs">
                <span className="font-bold text-amber-900 dark:text-amber-200 block">Not yet officially submitted externally</span>
                <p className="text-amber-800 dark:text-amber-300 text-[11px]">Download your PDF dossier and submit it through an official government portal:</p>
                <div className="flex flex-wrap gap-2 pt-0.5">
                  {portals.map((p) => (
                    <a key={p.id} href={p.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white dark:bg-[#0C2340] border border-amber-300 text-[11px] font-bold text-[#0C2340] dark:text-white hover:bg-amber-100">
                      <span>{p.name}</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  ))}
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-white/[0.08]">
              <button
                type="button"
                onClick={() => handleDownloadPdf(selected)}
                className="px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" /> Download PDF
              </button>
              <button
                type="button"
                onClick={() => handleOpenWhatsApp(selected)}
                className="px-3.5 py-2 rounded-lg bg-[#0C2340] hover:bg-[#15325B] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <MessageSquare className="w-3.5 h-3.5" /> Open WhatsApp
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
