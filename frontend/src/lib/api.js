/**
 * frontend/src/lib/api.js
 * ==============================================================================
 * Communication client for LabelLens Python API Backend.
 * Automatically attaches Supabase Bearer access token on protected requests.
 * ==============================================================================
 */

import { getAccessToken } from './supabase';

const API_BASE = (
  import.meta.env.VITE_API_BASE_URL ||
  import.meta.env.VITE_API_URL ||
  ''
).replace(/\/+$/, '');

async function buildHeaders(extra = {}) {
  const headers = { ...extra };
  const token = await getAccessToken();
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

async function parseJsonSafe(res) {
  const text = await res.text();
  try {
    return text ? JSON.parse(text) : {};
  } catch {
    return { error: text || `Server returned HTTP ${res.status}` };
  }
}

/**
 * Health check & subsystem metrics
 */
export async function checkApiHealth() {
  const res = await fetch(`${API_BASE}/api/health`);
  return await parseJsonSafe(res);
}

/**
 * Fetch preset benchmark packaging samples
 */
export async function getBenchmarkSamples() {
  const res = await fetch(`${API_BASE}/api/samples`);
  return await parseJsonSafe(res);
}

/**
 * Run complete food label audit pipeline.
 * When signed in, backend automatically uploads images & PDF to private Supabase Storage
 * and persists results in the canonical `public.audits` table.
 */
export async function runAuditScan({ file = null, files = null, sampleName = null, scanId = null }) {
  const allFiles = files && Array.isArray(files)
    ? files
    : file
    ? (Array.isArray(file) ? file : [file])
    : [];

  if (allFiles.length === 0 && !sampleName) {
    throw new Error('Please select or capture at least one food package image (front, back, or nutrition panel).');
  }

  let response;

  if (allFiles.length > 0) {
    const formData = new FormData();
    allFiles.forEach((f) => {
      formData.append('files', f);
    });
    formData.append('file', allFiles[0]);
    if (sampleName) formData.append('sample_name', sampleName);
    if (scanId) formData.append('scan_id', scanId);

    const headers = await buildHeaders();
    response = await fetch(`${API_BASE}/api/audit/scan`, {
      method: 'POST',
      headers,
      body: formData
    });
  } else {
    const headers = await buildHeaders({ 'Content-Type': 'application/json' });
    response = await fetch(`${API_BASE}/api/audit/scan`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ sample_name: sampleName, scan_id: scanId })
    });
  }

  const result = await parseJsonSafe(response);
  if (!response.ok || !result.success) {
    throw new Error(result.error || 'Failed to complete food label audit');
  }
  return result.data;
}

/**
 * Save (or retry saving) an already-computed inspection to canonical `public.audits`.
 */
export async function saveAuditToCloud(auditPayload) {
  const headers = await buildHeaders({ 'Content-Type': 'application/json' });
  const res = await fetch(`${API_BASE}/api/audits/save`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ audit_payload: auditPayload })
  });
  const data = await parseJsonSafe(res);
  if (res.status === 401) {
    throw new Error('Please log in to save your inspection.');
  }
  if (!res.ok || !data.success) {
    throw new Error('Unable to save inspection. Please try again.');
  }
  return data;
}

/**
 * Authenticated Supabase scan history list (canonical `public.audits`)
 */
export async function fetchUserScans({ limit = 50, offset = 0, search = '', safetyStatus = '', sortDir = 'desc' } = {}) {
  const params = new URLSearchParams();
  params.set('limit', String(limit));
  params.set('offset', String(offset));
  params.set('sort_dir', sortDir === 'asc' ? 'asc' : 'desc');
  if (search && search.trim()) params.set('search', search.trim());
  if (safetyStatus && safetyStatus !== 'ALL') params.set('safety_status', safetyStatus.toLowerCase());

  const headers = await buildHeaders();
  const res = await fetch(`${API_BASE}/api/scans?${params.toString()}`, { headers });
  const data = await parseJsonSafe(res);
  if (!res.ok || !data.success) {
    throw new Error('Unable to load scan history right now. Please try again.');
  }
  return data;
}

