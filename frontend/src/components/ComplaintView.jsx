import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  Store, Building, Calendar, MapPin, Camera, FileText,
  MessageSquare, Send, Download, CheckCircle2, AlertTriangle,
  Upload, X, ShieldAlert, Navigation, Trash2, ExternalLink,
  SwitchCamera, ChevronRight, ChevronLeft, Check, Loader2,
  AlertCircle, Save, History, Plus
} from 'lucide-react';
import {
  saveComplaintRecord,
  uploadComplaintEvidence,
  generateWhatsAppAlert,
  downloadComplaintPdf,
} from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { cleanProductName } from '../lib/formatters';
import ComplaintHistoryPanel from './ComplaintHistoryPanel';

const STEPS = [
  { id: 1, title: 'Retail Store', icon: Store },
  { id: 2, title: 'Product Info', icon: Building },
  { id: 3, title: 'Location & Map', icon: MapPin },
  { id: 4, title: 'Photos & Proof', icon: Camera },
  { id: 5, title: 'Grievance & Remarks', icon: ShieldAlert },
  { id: 6, title: 'Review & Send', icon: Send },
];

const COMPLAINT_CATEGORIES = [
  'Misleading packaging claims',
  'Incorrect ingredients declaration',
  'Unpermitted additives',
  'Missing statutory declarations',
  'Expired or defective products',
  'Other food safety issue',
];

const OFFICIAL_PORTALS = [
  {
    id: 'foscos',
    name: 'FSSAI FoSCoS Portal',
    url: 'https://foscos.fssai.gov.in/',
    note: 'Official FSSAI consumer grievance & licence verification portal.',
  },
  {
    id: 'nch',
    name: 'National Consumer Helpline (1915)',
    url: 'https://consumerhelpline.gov.in/',
    note: 'Official Government of India consumer grievance portal.',
  },
];

const EVIDENCE_SLOTS = [
  { slot: 'front', label: 'Front Package Image', hint: 'Brand, product name & front claims', accept: 'image/*' },
  { slot: 'back', label: 'Back Package Image', hint: 'Ingredients, nutrition & FSSAI licence', accept: 'image/*' },
  { slot: 'bill', label: 'Bill / Purchase Proof', hint: 'Receipt photo or PDF invoice', accept: 'image/*,application/pdf' },
];