/**
 * Fetch single scan detail with OCR, ingredients, nutrition, allergens, and reports
 */
export async function fetchScanDetail(scanId) {
  const headers = await buildHeaders();
  const res = await fetch(`${API_BASE}/api/scans/${encodeURIComponent(scanId)}`, { headers });
  const data = await parseJsonSafe(res);
  if (!res.ok || !data.success) {
    throw new Error(data.error || 'Failed to load scan details');
  }
  return data.data;
}

/**
 * Retry OCR + Gemini analysis on an existing saved Supabase scan (no duplicate scan).
 */
export async function retryScanAnalyze(scanId) {
  const headers = await buildHeaders();
  const res = await fetch(`${API_BASE}/api/scans/${encodeURIComponent(scanId)}/analyze`, {
    method: 'POST',
    headers
  });
  const data = await parseJsonSafe(res);
  if (!res.ok || !data.success) {
    throw new Error(data.error || 'Failed to retry scan analysis');
  }
  return data.data;
}

/**
 * Delete a scan (DB cascade + private storage files)
 */
export async function deleteUserScan(scanId) {
  const headers = await buildHeaders();
  const res = await fetch(`${API_BASE}/api/scans/${encodeURIComponent(scanId)}`, {
    method: 'DELETE',
    headers
  });
  const data = await parseJsonSafe(res);
  if (!res.ok || !data.success) {
    throw new Error(data.error || 'Failed to delete scan');
  }
  return data;
}

/**
 * Fetch signed URL for a scan's PDF report stored in Supabase Storage
 */
export async function fetchScanReportUrl(scanId) {
  const headers = await buildHeaders();
  const res = await fetch(`${API_BASE}/api/reports/${encodeURIComponent(scanId)}`, { headers });
  const data = await parseJsonSafe(res);
  if (!res.ok || !data.success) {
    throw new Error(data.error || 'Failed to fetch report link');
  }
  return data;
}

/**
 * Download PDF report bytes for a saved Supabase scan
 */
export async function downloadScanReport(scanId, productName = 'food_label') {
  const headers = await buildHeaders();
  const res = await fetch(`${API_BASE}/api/reports/${encodeURIComponent(scanId)}?download=1`, { headers });
  if (!res.ok) {
    const err = await parseJsonSafe(res);
    throw new Error(err.error || 'Failed to download PDF report');
  }
  const blob = await res.blob();
  const url = window.URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `labellens_${String(productName).toLowerCase().replace(/[^a-z0-9]/g, '_')}.pdf`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.URL.revokeObjectURL(url);
}

/**
 * Real dashboard statistics computed from authenticated user's Supabase records
 */
export async function fetchDashboardStats() {
  const headers = await buildHeaders();
  const res = await fetch(`${API_BASE}/api/dashboard/stats`, { headers });
  const data = await parseJsonSafe(res);
  if (!res.ok || !data.success) {
    throw new Error(data.error || 'Failed to load dashboard statistics');
  }
  return data.stats;
}

/**
 * Profile endpoints
 */
export async function fetchUserProfile() {
  const headers = await buildHeaders();
  const res = await fetch(`${API_BASE}/api/profile`, { headers });
  const data = await parseJsonSafe(res);
  if (!res.ok || !data.success) {
    throw new Error(data.error || 'Failed to load profile');
  }
  return data.profile;
}

export async function updateUserProfile(payload) {
  const headers = await buildHeaders({ 'Content-Type': 'application/json' });
  const res = await fetch(`${API_BASE}/api/profile`, {
    method: 'PUT',
    headers,
    body: JSON.stringify(payload)
  });
  const data = await parseJsonSafe(res);
  if (!res.ok || !data.success) {
    throw new Error(data.error || 'Failed to update profile');
  }
  return data.profile;
}

export async function uploadUserAvatar(file) {
  const formData = new FormData();
  formData.append('file', file);
  const headers = await buildHeaders();
  const res = await fetch(`${API_BASE}/api/profile/avatar`, {
    method: 'POST',
    headers,
    body: formData
  });
  const data = await parseJsonSafe(res);
  if (!res.ok || !data.success) {
    throw new Error(data.error || 'Failed to upload avatar');
  }
  return data;
}

/**
 * Request ReportLab PDF report generation
 */
export async function downloadAuditPdf(auditData, auditMetadata = null) {
  const safeAudit = auditData && typeof auditData === 'object' ? auditData : {};
  const payload = {
    ...safeAudit,
    audit_metadata: auditMetadata || safeAudit.audit_metadata || safeAudit.inspection_details || {}
  };

  const headers = await buildHeaders({ 'Content-Type': 'application/json' });
  const res = await fetch(`${API_BASE}/api/audit/pdf`, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload)
  });

  if (!res.ok) {
    throw new Error('Failed to generate PDF audit report');
  }

  const blob = await res.blob();
  const url = window.URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  const pName = safeAudit.parsed_label?.product_information?.product_name || auditMetadata?.product_name || 'food_label';
  a.download = `audit_report_${String(pName).toLowerCase().replace(/[^a-z0-9]/g, '_')}.pdf`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.URL.revokeObjectURL(url);
}

/**
 * Upload physical product evidence photograph(s)
 */
export async function uploadEvidenceImage(files) {
  const formData = new FormData();
  const fileList = Array.isArray(files) ? files : [files];
  fileList.forEach((f) => {
    formData.append('files', f);
    formData.append('file', f);
  });

  const headers = await buildHeaders();
  const res = await fetch(`${API_BASE}/api/audit/upload-evidence`, {
    method: 'POST',
    headers,
    body: formData
  });

  const data = await parseJsonSafe(res);
  if (!res.ok || !data.success) {
    throw new Error(data.error || 'Failed to upload evidence image');
  }
  return data;
}

/**
 * Formulate statutory complaint dossier with ground inspection metadata
 */
export async function generateComplaint(auditData, options = {}) {
  const userRemarks = typeof options === 'string' ? options : (options.userRemarks || options.descriptiveSummary || '');
  const inspectionDetails = typeof options === 'object' ? options : {};
  const effectiveAudit = auditData || {};

  const payload = {
    parsed_label: effectiveAudit.parsed_label || {},
    compliance_result: effectiveAudit.compliance_result || {},
    health_report: effectiveAudit.health_report || {},
    retrieved_regulations: effectiveAudit.retrieved_regulations || [],
    user_remarks: userRemarks,
    product_name: inspectionDetails.productName || inspectionDetails.product_name || '',
    company_name: inspectionDetails.companyName || inspectionDetails.company_name || '',
    shop_name: inspectionDetails.shopName || inspectionDetails.shop_name || '',
    fssai_license: inspectionDetails.fssaiLicense || inspectionDetails.fssai_license || '',
    map_link: inspectionDetails.mapLink || inspectionDetails.map_link || '',
    organization_name: inspectionDetails.organizationName || inspectionDetails.orgName || 'FSSAI National Consumer Helpline',
    inspection_date: inspectionDetails.inspectionDate || inspectionDetails.date || '',
    inspection_location: inspectionDetails.inspectionLocation || inspectionDetails.location || '',
    inspector_name: inspectionDetails.inspectorName || 'Consumer Complainant',
    descriptive_summary: inspectionDetails.descriptiveSummary || userRemarks,
    product_image: inspectionDetails.productImage || '',
    product_images: inspectionDetails.productImages || (inspectionDetails.productImage ? [inspectionDetails.productImage] : []),
    action_recommended: inspectionDetails.actionRecommended || '',
    batch_number: inspectionDetails.batchNumber || ''
  };

  const headers = await buildHeaders({ 'Content-Type': 'application/json' });
  const res = await fetch(`${API_BASE}/api/complaints/generate`, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload)
  });

  const data = await parseJsonSafe(res);
  if (!res.ok || !data.success) {
    throw new Error(data.error || 'Failed to formulate complaint');
  }
  return data.complaint;
}

/**
 * Export dossier in 4 standard formats (PDF, JSON, CSV, TXT)
 */