const STATUS_BADGE = {
  draft: { label: 'Draft', cls: 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-white/[0.08] dark:text-slate-300 dark:border-white/[0.15]' },
  saved: { label: 'Saved', cls: 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-500/15 dark:text-blue-300 dark:border-blue-500/30' },
  ready_to_submit: { label: 'Ready to submit', cls: 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30' },
  submitted: { label: 'Submitted', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30' },
  under_review: { label: 'Under review', cls: 'bg-purple-50 text-purple-800 border-purple-200 dark:bg-purple-500/15 dark:text-purple-300 dark:border-purple-500/30' },
  resolved: { label: 'Resolved', cls: 'bg-emerald-100 text-emerald-800 border-emerald-300' },
  rejected: { label: 'Rejected', cls: 'bg-rose-50 text-rose-700 border-rose-200' },
};

export default function ComplaintView({ auditData }) {
  const { user } = useAuth();

  // Top mode: 'form' | 'history'
  const [viewMode, setViewMode] = useState('form');
  const [historyRefresh, setHistoryRefresh] = useState(0);
  const [currentStep, setCurrentStep] = useState(1);

  // Complaint record metadata (from Supabase once saved)
  const [complaintId, setComplaintId] = useState('');
  const [complaintStatus, setComplaintStatus] = useState('draft');
  const [storageTable, setStorageTable] = useState('');
  const [externalReference, setExternalReference] = useState('');
  const [officialApiConfigured, setOfficialApiConfigured] = useState(false);
  const [officialPortals, setOfficialPortals] = useState(OFFICIAL_PORTALS);

  // Step 1: Retail Store
  const [storeName, setStoreName] = useState('');
  const [storeAddress, setStoreAddress] = useState('');
  const [storeContact, setStoreContact] = useState('');
  const [purchaseDate, setPurchaseDate] = useState(() => new Date().toISOString().split('T')[0]);

  // Step 2: Product Information
  const [productName, setProductName] = useState('');
  const [brand, setBrand] = useState('');
  const [productCategory, setProductCategory] = useState('');
  const [fssaiLicense, setFssaiLicense] = useState('');
  const [batchNumber, setBatchNumber] = useState('');
  const [manufacturingDate, setManufacturingDate] = useState('');
  const [expiryDate, setExpiryDate] = useState('');

  // Step 3: Location & Map
  const [locationAddress, setLocationAddress] = useState('');
  const [latitude, setLatitude] = useState('');
  const [longitude, setLongitude] = useState('');
  const [mapLink, setMapLink] = useState('');
  const [locatingGps, setLocatingGps] = useState(false);
  const [gpsError, setGpsError] = useState('');

  // Step 4: Categorized Evidence Files
  // Map of slot -> { file?, previewUrl?, signedUrl?, path?, filename?, mimeType?, uploading? }
  const [slotFiles, setSlotFiles] = useState({ front: null, back: null, bill: null });
  const [extraFiles, setExtraFiles] = useState([]);
  const slotInputRefs = useRef({});
  const extraInputRef = useRef(null);

  // Optional live camera modal
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraSlot, setCameraSlot] = useState('front');
  const [facingMode, setFacingMode] = useState('environment');
  const videoRef = useRef(null);
  const streamRef = useRef(null);

  // Step 5: Grievance & Remarks
  const [complaintCategory, setComplaintCategory] = useState(COMPLAINT_CATEGORIES[0]);
  const [targetAuthority, setTargetAuthority] = useState('FSSAI National Consumer Helpline (NCH)');
  const [actionRequested, setActionRequested] = useState('Formal Inspection & Laboratory Testing (Sec 38)');
  const [consumerRemarks, setConsumerRemarks] = useState('');
  const [whatsappPhone, setWhatsappPhone] = useState('');

  // Action feedback states
  const [busy, setBusy] = useState(false);
  const [busyLabel, setBusyLabel] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [waNotice, setWaNotice] = useState('');
  const [waPreparedUrl, setWaPreparedUrl] = useState('');
  const [lastDraftAt, setLastDraftAt] = useState('');
  const [directActionDone, setDirectActionDone] = useState(false);

  // Auto-populate product info from inspected auditData (never overwriting an actively edited saved complaint)
  useEffect(() => {
    if (!auditData || complaintId) return;
    const pInfo = auditData.parsed_label?.product_information || auditData.structured_inspection?.product_information || {};
    const reg = auditData.parsed_label?.regulatory_details || auditData.structured_inspection?.regulatory_details || {};
    const dates = auditData.parsed_label?.manufacturing_and_expiry || auditData.structured_inspection?.dates_and_batch || {};

    const rawProdName = pInfo.product_name || '';
    const rawBrand = pInfo.brand_name || pInfo.manufacturer_name || '';
    if (rawProdName) setProductName(cleanProductName(rawProdName, rawBrand));
    if (rawBrand) setBrand(rawBrand);
    if (pInfo.food_category) setProductCategory(pInfo.food_category);
    if (reg.fssai_license_number) setFssaiLicense(reg.fssai_license_number);
    if (dates.batch_number || reg.batch_number) setBatchNumber(dates.batch_number || reg.batch_number);
    if (dates.manufacturing_date || dates.date_of_manufacture) setManufacturingDate(dates.manufacturing_date || dates.date_of_manufacture);
    if (dates.expiry_date || dates.best_before) setExpiryDate(dates.expiry_date || dates.best_before);
  }, [auditData, complaintId]);

  // Save lightweight text draft locally for browser refresh safety (never pretends to be cloud-saved)
  useEffect(() => {
    try {
      localStorage.setItem('labellens_complaint_draft_v2', JSON.stringify({
        storeName, storeAddress, storeContact, purchaseDate,
        productName, brand, productCategory, fssaiLicense, batchNumber,
        manufacturingDate, expiryDate, locationAddress, latitude, longitude,
        mapLink, complaintCategory, targetAuthority, actionRequested, consumerRemarks,
      }));
      setLastDraftAt(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
    } catch {}
  }, [
    storeName, storeAddress, storeContact, purchaseDate, productName, brand,
    productCategory, fssaiLicense, batchNumber, manufacturingDate, expiryDate,
    locationAddress, latitude, longitude, mapLink, complaintCategory,
    targetAuthority, actionRequested, consumerRemarks,
  ]);

  // Cleanup camera stream and blob URLs on unmount
  useEffect(() => {
    return () => {
      stopCamera();
      Object.values(slotFiles).forEach((item) => {
        if (item?.previewUrl?.startsWith('blob:')) URL.revokeObjectURL(item.previewUrl);
      });
      extraFiles.forEach((item) => {
        if (item?.previewUrl?.startsWith('blob:')) URL.revokeObjectURL(item.previewUrl);
      });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (cameraActive && videoRef.current && streamRef.current) {
      videoRef.current.srcObject = streamRef.current;
      videoRef.current.play().catch(() => {});
    }
  }, [cameraActive]);

  const stopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraActive(false);
  };

  const startCameraForSlot = async (slot, mode = facingMode) => {
    setCameraSlot(slot);
    try {
      if (streamRef.current) streamRef.current.getTracks().forEach((t) => t.stop());
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: mode, width: { ideal: 1280 }, height: { ideal: 720 } },
      });
      streamRef.current = stream;
      setCameraActive(true);
    } catch {
      slotInputRefs.current[slot]?.click();
    }
  };

  const capturePhoto = () => {
    if (!videoRef.current) return;
    const video = videoRef.current;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth || 1280;
    canvas.height = video.videoHeight || 720;
    canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
    canvas.toBlob((blob) => {
      if (blob) {
        const f = new File([blob], `${cameraSlot}_${Date.now()}.jpg`, { type: 'image/jpeg' });
        handleSelectSlotFile(cameraSlot, f);
      }
      stopCamera();
    }, 'image/jpeg', 0.92);
  };

  const handleSelectSlotFile = (slot, file) => {
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) {
      setErrorMsg('File exceeds the 10 MB upload limit.');
      return;
    }
    setErrorMsg('');
    const previewUrl = file.type.startsWith('image/') ? URL.createObjectURL(file) : null;
    setSlotFiles((prev) => {
      if (prev[slot]?.previewUrl?.startsWith('blob:')) URL.revokeObjectURL(prev[slot].previewUrl);
      return {
        ...prev,
        [slot]: {
          file,
          previewUrl,
          filename: file.name,
          mimeType: file.type || 'image/jpeg',
          path: null,
          signedUrl: null,
          uploading: false,
        },
      };
    });
  };

  const removeSlotFile = (slot) => {
    setSlotFiles((prev) => {
      if (prev[slot]?.previewUrl?.startsWith('blob:')) URL.revokeObjectURL(prev[slot].previewUrl);
      return { ...prev, [slot]: null };
    });
  };

  const handleAddExtraFiles = (fileList) => {
    if (!fileList?.length) return;
    const additions = [];
    for (const f of Array.from(fileList)) {
      if (f.size > 10 * 1024 * 1024) {
        setErrorMsg(`"${f.name}" exceeds the 10 MB limit.`);
        continue;
      }
      additions.push({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        file: f,
        previewUrl: f.type.startsWith('image/') ? URL.createObjectURL(f) : null,
        filename: f.name,
        mimeType: f.type || 'image/jpeg',
        path: null,
        signedUrl: null,
      });
    }
    if (additions.length) setExtraFiles((prev) => [...prev, ...additions]);
  };

  const handleDetectGps = () => {
    setGpsError('');
    if (!navigator.geolocation) {
      setGpsError('Geolocation is not supported by this browser. Enter the store address manually.');
      return;
    }
    setLocatingGps(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = pos.coords.latitude.toFixed(6);
        const lng = pos.coords.longitude.toFixed(6);
        setLatitude(lat);
        setLongitude(lng);
        setMapLink(`https://www.google.com/maps?q=${lat},${lng}`);
        setLocatingGps(false);
      },
      (err) => {
        setGpsError(err.message || 'Location permission denied or unavailable. Enter the address manually.');
        setLocatingGps(false);
      },
      { timeout: 10000, enableHighAccuracy: true }
    );
  };

  // Live readiness checks shared by Step 6 validation AND Right Live Dossier Preview
  const readiness = useMemo(() => {
    const s1 = Boolean(storeName.trim() && purchaseDate);
    const s2 = Boolean(productName.trim() && brand.trim());
    const s3 = Boolean(locationAddress.trim() || (latitude && longitude));
    const attachedCount = Object.values(slotFiles).filter(Boolean).length + extraFiles.length;
    const s4 = attachedCount > 0;
    const s5 = Boolean(complaintCategory && consumerRemarks.trim());
    const missing = [];
    if (!storeName.trim()) missing.push('Store Name (Step 1)');
    if (!purchaseDate) missing.push('Purchase Date (Step 1)');
    if (!productName.trim()) missing.push('Product Name (Step 2)');
    if (!brand.trim()) missing.push('Brand / Company (Step 2)');
    if (!s3) missing.push('Store Location Address or GPS (Step 3)');
    if (!complaintCategory) missing.push('Complaint Category (Step 5)');
    if (!consumerRemarks.trim()) missing.push('Consumer Remarks (Step 5)');
    return {
      s1, s2, s3, s4, s5,
      attachedCount,
      missing,
      isReadyToSubmit: missing.length === 0,
    };
  }, [storeName, purchaseDate, productName, brand, locationAddress, latitude, longitude, slotFiles, extraFiles, complaintCategory, consumerRemarks]);

  const buildApiPayload = (statusOverride = 'saved', attemptExternal = false, channel = 'saved') => {
    const resolvedAuditId = (typeof auditData?.scan_id === 'string' && /^[0-9a-f-]{36}$/i.test(auditData.scan_id))
      ? auditData.scan_id
      : (typeof auditData?.audit_id === 'string' && /^[0-9a-f-]{36}$/i.test(auditData.audit_id))
      ? auditData.audit_id
      : null;

    // Preserve only real Supabase Storage evidence entries (never blob: URLs)
    const persistedEv = [];
    Object.entries(slotFiles).forEach(([slot, item]) => {
      if (item?.path) {
        persistedEv.push({
          slot,
          bucket: item.bucket || (item.mimeType === 'application/pdf' ? 'analysis-reports' : 'product-images'),
          path: item.path,
          filename: item.filename,
          mime_type: item.mimeType || 'image/jpeg',
        });
      }
    });
    extraFiles.forEach((item) => {
      if (item?.path) {
        persistedEv.push({
          slot: 'extra',
          bucket: item.bucket || 'product-images',
          path: item.path,
          filename: item.filename,
          mime_type: item.mimeType || 'image/jpeg',
        });
      }
    });

    return {
      complaint_id: complaintId || undefined,
      audit_id: resolvedAuditId,
      store_name: storeName.trim(),
      store_address: storeAddress.trim(),
      store_contact: storeContact.trim(),
      purchase_date: purchaseDate || null,
      product_name: productName.trim(),
      brand: brand.trim(),
      product_category: productCategory.trim(),
      fssai_license: fssaiLicense.trim(),
      batch_number: batchNumber.trim(),
      manufacturing_date: manufacturingDate.trim(),
      expiry_date: expiryDate.trim(),
      location_address: locationAddress.trim() || (latitude && longitude ? `GPS: ${latitude}, ${longitude}` : ''),
      latitude: latitude !== '' ? Number(latitude) : null,
      longitude: longitude !== '' ? Number(longitude) : null,
      map_link: mapLink.trim() || (latitude && longitude ? `https://www.google.com/maps?q=${latitude},${longitude}` : ''),
      complaint_category: complaintCategory,
      target_authority: targetAuthority,
      action_requested: actionRequested,
      consumer_remarks: consumerRemarks.trim(),
      submission_channel: channel,
      status: statusOverride,
      attempt_external_submit: attemptExternal,
      evidence_urls: persistedEv,
      complaint_payload: auditData ? {
        compliance_result: auditData.compliance_result || null,
        health_report: auditData.health_report || null,
      } : {},
    };
  };

  /**
   * Uploads any pending local files to Supabase Storage AFTER the complaint record exists.
   * Returns updated hydrated complaint from backend.
   */
  const uploadPendingEvidence = async (activeComplaintId) => {
    let latestComp = null;
    const uploadWarnings = [];

    for (const slot of ['front', 'back', 'bill']) {
      const item = slotFiles[slot];
      if (!item?.file || item.path) continue;
      setBusyLabel(`Uploading ${slot} evidence…`);
      setSlotFiles((prev) => ({ ...prev, [slot]: { ...prev[slot], uploading: true } }));
      try {
        const res = await uploadComplaintEvidence(activeComplaintId, item.file, slot);
        latestComp = res.complaint || latestComp;
        setSlotFiles((prev) => ({
          ...prev,
          [slot]: {
            ...prev[slot],
            file: null,
            path: res.evidence.path,
            bucket: res.evidence.bucket,
            signedUrl: res.evidence.signed_url,
            filename: res.evidence.filename,
            mimeType: res.evidence.mime_type,
            uploading: false,
          },
        }));
      } catch (err) {
        setSlotFiles((prev) => ({ ...prev, [slot]: { ...prev[slot], uploading: false } }));
        uploadWarnings.push(`${slot}: ${err.message}`);
      }
    }

    const updatedExtras = [...extraFiles];
    for (let i = 0; i < updatedExtras.length; i += 1) {
      const item = updatedExtras[i];
      if (!item?.file || item.path) continue;
      setBusyLabel(`Uploading extra photo ${i + 1}…`);
      try {
        const res = await uploadComplaintEvidence(activeComplaintId, item.file, 'extra');
        latestComp = res.complaint || latestComp;
        updatedExtras[i] = {
          ...item,
          file: null,
          path: res.evidence.path,
          bucket: res.evidence.bucket,
          signedUrl: res.evidence.signed_url,
        };
      } catch (err) {
        uploadWarnings.push(`${item.filename}: ${err.message}`);
      }
    }
    setExtraFiles(updatedExtras);
    return { latestComp, uploadWarnings };
  };

  const ensureSavedInSupabase = async ({ status = 'saved', channel = 'saved', attemptExternal = false } = {}) => {
    if (!user) {
      throw new Error('Please sign in to save complaints and upload evidence to Supabase.');
    }
    if (!productName.trim()) {
      setCurrentStep(2);
      throw new Error('Product name is required (Step 2).');
    }

    setBusyLabel('Saving complaint to Supabase…');
    const saveRes = await saveComplaintRecord(buildApiPayload(status, attemptExternal, channel));
    const saved = saveRes.complaint;
    setComplaintId(saved.complaint_id);
    setComplaintStatus(saved.status);
    setStorageTable(saveRes.storage_table || saved.storage_table || '');
    setExternalReference(saved.external_reference || '');
    setOfficialApiConfigured(Boolean(saveRes.official_api_configured));
    if (Array.isArray(saveRes.official_portals) && saveRes.official_portals.length > 0) {
      setOfficialPortals(saveRes.official_portals);
    }

    const { latestComp, uploadWarnings } = await uploadPendingEvidence(saved.complaint_id);
    setHistoryRefresh((n) => n + 1);

    return {
      complaint: latestComp || saved,
      saveRes,
      uploadWarnings,
    };
  };

  const handleSaveComplaint = async () => {
    setBusy(true);
    setErrorMsg('');
    setSuccessMsg('');
    setWaNotice('');
    try {
      const targetStatus = readiness.isReadyToSubmit ? 'ready_to_submit' : 'saved';
      const { complaint, saveRes, uploadWarnings } = await ensureSavedInSupabase({ status: targetStatus, channel: 'saved' });
      const tblNote = saveRes.storage_table ? ` (Supabase table: ${saveRes.storage_table})` : '';
      setSuccessMsg(`Saved complaint ${complaint.complaint_id}${tblNote}.`);
      if (uploadWarnings.length > 0) {
        setErrorMsg(`Complaint saved, but some files failed to upload: ${uploadWarnings.join('; ')}`);
      }
    } catch (err) {
      setErrorMsg(err.message || 'Unable to save complaint.');
    } finally {
      setBusy(false);
      setBusyLabel('');
    }
  };

  const handleWhatsAppDispatch = async () => {
    if (!readiness.isReadyToSubmit) {
      setErrorMsg(`Complete required fields first: ${readiness.missing.join(', ')}`);
      return;
    }
    setBusy(true);
    setErrorMsg('');
    setSuccessMsg('');
    setWaNotice('');
    setWaPreparedUrl('');
    try {
      const { complaint, uploadWarnings } = await ensureSavedInSupabase({
        status: 'ready_to_submit',
        channel: 'whatsapp',
      });
      setBusyLabel('Preparing WhatsApp message…');
      const waPayload = await generateWhatsAppAlert({
        complaint,
        phoneNumber: whatsappPhone.trim(),
      });
      const url = waPayload.whatsapp_mobile_url || waPayload.whatsapp_web_url;
      setWaPreparedUrl(url);
      window.open(url, '_blank', 'noopener,noreferrer');
      setSuccessMsg(`Complaint ${complaint.complaint_id} saved to Supabase.`);
      setWaNotice('WhatsApp opened with your prepared summary. Select your recipient and press Send manually — LabelLens does not confirm WhatsApp delivery.');
      if (uploadWarnings.length > 0) {
        setErrorMsg(`Some evidence uploads failed: ${uploadWarnings.join('; ')}`);
      }
    } catch (err) {
      setErrorMsg(err.message || 'Failed to prepare WhatsApp complaint.');
    } finally {
      setBusy(false);
      setBusyLabel('');
    }
  };

  const handleDirectSend = async () => {
    if (!readiness.isReadyToSubmit) {
      setErrorMsg(`Complete required fields before submitting: ${readiness.missing.join(', ')}`);
      return;
    }
    setBusy(true);
    setErrorMsg('');
    setSuccessMsg('');
    setWaNotice('');
    setDirectActionDone(false);
    try {
      const { complaint, saveRes, uploadWarnings } = await ensureSavedInSupabase({
        status: 'ready_to_submit',
        channel: 'official_portal',
        attemptExternal: true,
      });
      setDirectActionDone(true);
      if (saveRes.external_submitted && complaint.external_reference) {
        setSuccessMsg(`Officially submitted! Complaint ID: ${complaint.complaint_id} | External Ref: ${complaint.external_reference}`);
      } else {
        setSuccessMsg(
          `Saved in LabelLens as "Ready to submit" (ID: ${complaint.complaint_id}). ` +
          `${saveRes.message || 'No official government API is configured — use the portal links below to submit manually.'}`
        );
      }
      if (uploadWarnings.length > 0) {
        setErrorMsg(`Some evidence uploads failed: ${uploadWarnings.join('; ')}`);
      }
    } catch (err) {
      setErrorMsg(err.message || 'Unable to process complaint.');
    } finally {
      setBusy(false);
      setBusyLabel('');
    }
  };

  const handleDownloadCurrentPdf = async () => {
    if (!complaintId) {
      setErrorMsg('Save the complaint first to generate its PDF dossier.');
      return;
    }
    setBusy(true);
    setBusyLabel('Generating complaint PDF…');
    try {
      await downloadComplaintPdf(complaintId);
    } catch (err) {
      setErrorMsg(err.message || 'Failed to generate complaint PDF.');
    } finally {
      setBusy(false);
      setBusyLabel('');
    }
  };

  const handleResumeFromHistory = (c) => {
    setComplaintId(c.complaint_id || '');
    setComplaintStatus(c.status || 'saved');
    setStorageTable(c.storage_table || '');
    setExternalReference(c.external_reference || '');
    setStoreName(c.store_name || '');
    setStoreAddress(c.store_address || '');
    setStoreContact(c.store_contact || '');
    setPurchaseDate(c.purchase_date || new Date().toISOString().split('T')[0]);
    setProductName(c.product_name || '');
    setBrand(c.brand || '');
    setProductCategory(c.product_category || '');
    setFssaiLicense(c.fssai_license || '');
    setBatchNumber(c.batch_number || '');
    setManufacturingDate(c.manufacturing_date || '');
    setExpiryDate(c.expiry_date || '');
    setLocationAddress(c.location_address || '');
    setLatitude(c.latitude !== null && c.latitude !== undefined ? String(c.latitude) : '');
    setLongitude(c.longitude !== null && c.longitude !== undefined ? String(c.longitude) : '');
    setMapLink(c.map_link || '');
    setComplaintCategory(c.complaint_category || COMPLAINT_CATEGORIES[0]);
    setTargetAuthority(c.target_authority || 'FSSAI National Consumer Helpline (NCH)');
    setActionRequested(c.action_requested || 'Formal Inspection & Laboratory Testing (Sec 38)');
    setConsumerRemarks(c.consumer_remarks || '');

    const nextSlots = { front: null, back: null, bill: null };
    const nextExtras = [];
    for (const ev of (c.evidence_urls || [])) {
      const entry = {
        id: ev.path,
        file: null,
        previewUrl: ev.signed_url && String(ev.mime_type || '').startsWith('image/') ? ev.signed_url : null,
        signedUrl: ev.signed_url,
        path: ev.path,
        bucket: ev.bucket,
        filename: ev.filename,
        mimeType: ev.mime_type,
      };
      if (['front', 'back', 'bill'].includes(ev.slot)) {
        nextSlots[ev.slot] = entry;
      } else {
        nextExtras.push(entry);
      }
    }
    setSlotFiles(nextSlots);
    setExtraFiles(nextExtras);
    setErrorMsg('');
    setSuccessMsg(`Loaded complaint ${c.complaint_id} for editing.`);
    setCurrentStep(6);
    setViewMode('form');
  };

  const resetForNewComplaint = () => {
    setComplaintId('');
    setComplaintStatus('draft');
    setExternalReference('');
    setDirectActionDone(false);
    setStoreName('');
    setStoreAddress('');
    setStoreContact('');
    setLocationAddress('');
    setLatitude('');
    setLongitude('');
    setMapLink('');
    setConsumerRemarks('');
    setSlotFiles({ front: null, back: null, bill: null });
    setExtraFiles([]);
    setSuccessMsg('');
    setErrorMsg('');
    setWaNotice('');
    setWaPreparedUrl('');
    setCurrentStep(1);
  };

  const statusMeta = STATUS_BADGE[complaintStatus] || STATUS_BADGE.draft;
  const allPreviewItems = [
    ...Object.entries(slotFiles).filter(([, v]) => v).map(([slot, v]) => ({ slot, ...v })),
    ...extraFiles.map((v) => ({ slot: 'extra', ...v })),
  ];

  return (
    <div className="w-full space-y-5">
      {/* Camera capture modal */}
      {cameraActive && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
          <div className="app-card bg-white dark:bg-[#0C2340] max-w-md w-full p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-[#0C2340] dark:text-white uppercase">
                Capture {cameraSlot} photo
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    const next = facingMode === 'environment' ? 'user' : 'environment';
                    setFacingMode(next);
                    startCameraForSlot(cameraSlot, next);
                  }}
                  className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-white/[0.1] cursor-pointer"
                  title="Switch Camera"
                >
                  <SwitchCamera className="w-4 h-4" />
                </button>
                <button type="button" onClick={stopCamera} className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-white/[0.1] cursor-pointer">
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="aspect-[4/3] rounded-xl overflow-hidden bg-black">
              <video ref={videoRef} autoPlay playsInline muted className="w-full h-full object-cover" />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={stopCamera} className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-slate-100 dark:bg-white/[0.1] cursor-pointer">Cancel</button>
              <button type="button" onClick={capturePhoto} className="px-4 py-1.5 text-xs font-bold rounded-lg bg-emerald-600 text-white cursor-pointer">Snap Photo</button>
            </div>
          </div>
        </div>
      )}

      {/* Header + Mode Switcher (File Complaint | Complaint History) */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 dark:border-white/[0.08] pb-3.5">
        <div>
          <h2 className="text-lg sm:text-xl font-extrabold text-[#0C2340] dark:text-white">
            Food Safety Complaint System
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Save structured complaints with photo proof in Supabase and prepare WhatsApp or official portal submissions.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div className="inline-flex p-1 rounded-xl bg-slate-100 dark:bg-white/[0.06] border border-slate-200 dark:border-white/[0.1]">
            <button
              type="button"
              onClick={() => setViewMode('form')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                viewMode === 'form' ? 'bg-[#0C2340] text-white dark:bg-emerald-600 shadow-sm' : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              <FileText className="w-3.5 h-3.5" /> File Complaint
            </button>
            <button
              type="button"
              onClick={() => { setViewMode('history'); setHistoryRefresh((n) => n + 1); }}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                viewMode === 'history' ? 'bg-[#0C2340] text-white dark:bg-emerald-600 shadow-sm' : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              <History className="w-3.5 h-3.5" /> Complaint History
            </button>
          </div>
          {complaintId && viewMode === 'form' && (
            <button
              type="button"
              onClick={resetForNewComplaint}
              className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-white/[0.15] text-[11px] font-bold text-[#0C2340] dark:text-white hover:bg-slate-100 dark:hover:bg-white/[0.08] cursor-pointer"
            >
              + New
            </button>
          )}
        </div>
      </div>

      {viewMode === 'history' ? (
        <ComplaintHistoryPanel onResumeDraft={handleResumeFromHistory} refreshTrigger={historyRefresh} />
      ) : (
        <>
          {/* Step Progress Bar */}
          <div className="app-card p-3 bg-white dark:bg-[#0C2340]">
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
              {STEPS.map((s) => {
                const isCurrent = currentStep === s.id;
                const stepOk = (s.id === 1 && readiness.s1)
                  || (s.id === 2 && readiness.s2)
                  || (s.id === 3 && readiness.s3)
                  || (s.id === 4 && readiness.s4)
                  || (s.id === 5 && readiness.s5)
                  || (s.id === 6 && Boolean(complaintId));
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setCurrentStep(s.id)}
                    className={`flex items-center gap-2 p-2 rounded-xl text-left border transition-all cursor-pointer ${
                      isCurrent
                        ? 'bg-[#0C2340] text-white border-[#0C2340] dark:bg-emerald-600 dark:border-emerald-600 shadow-sm'
                        : stepOk
                        ? 'bg-emerald-50/60 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/30 text-[#0C2340] dark:text-white'
                        : 'bg-slate-50 dark:bg-white/[0.03] border-slate-200 dark:border-white/[0.08] text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    <div className={`w-6 h-6 rounded-lg flex items-center justify-center shrink-0 text-[11px] font-bold ${
                      isCurrent ? 'bg-white/20 text-white' : stepOk ? 'bg-emerald-600 text-white' : 'bg-slate-200 dark:bg-white/[0.1] text-slate-600 dark:text-slate-300'
                    }`}>
                      {stepOk && !isCurrent ? <Check className="w-3.5 h-3.5 stroke-[3]" /> : s.id}
                    </div>
                    <div className="min-w-0">
                      <span className="block text-[9px] uppercase font-semibold opacity-75">Step {s.id}</span>
                      <span className="block text-[11px] font-bold truncate">{s.title}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Feedback Banners */}
          {successMsg && (
            <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-500/30 text-xs font-medium text-emerald-800 dark:text-emerald-200 flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              <span>{successMsg}</span>
            </div>
          )}
          {waNotice && (
            <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-500/30 text-xs text-amber-900 dark:text-amber-200 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <span>{waNotice}</span>
              </div>
              {waPreparedUrl && (
                <a href={waPreparedUrl} target="_blank" rel="noopener noreferrer" className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-bold text-[11px] inline-flex items-center gap-1">
                  Open WhatsApp Again <ExternalLink className="w-3 h-3" />
                </a>
              )}
            </div>
          )}
          {errorMsg && (
            <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-500/30 text-xs text-rose-800 dark:text-rose-200 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* 2-Column Layout: Form Steps | Sticky Live Dossier Preview */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-start">
            <div className="lg:col-span-2">
              <div className="app-card p-5 sm:p-6 bg-white dark:bg-[#0C2340] space-y-5">
                {/* STEP 1: RETAIL STORE */}
                {currentStep === 1 && (
                  <div className="space-y-4 text-xs">
                    <div className="border-b border-slate-100 dark:border-white/[0.08] pb-2.5">
                      <h3 className="text-base font-extrabold text-[#0C2340] dark:text-white flex items-center gap-2">
                        <Store className="w-4 h-4 text-emerald-600" /> Step 1 – Retail Store
                      </h3>
                      <p className="text-slate-500 dark:text-slate-400">Where was the product purchased or inspected?</p>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                      <div className="sm:col-span-2">
                        <label className="block font-semibold text-[#0C2340] dark:text-slate-200 mb-1">Store Name *</label>
                        <input type="text" value={storeName} onChange={(e) => setStoreName(e.target.value)} placeholder="e.g. More Supermarket / Local Store" className="w-full rounded-xl px-3.5 py-2.5 bg-slate-50 dark:bg-white/[0.05] border border-slate-200 dark:border-white/[0.1] text-[#0C2340] dark:text-white focus:outline-none focus:ring-1 focus:ring-emerald-500" />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="block font-semibold text-[#0C2340] dark:text-slate-200 mb-1">Shop Address</label>
                        <input type="text" value={storeAddress} onChange={(e) => setStoreAddress(e.target.value)} placeholder="Street, area, city, PIN code" className="w-full rounded-xl px-3.5 py-2.5 bg-slate-50 dark:bg-white/[0.05] border border-slate-200 dark:border-white/[0.1] text-[#0C2340] dark:text-white focus:outline-none focus:ring-1 focus:ring-emerald-500" />
                      </div>
                      <div>
                        <label className="block font-semibold text-[#0C2340] dark:text-slate-200 mb-1">Store Contact Details</label>
                        <input type="text" value={storeContact} onChange={(e) => setStoreContact(e.target.value)} placeholder="Phone or email (if printed on bill)" className="w-full rounded-xl px-3.5 py-2.5 bg-slate-50 dark:bg-white/[0.05] border border-slate-200 dark:border-white/[0.1] text-[#0C2340] dark:text-white focus:outline-none focus:ring-1 focus:ring-emerald-500" />
                      </div>
                      <div>
                        <label className="block font-semibold text-[#0C2340] dark:text-slate-200 mb-1">Purchase Date *</label>
                        <input type="date" value={purchaseDate} onChange={(e) => setPurchaseDate(e.target.value)} className="w-full rounded-xl px-3.5 py-2.5 bg-slate-50 dark:bg-white/[0.05] border border-slate-200 dark:border-white/[0.1] text-[#0C2340] dark:text-white focus:outline-none focus:ring-1 focus:ring-emerald-500" />
                      </div>
                    </div>
                  </div>
                )}

                {/* STEP 2: PRODUCT INFORMATION */}
                {currentStep === 2 && (
                  <div className="space-y-4 text-xs">
                    <div className="border-b border-slate-100 dark:border-white/[0.08] pb-2.5">
                      <h3 className="text-base font-extrabold text-[#0C2340] dark:text-white flex items-center gap-2">
                        <Building className="w-4 h-4 text-emerald-600" /> Step 2 – Product Information
                      </h3>
                      <p className="text-slate-500 dark:text-slate-400">
                        {auditData ? 'Auto-filled from your inspected product. Verify against the pack.' : 'Enter product details printed on the packaging.'}
                      </p>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                      <div className="sm:col-span-2">
                        <label className="block font-semibold text-[#0C2340] dark:text-slate-200 mb-1">Product Name *</label>
                        <input type="text" value={productName} onChange={(e) => setProductName(e.target.value)} placeholder="e.g. Packaged Snack / Biscuit" className="w-full rounded-xl px-3.5 py-2.5 bg-slate-50 dark:bg-white/[0.05] border border-slate-200 dark:border-white/[0.1] text-[#0C2340] dark:text-white focus:outline-none focus:ring-1 focus:ring-emerald-500" />
                      </div>
                      <div>
                        <label className="block font-semibold text-[#0C2340] dark:text-slate-200 mb-1">Brand *</label>
                        <input type="text" value={brand} onChange={(e) => setBrand(e.target.value)} placeholder="Brand / Manufacturer" className="w-full rounded-xl px-3.5 py-2.5 bg-slate-50 dark:bg-white/[0.05] border border-slate-200 dark:border-white/[0.1] text-[#0C2340] dark:text-white focus:outline-none focus:ring-1 focus:ring-emerald-500" />
                      </div>
                      <div>
                        <label className="block font-semibold text-[#0C2340] dark:text-slate-200 mb-1">Product Category</label>
                        <input type="text" value={productCategory} onChange={(e) => setProductCategory(e.target.value)} placeholder="e.g. Snacks, Beverages, Dairy" className="w-full rounded-xl px-3.5 py-2.5 bg-slate-50 dark:bg-white/[0.05] border border-slate-200 dark:border-white/[0.1] text-[#0C2340] dark:text-white focus:outline-none focus:ring-1 focus:ring-emerald-500" />
                      </div>
                      <div>
                        <label className="block font-semibold text-[#0C2340] dark:text-slate-200 mb-1">FSSAI Licence Number</label>
                        <input type="text" value={fssaiLicense} onChange={(e) => setFssaiLicense(e.target.value)} placeholder="14-digit licence number" className="w-full rounded-xl px-3.5 py-2.5 font-mono bg-slate-50 dark:bg-white/[0.05] border border-slate-200 dark:border-white/[0.1] text-[#0C2340] dark:text-white focus:outline-none focus:ring-1 focus:ring-emerald-500" />
                      </div>
                      <div>
                        <label className="block font-semibold text-[#0C2340] dark:text-slate-200 mb-1">Batch Number</label>
                        <input type="text" value={batchNumber} onChange={(e) => setBatchNumber(e.target.value)} placeholder="Printed batch / lot code" className="w-full rounded-xl px-3.5 py-2.5 font-mono bg-slate-50 dark:bg-white/[0.05] border border-slate-200 dark:border-white/[0.1] text-[#0C2340] dark:text-white focus:outline-none focus:ring-1 focus:ring-emerald-500" />
                      </div>
                      <div>
                        <label className="block font-semibold text-[#0C2340] dark:text-slate-200 mb-1">Manufacturing Date</label>
                        <input type="text" value={manufacturingDate} onChange={(e) => setManufacturingDate(e.target.value)} placeholder="e.g. 12/2026 or 15 Dec 2026" className="w-full rounded-xl px-3.5 py-2.5 bg-slate-50 dark:bg-white/[0.05] border border-slate-200 dark:border-white/[0.1] text-[#0C2340] dark:text-white focus:outline-none focus:ring-1 focus:ring-emerald-500" />
                      </div>
                      <div>
                        <label className="block font-semibold text-[#0C2340] dark:text-slate-200 mb-1">Expiry / Best-Before Date</label>
                        <input type="text" value={expiryDate} onChange={(e) => setExpiryDate(e.target.value)} placeholder="e.g. 06/2027 or Best before 6 months" className="w-full rounded-xl px-3.5 py-2.5 bg-slate-50 dark:bg-white/[0.05] border border-slate-200 dark:border-white/[0.1] text-[#0C2340] dark:text-white focus:outline-none focus:ring-1 focus:ring-emerald-500" />
                      </div>
                    </div>
                  </div>
                )}

                {/* STEP 3: LOCATION & MAP */}
                {currentStep === 3 && (
                  <div className="space-y-4 text-xs">
                    <div className="border-b border-slate-100 dark:border-white/[0.08] pb-2.5 flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="text-base font-extrabold text-[#0C2340] dark:text-white flex items-center gap-2">
                          <MapPin className="w-4 h-4 text-emerald-600" /> Step 3 – Location & Map
                        </h3>
                        <p className="text-slate-500 dark:text-slate-400">Capture store GPS coordinates or enter the address manually.</p>
                      </div>
                      <button
                        type="button"
                        onClick={handleDetectGps}
                        disabled={locatingGps}
                        className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                      >
                        <Navigation className="w-3.5 h-3.5" />
                        <span>{locatingGps ? 'Detecting…' : 'Capture GPS Location'}</span>
                      </button>
                    </div>

                    {gpsError && (
                      <div className="p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 text-amber-800 dark:text-amber-300 text-[11px]">
                        {gpsError}
                      </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                      <div className="sm:col-span-2">
                        <label className="block font-semibold text-[#0C2340] dark:text-slate-200 mb-1">Store Location / Full Address *</label>
                        <input type="text" value={locationAddress} onChange={(e) => setLocationAddress(e.target.value)} placeholder="e.g. 14 Main Road, Anna Nagar, Chennai" className="w-full rounded-xl px-3.5 py-2.5 bg-slate-50 dark:bg-white/[0.05] border border-slate-200 dark:border-white/[0.1] text-[#0C2340] dark:text-white focus:outline-none focus:ring-1 focus:ring-emerald-500" />
                      </div>
                      <div>
                        <label className="block font-semibold text-[#0C2340] dark:text-slate-200 mb-1">Latitude</label>
                        <input type="number" step="any" value={latitude} onChange={(e) => setLatitude(e.target.value)} placeholder="e.g. 13.082680" className="w-full rounded-xl px-3.5 py-2.5 font-mono bg-slate-50 dark:bg-white/[0.05] border border-slate-200 dark:border-white/[0.1] text-[#0C2340] dark:text-white focus:outline-none focus:ring-1 focus:ring-emerald-500" />
                      </div>
                      <div>
                        <label className="block font-semibold text-[#0C2340] dark:text-slate-200 mb-1">Longitude</label>
                        <input type="number" step="any" value={longitude} onChange={(e) => setLongitude(e.target.value)} placeholder="e.g. 80.270718" className="w-full rounded-xl px-3.5 py-2.5 font-mono bg-slate-50 dark:bg-white/[0.05] border border-slate-200 dark:border-white/[0.1] text-[#0C2340] dark:text-white focus:outline-none focus:ring-1 focus:ring-emerald-500" />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="block font-semibold text-[#0C2340] dark:text-slate-200 mb-1">Google Maps Link</label>
                        <input type="url" value={mapLink} onChange={(e) => setMapLink(e.target.value)} placeholder="https://www.google.com/maps?q=..." className="w-full rounded-xl px-3.5 py-2.5 font-mono text-[11px] bg-slate-50 dark:bg-white/[0.05] border border-slate-200 dark:border-white/[0.1] text-[#0C2340] dark:text-white focus:outline-none focus:ring-1 focus:ring-emerald-500" />
                      </div>
                    </div>
                  </div>
                )}

                {/* STEP 4: PHOTOS & PROOF (3 Dedicated Slots + Extra) */}
                {currentStep === 4 && (
                  <div className="space-y-4 text-xs">
                    <div className="border-b border-slate-100 dark:border-white/[0.08] pb-2.5">
                      <h3 className="text-base font-extrabold text-[#0C2340] dark:text-white flex items-center gap-2">
                        <Camera className="w-4 h-4 text-emerald-600" /> Step 4 – Photos & Proof
                      </h3>
                      <p className="text-slate-500 dark:text-slate-400">
                        Files are uploaded securely to private Supabase Storage when you save the complaint. Max 10 MB per file.
                      </p>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      {EVIDENCE_SLOTS.map(({ slot, label, hint, accept }) => {
                        const item = slotFiles[slot];
                        return (
                          <div key={slot} className="p-3 rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50/70 dark:bg-white/[0.03] flex flex-col justify-between gap-2.5">
                            <div>
                              <span className="font-bold text-[#0C2340] dark:text-white block">{label}</span>
                              <span className="text-[11px] text-slate-500 dark:text-slate-400">{hint}</span>
                            </div>

                            <input
                              ref={(el) => { slotInputRefs.current[slot] = el; }}
                              type="file"
                              accept={accept}
                              className="hidden"
                              onChange={(e) => {
                                if (e.target.files?.[0]) handleSelectSlotFile(slot, e.target.files[0]);
                                e.target.value = '';
                              }}
                            />

                            {item ? (
                              <div className="relative rounded-lg overflow-hidden border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#0C2340]">
                                {item.previewUrl ? (
                                  <img src={item.previewUrl} alt={label} className="w-full h-28 object-cover" />
                                ) : (
                                  <div className="h-28 flex items-center justify-center text-[11px] text-slate-500 gap-1">
                                    <FileText className="w-5 h-5" /> PDF attached
                                  </div>
                                )}
                                <div className="p-1.5 flex items-center justify-between gap-1 text-[10px]">
                                  <span className="truncate font-medium text-slate-600 dark:text-slate-300">{item.filename}</span>
                                  {item.uploading ? (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-600 shrink-0" />
                                  ) : item.path ? (
                                    <span className="text-emerald-600 font-bold shrink-0">Saved</span>
                                  ) : (
                                    <span className="text-amber-600 font-bold shrink-0">Pending</span>
                                  )}
                                </div>
                                <button
                                  type="button"
                                  onClick={() => removeSlotFile(slot)}
                                  className="absolute top-1.5 right-1.5 p-1 rounded-full bg-black/65 text-white hover:bg-rose-600 cursor-pointer"
                                  title="Remove"
                                >
                                  <X className="w-3 h-3" />
                                </button>
                              </div>
                            ) : (
                              <div className="flex flex-col gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => slotInputRefs.current[slot]?.click()}
                                  className="w-full py-2 rounded-lg border border-dashed border-emerald-400 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-500/10 font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                                >
                                  <Upload className="w-3.5 h-3.5" /> Upload
                                </button>
                                {slot !== 'bill' && (
                                  <button
                                    type="button"
                                    onClick={() => startCameraForSlot(slot)}
                                    className="w-full py-1.5 rounded-lg bg-white dark:bg-white/[0.06] border border-slate-200 dark:border-white/[0.1] text-slate-700 dark:text-slate-200 font-semibold inline-flex items-center justify-center gap-1 cursor-pointer"
                                  >
                                    <Camera className="w-3 h-3" /> Camera
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    {/* Optional Extra Photos */}
                    <div className="pt-2 border-t border-slate-100 dark:border-white/[0.08] space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-[#0C2340] dark:text-slate-200">Additional Photos (optional)</span>
                        <input
                          ref={extraInputRef}
                          type="file"
                          accept="image/*"
                          multiple
                          className="hidden"
                          onChange={(e) => {
                            handleAddExtraFiles(e.target.files);
                            e.target.value = '';
                          }}
                        />
                        <button
                          type="button"
                          onClick={() => extraInputRef.current?.click()}
                          className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-white/[0.08] text-[#0C2340] dark:text-white font-semibold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Plus className="w-3 h-3" /> Add More
                        </button>
                      </div>
                      {extraFiles.length > 0 && (
                        <div className="flex flex-wrap gap-2">
                          {extraFiles.map((it) => (
                            <div key={it.id} className="flex items-center gap-1.5 p-1 pr-2 rounded-lg bg-slate-50 dark:bg-white/[0.04] border border-slate-200 dark:border-white/[0.1]">
                              {it.previewUrl && <img src={it.previewUrl} alt={it.filename} className="w-8 h-8 rounded object-cover" />}
                              <span className="text-[11px] max-w-[110px] truncate">{it.filename}</span>
                              <button type="button" onClick={() => setExtraFiles((p) => p.filter((x) => x.id !== it.id))} className="text-slate-400 hover:text-rose-600 cursor-pointer">
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* STEP 5: GRIEVANCE & REMARKS */}
                {currentStep === 5 && (
                  <div className="space-y-4 text-xs">
                    <div className="border-b border-slate-100 dark:border-white/[0.08] pb-2.5">
                      <h3 className="text-base font-extrabold text-[#0C2340] dark:text-white flex items-center gap-2">
                        <ShieldAlert className="w-4 h-4 text-emerald-600" /> Step 5 – Grievance & Remarks
                      </h3>
                      <p className="text-slate-500 dark:text-slate-400">Select the complaint category and describe what you observed.</p>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                      <div>
                        <label className="block font-semibold text-[#0C2340] dark:text-slate-200 mb-1">Complaint Category *</label>
                        <select value={complaintCategory} onChange={(e) => setComplaintCategory(e.target.value)} className="w-full rounded-xl px-3.5 py-2.5 bg-slate-50 dark:bg-white/[0.05] border border-slate-200 dark:border-white/[0.1] text-[#0C2340] dark:text-white focus:outline-none focus:ring-1 focus:ring-emerald-500">
                          {COMPLAINT_CATEGORIES.map((cat) => <option key={cat} value={cat}>{cat}</option>)}
                        </select>
                      </div>
                      <div>
                        <label className="block font-semibold text-[#0C2340] dark:text-slate-200 mb-1">Target Authority</label>
                        <select value={targetAuthority} onChange={(e) => setTargetAuthority(e.target.value)} className="w-full rounded-xl px-3.5 py-2.5 bg-slate-50 dark:bg-white/[0.05] border border-slate-200 dark:border-white/[0.1] text-[#0C2340] dark:text-white focus:outline-none focus:ring-1 focus:ring-emerald-500">
                          <option value="FSSAI National Consumer Helpline (NCH)">FSSAI / National Consumer Helpline (1915)</option>
                          <option value="State Commissioner of Food Safety">State Commissioner of Food Safety</option>
                          <option value="District Designated Food Safety Officer">District Designated Food Safety Officer</option>
                        </select>
                      </div>
                      <div className="sm:col-span-2">
                        <label className="block font-semibold text-[#0C2340] dark:text-slate-200 mb-1">Action Requested</label>
                        <input type="text" value={actionRequested} onChange={(e) => setActionRequested(e.target.value)} className="w-full rounded-xl px-3.5 py-2.5 bg-slate-50 dark:bg-white/[0.05] border border-slate-200 dark:border-white/[0.1] text-[#0C2340] dark:text-white focus:outline-none focus:ring-1 focus:ring-emerald-500" />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="block font-semibold text-[#0C2340] dark:text-slate-200 mb-1">Consumer Remarks *</label>
                        <textarea rows={4} value={consumerRemarks} onChange={(e) => setConsumerRemarks(e.target.value)} placeholder="Describe the issue clearly: misleading claim, missing expiry, defective seal, unpermitted additive, etc." className="w-full rounded-xl p-3 bg-slate-50 dark:bg-white/[0.05] border border-slate-200 dark:border-white/[0.1] text-[#0C2340] dark:text-white focus:outline-none focus:ring-1 focus:ring-emerald-500" />
                      </div>
                    </div>
                  </div>
                )}

                {/* STEP 6: REVIEW & SEND */}
                {currentStep === 6 && (
                  <div className="space-y-4 text-xs">
                    <div className="border-b border-slate-100 dark:border-white/[0.08] pb-2.5 flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="text-base font-extrabold text-[#0C2340] dark:text-white flex items-center gap-2">
                          <Send className="w-4 h-4 text-emerald-600" /> Step 6 – Review & Send
                        </h3>
                        <p className="text-slate-500 dark:text-slate-400">Verify all details before saving or opening a dispatch channel.</p>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-[11px] font-bold text-[#0C2340] dark:text-white bg-slate-100 dark:bg-white/[0.08] px-2.5 py-1 rounded-lg">
                          ID: {complaintId || 'Assigned on Save'}
                        </span>
                        <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold border ${statusMeta.cls}`}>
                          {statusMeta.label}
                        </span>
                      </div>
                    </div>

                    {/* Missing Fields Alert */}
                    {readiness.missing.length > 0 && (
                      <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-500/30 space-y-1">
                        <span className="font-bold text-amber-900 dark:text-amber-200 flex items-center gap-1.5">
                          <AlertTriangle className="w-4 h-4 text-amber-600" /> Missing required fields before submission:
                        </span>
                        <ul className="list-disc list-inside text-[11px] text-amber-800 dark:text-amber-300">
                          {readiness.missing.map((m) => <li key={m}>{m}</li>)}
                        </ul>
                      </div>
                    )}

                    {/* Review Summary */}
                    <div className="p-4 rounded-xl bg-slate-50 dark:bg-white/[0.03] border border-slate-200 dark:border-white/[0.08] grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div><span className="text-[10px] font-bold uppercase text-slate-400 block">Store</span><strong>{storeName || '—'}</strong><span className="block text-[11px] text-slate-500">{storeAddress} {storeContact && `• ${storeContact}`}</span></div>
                      <div><span className="text-[10px] font-bold uppercase text-slate-400 block">Purchase Date</span><strong className="font-mono">{purchaseDate || '—'}</strong></div>
                      <div><span className="text-[10px] font-bold uppercase text-slate-400 block">Product</span><strong>{productName || '—'}</strong><span className="block text-[11px] text-slate-500">{brand} {productCategory && `• ${productCategory}`}</span></div>
                      <div><span className="text-[10px] font-bold uppercase text-slate-400 block">FSSAI / Batch / Dates</span><span className="font-mono text-[11px]">{[fssaiLicense, batchNumber, manufacturingDate && `MFG ${manufacturingDate}`, expiryDate && `EXP ${expiryDate}`].filter(Boolean).join(' • ') || '—'}</span></div>
                      <div className="sm:col-span-2"><span className="text-[10px] font-bold uppercase text-slate-400 block">Location</span><span>{locationAddress || '—'} {latitude && longitude ? `(${latitude}, ${longitude})` : ''}</span></div>
                      <div className="sm:col-span-2"><span className="text-[10px] font-bold uppercase text-slate-400 block">Complaint Category</span><strong className="text-rose-700 dark:text-rose-300">{complaintCategory}</strong></div>
                      <div className="sm:col-span-2"><span className="text-[10px] font-bold uppercase text-slate-400 block">Consumer Remarks</span><p className="mt-0.5 text-slate-700 dark:text-slate-200">{consumerRemarks || '—'}</p></div>
                    </div>

                    {/* Uploaded Evidence Thumbnails */}
                    {allPreviewItems.length > 0 && (
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                        {allPreviewItems.map((it, i) => (
                          <div key={`${it.slot}-${i}`} className="rounded-lg border border-slate-200 dark:border-white/[0.1] overflow-hidden bg-slate-50 dark:bg-white/[0.03]">
                            {it.previewUrl ? (
                              <img src={it.previewUrl} alt={it.slot} className="w-full h-20 object-cover" />
                            ) : (
                              <div className="h-20 flex items-center justify-center text-[10px] text-slate-500"><FileText className="w-4 h-4 mr-1" /> PDF</div>
                            )}
                            <span className="block px-1.5 py-1 text-[10px] font-bold uppercase truncate">{it.slot} • {it.path ? 'Stored' : 'Local'}</span>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Optional WhatsApp Recipient */}
                    <div>
                      <label className="block font-semibold text-[#0C2340] dark:text-slate-200 mb-1">Optional WhatsApp Recipient Phone (leave blank to pick contact manually)</label>
                      <input type="tel" value={whatsappPhone} onChange={(e) => setWhatsappPhone(e.target.value)} placeholder="e.g. 91XXXXXXXXXX" className="w-full sm:max-w-xs rounded-xl px-3.5 py-2 font-mono bg-slate-50 dark:bg-white/[0.05] border border-slate-200 dark:border-white/[0.1] text-[#0C2340] dark:text-white focus:outline-none focus:ring-1 focus:ring-emerald-500" />
                    </div>

                    {/* Actions */}
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
                      <button
                        type="button"
                        disabled={busy || !productName.trim()}
                        onClick={handleSaveComplaint}
                        className="py-2.5 px-3 rounded-xl bg-blue-700 hover:bg-blue-800 disabled:opacity-50 text-white font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                        <span>{busy && busyLabel ? busyLabel : 'Save to Supabase'}</span>
                      </button>
                      <button
                        type="button"
                        disabled={busy || !readiness.isReadyToSubmit}
                        onClick={handleWhatsAppDispatch}
                        className="py-2.5 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <MessageSquare className="w-4 h-4" />
                        <span>Send via WhatsApp</span>
                      </button>
                      <button
                        type="button"
                        disabled={busy || !readiness.isReadyToSubmit}
                        onClick={handleDirectSend}
                        className="py-2.5 px-3 rounded-xl bg-[#0C2340] hover:bg-[#15325B] disabled:opacity-50 text-white font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <Send className="w-4 h-4" />
                        <span>Direct Send</span>
                      </button>
                    </div>

                    {/* Official Portal Links + PDF Download (Honest External Submission Info) */}
                    {(directActionDone || complaintId) && (
                      <div className="p-4 rounded-xl bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-500/30 space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <span className="font-bold text-[#0C2340] dark:text-white block">
                              {externalReference
                                ? `External API Submission Confirmed (${externalReference})`
                                : officialApiConfigured
                                ? 'Official Complaint Submission'
                                : 'Official Government Submission Portals'}
                            </span>
                            {!externalReference && (
                              <span className="text-[11px] text-slate-600 dark:text-slate-300">
                                Your complaint is saved in LabelLens{storageTable ? ` (${storageTable})` : ''}. Download your PDF dossier and submit it on an official portal below.
                              </span>
                            )}
                          </div>
                          {complaintId && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={handleDownloadCurrentPdf}
                              className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[11px] inline-flex items-center gap-1.5 cursor-pointer"
                            >
                              <Download className="w-3.5 h-3.5" /> Download PDF
                            </button>
                          )}
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {officialPortals.map((p) => (
                            <a
                              key={p.id}
                              href={p.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="px-3 py-1.5 rounded-lg bg-white dark:bg-[#0C2340] border border-blue-300 dark:border-blue-500/40 text-[11px] font-bold text-[#0C2340] dark:text-white inline-flex items-center gap-1.5 hover:bg-blue-100"
                            >
                              <span>{p.name}</span>
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Navigation Controls */}
                <div className="flex items-center justify-between pt-3 border-t border-slate-100 dark:border-white/[0.08]">
                  {currentStep > 1 ? (
                    <button type="button" onClick={() => setCurrentStep((p) => Math.max(1, p - 1))} className="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-white/[0.08] text-xs font-semibold text-[#0C2340] dark:text-white inline-flex items-center gap-1 cursor-pointer">
                      <ChevronLeft className="w-4 h-4" /> Previous
                    </button>
                  ) : (
                    <span className="text-[11px] text-slate-400">Draft auto-cached{lastDraftAt ? ` ${lastDraftAt}` : ''}</span>
                  )}

                  {currentStep < 6 && (
                    <button type="button" onClick={() => setCurrentStep((p) => Math.min(6, p + 1))} className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer">
                      Continue <ChevronRight className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* Right Column: Live Dossier Preview */}
            <aside className="lg:col-span-1">
              <div className="app-card bg-white dark:bg-[#0C2340] p-4 sm:p-5 space-y-3.5 sticky top-20 text-xs">
                <div className="flex items-center justify-between border-b border-slate-100 dark:border-white/[0.08] pb-2.5">
                  <span className="font-extrabold uppercase tracking-wider text-[11px] text-[#0C2340] dark:text-white">
                    Live Dossier Preview
                  </span>
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${statusMeta.cls}`}>
                    {statusMeta.label}
                  </span>
                </div>

                {complaintId && (
                  <div className="font-mono text-[11px] font-bold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-500/10 px-2.5 py-1 rounded-lg">
                    {complaintId}
                  </div>
                )}

                <div className="space-y-2.5">
                  <div>
                    <span className="text-[10px] uppercase font-bold text-slate-400 block">Target Product & Brand</span>
                    <strong className="text-[#0C2340] dark:text-white block break-words">{productName || 'Not entered'}</strong>
                    <span className="text-[11px] text-slate-500 block">{brand || 'Brand missing'}</span>
                  </div>

                  <div>
                    <span className="text-[10px] uppercase font-bold text-slate-400 block">Retail Store</span>
                    <strong className="text-[#0C2340] dark:text-white block break-words">{storeName || 'Not entered'}</strong>
                    {storeContact && <span className="text-[11px] text-slate-500 block">{storeContact}</span>}
                  </div>

                  <div>
                    <span className="text-[10px] uppercase font-bold text-slate-400 block">Location</span>
                    <span className="text-[#0C2340] dark:text-slate-200 block break-words">{locationAddress || 'Not entered'}</span>
                    {(latitude && longitude) && <span className="text-[10px] font-mono text-slate-500 block">{latitude}, {longitude}</span>}
                  </div>

                  <div>
                    <span className="text-[10px] uppercase font-bold text-slate-400 block">Complaint Category</span>
                    <span className="font-semibold text-rose-700 dark:text-rose-300 block">{complaintCategory}</span>
                  </div>

                  <div>
                    <span className="text-[10px] uppercase font-bold text-slate-400 block mb-1">Evidence ({allPreviewItems.length})</span>
                    {allPreviewItems.length > 0 ? (
                      <div className="flex flex-wrap gap-1.5">
                        {allPreviewItems.slice(0, 4).map((it, idx) => (
                          <div key={`${it.slot}-${idx}`} className="w-11 h-11 rounded-lg overflow-hidden border border-slate-200 dark:border-white/[0.1] bg-slate-100 dark:bg-white/[0.06] flex items-center justify-center">
                            {it.previewUrl ? (
                              <img src={it.previewUrl} alt={it.slot} className="w-full h-full object-cover" />
                            ) : (
                              <FileText className="w-4 h-4 text-slate-400" />
                            )}
                          </div>
                        ))}
                      </div>
                    ) : (
                      <span className="text-[11px] text-slate-400">No photos attached yet</span>
                    )}
                  </div>
                </div>

                {/* Submission Readiness Checklist */}
                <div className="border-t border-slate-100 dark:border-white/[0.08] pt-3 space-y-1.5 text-[11px]">
                  <span className="font-bold text-[#0C2340] dark:text-white block">Submission Readiness</span>
                  {[
                    { ok: readiness.s1, label: 'Retail Store & Date' },
                    { ok: readiness.s2, label: 'Product & Brand' },
                    { ok: readiness.s3, label: 'Location / GPS' },
                    { ok: readiness.s4, label: 'Photos / Proof (recommended)', optional: true },
                    { ok: readiness.s5, label: 'Category & Remarks' },
                  ].map((item) => (
                    <div key={item.label} className="flex items-center gap-2">
                      {item.ok ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                      ) : (
                        <AlertTriangle className={`w-3.5 h-3.5 shrink-0 ${item.optional ? 'text-slate-400' : 'text-amber-500'}`} />
                      )}
                      <span className={item.ok ? 'text-[#0C2340] dark:text-white font-medium' : 'text-slate-500 dark:text-slate-400'}>
                        {item.label}
                      </span>
                    </div>
                  ))}
                </div>

                {currentStep < 6 && (
                  <button
                    type="button"
                    onClick={() => setCurrentStep(6)}
                    className="w-full py-2 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-white/[0.08] text-[#0C2340] dark:text-white font-bold cursor-pointer"
                  >
                    Go to Review & Send →
                  </button>
                )}
              </div>
            </aside>
          </div>
        </>
      )}
    </div>
  );
}