export async function exportComplaintDossier(complaintObj) {
  const headers = await buildHeaders({ 'Content-Type': 'application/json' });
  const res = await fetch(`${API_BASE}/api/complaints/export`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ complaint: complaintObj })
  });

  const data = await parseJsonSafe(res);
  if (!res.ok || !data.success) {
    throw new Error(data.error || 'Failed to export dossier');
  }
  return data.exports;
}

/**
 * Preview or transmit SMTP email
 */
export async function previewOrSendEmail({ complaint, recipient, sendNow = false, provider = 'gmail', smtpUser = '', smtpPassword = '' }) {
  const headers = await buildHeaders({ 'Content-Type': 'application/json' });
  const res = await fetch(`${API_BASE}/api/complaints/email`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      complaint,
      recipient,
      send_now: sendNow,
      provider,
      smtp_user: smtpUser,
      smtp_password: smtpPassword
    })
  });

  const data = await parseJsonSafe(res);
  if (!res.ok || (sendNow && !data.success)) {
    throw new Error(data.error || data.message || 'Email operation failed');
  }
  return data;
}

/**
 * Generate formatted WhatsApp message & Click-to-Chat deep links
 */
export async function generateWhatsAppAlert({ complaint, phoneNumber = '', customNote = '' }) {
  const headers = await buildHeaders({ 'Content-Type': 'application/json' });
  const res = await fetch(`${API_BASE}/api/complaints/whatsapp`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      complaint,
      phone_number: phoneNumber,
      custom_note: customNote
    })
  });

  const data = await parseJsonSafe(res);
  if (!res.ok || !data.success) {
    throw new Error(data.error || 'Failed to generate WhatsApp alert');
  }
  return data.payload;
}

/**
 * Fetch complaint history (authenticated Supabase complaints when signed in, else local SQLite)
 */
export async function fetchLocalHistory() {
  const headers = await buildHeaders();
  const res = await fetch(`${API_BASE}/api/history`, { headers });
  const data = await parseJsonSafe(res);
  if (!res.ok) {
    throw new Error(data.error || 'Failed to fetch history');
  }
  return data;
}

/**
 * Create or save a complaint record in Supabase (authenticated)
 */
export async function saveComplaintRecord(payload) {
  const headers = await buildHeaders({ 'Content-Type': 'application/json' });
  const res = await fetch(`${API_BASE}/api/complaints`, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  const data = await parseJsonSafe(res);
  if (!res.ok || !data.success) {
    const err = new Error(data.error || 'Failed to save complaint');
    err.missingFields = data.missing_fields || [];
    throw err;
  }
  return data;
}

/**
 * List authenticated user's complaints from Supabase
 */
export async function listComplaints({ status = '', limit = 100 } = {}) {
  const params = new URLSearchParams({ limit: String(limit) });
  if (status) params.set('status', status);
  const headers = await buildHeaders();
  const res = await fetch(`${API_BASE}/api/complaints?${params.toString()}`, { headers });
  const data = await parseJsonSafe(res);
  if (!res.ok || !data.success) {
    throw new Error(data.error || 'Failed to load complaints');
  }
  return data;
}

/**
 * Get single complaint detail with fresh signed evidence URLs
 */
export async function getComplaintDetail(complaintId) {
  const headers = await buildHeaders();
  const res = await fetch(`${API_BASE}/api/complaints/${encodeURIComponent(complaintId)}`, { headers });
  const data = await parseJsonSafe(res);
  if (!res.ok || !data.success) {
    throw new Error(data.error || 'Failed to load complaint details');
  }
  return data;
}

/**
 * Update a user-owned complaint record or status
 */
export async function updateComplaintRecord(complaintId, payload) {
  const headers = await buildHeaders({ 'Content-Type': 'application/json' });
  const res = await fetch(`${API_BASE}/api/complaints/${encodeURIComponent(complaintId)}`, {
    method: 'PUT',
    headers,
    body: JSON.stringify(payload),
  });
  const data = await parseJsonSafe(res);
  if (!res.ok || !data.success) {
    throw new Error(data.error || 'Failed to update complaint');
  }
  return data.complaint;
}

/**
 * Delete a user-owned complaint record and its stored evidence
 */
export async function deleteComplaintRecord(complaintId) {
  const headers = await buildHeaders();
  const res = await fetch(`${API_BASE}/api/complaints/${encodeURIComponent(complaintId)}`, {
    method: 'DELETE',
    headers,
  });
  const data = await parseJsonSafe(res);
  if (!res.ok || !data.success) {
    throw new Error(data.error || 'Failed to delete complaint');
  }
  return data;
}

/**
 * Upload categorized complaint evidence file ('front' | 'back' | 'bill' | 'extra') to Supabase Storage
 */
export async function uploadComplaintEvidence(complaintId, file, slot = 'extra') {
  const formData = new FormData();
  formData.append('slot', slot);
  formData.append('file', file);
  const headers = await buildHeaders();
  const res = await fetch(`${API_BASE}/api/complaints/${encodeURIComponent(complaintId)}/evidence`, {
    method: 'POST',
    headers,
    body: formData,
  });
  const data = await parseJsonSafe(res);
  if (!res.ok || !data.success) {
    throw new Error(data.error || 'Failed to upload evidence file');
  }
  return data;
}

/**
 * Download ReportLab PDF dossier for a saved Supabase complaint
 */
export async function downloadComplaintPdf(complaintId) {
  const headers = await buildHeaders();
  const res = await fetch(`${API_BASE}/api/complaints/${encodeURIComponent(complaintId)}/pdf`, {
    method: 'GET',
    headers,
  });
  if (!res.ok) {
    const err = await parseJsonSafe(res);
    throw new Error(err.error || 'Failed to generate complaint PDF');
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${String(complaintId).replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/**
 * Update complaint investigation status and officer notes
 */
export async function updateComplaintStatus(complaintId, status, officerNotes = null) {
  const payload = { complaint_id: complaintId };
  if (status) payload.status = status;
  if (officerNotes !== null) payload.officer_notes = officerNotes;
  const headers = await buildHeaders({ 'Content-Type': 'application/json' });
  const res = await fetch(`${API_BASE}/api/complaints/status`, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload)
  });
  const data = await parseJsonSafe(res);
  if (!res.ok) {
    throw new Error(data.error || 'Failed to update complaint status');
  }
  return data;
}

/**
 * Direct semantic query against ChromaDB FSSAI regulations
 */
export async function searchKnowledge({ query, topK = 5, filterSource = null, filterChunkType = null }) {
  const headers = await buildHeaders({ 'Content-Type': 'application/json' });
  const res = await fetch(`${API_BASE}/api/knowledge/search`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      query,
      top_k: topK,
      filter_source: filterSource,
      filter_chunk_type: filterChunkType
    })
  });

  const data = await parseJsonSafe(res);
  if (!res.ok || !data.success) {
    throw new Error(data.error || 'Failed to search knowledge base');
  }
  return data.data;
}

/**
 * Retrieve human-verified OCR corrections for a saved scan (never overwrites original OCR)
 */
export async function fetchOcrCorrections(scanId) {
  const headers = await buildHeaders();
  const res = await fetch(`${API_BASE}/api/scans/${encodeURIComponent(scanId)}/ocr-corrections`, { headers });
  const data = await parseJsonSafe(res);
  if (!res.ok || !data.success) {
    throw new Error(data.error || 'Failed to load OCR corrections');
  }
  return data.corrections || [];
}

/**
 * Persist a human-verified OCR correction separately from the original OCR extraction
 */
export async function saveOcrCorrection(scanId, payload) {
  const headers = await buildHeaders({ 'Content-Type': 'application/json' });
  const res = await fetch(`${API_BASE}/api/scans/${encodeURIComponent(scanId)}/ocr-corrections`, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload)
  });
  const data = await parseJsonSafe(res);
  if (!res.ok || !data.success) {
    throw new Error(data.error || 'Failed to save OCR correction');
  }
  return data.corrections || [];
}
