import React, { useState } from 'react';
import Sidebar from './components/Sidebar';
import Navbar from './components/Navbar';
import AuthModal from './components/AuthModal';
import LoginGate from './components/LoginGate';
import DashboardView from './components/DashboardView';
import ScannerStation from './components/ScannerStation';
import ComplianceView from './components/ComplianceView';
import ComplaintView from './components/ComplaintView';
import HistoryView from './components/HistoryView';
import AboutView from './components/AboutView';
import { useAuth } from './context/AuthContext';
import { useLanguage } from './context/LanguageContext';
import { fetchScanDetail } from './lib/api';
import { cleanProductName } from './lib/formatters';
import { ArrowRight } from 'lucide-react';

export default function App() {
  const [activeTab, setActiveTab] = useState('dashboard');
  const [inspectionSection, setInspectionSection] = useState('overview');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [currentAudit, setCurrentAudit] = useState(null);
  const { user, isOfficer, loading, passwordRecovery } = useAuth();
  const { t } = useLanguage();

  // If officer is logged in, ensure they stay on complaints queue or about dossier
  React.useEffect(() => {
    if (isOfficer && activeTab !== 'about') {
      setActiveTab('history');
    }
  }, [isOfficer]);

  // Mandatory Authentication Gate: if not logged in, require sign in / register first
  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-[#0C2340] flex items-center justify-center">
        <div className="w-8 h-8 border-3 border-emerald-500 border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  if (!user || passwordRecovery) {
    return <LoginGate />;
  }

  const handleAuditComplete = async (auditPayload) => {
    setCurrentAudit(auditPayload);

    // Note: When authenticated, backend POST /api/audit/scan already uploads images & PDF
    // to private Supabase Storage and persists all 8 tables automatically.
    // We also keep the latest summary synced locally for immediate offline fallback.
    try {
      const rawStored = localStorage.getItem('labellens_user_scans');
      const existingScans = rawStored ? JSON.parse(rawStored) : [];

      const pInfo = auditPayload.parsed_label?.product_information || auditPayload.structured_inspection?.product_information || {};
      const prodName = cleanProductName(pInfo.product_name, pInfo.brand_name) || 'Packaged Product';
      const brand = pInfo.brand_name || pInfo.manufacturer_name || 'Food Manufacturer';
      const score = auditPayload.compliance_result?.score ?? 0;
      const status = auditPayload.compliance_result?.status || 'Needs Review';
      const violations = auditPayload.compliance_result?.violations?.length || 0;

      const scanEntry = {
        id: auditPayload.scan_id || auditPayload.audit_id || `scan_${Date.now()}`,
        scan_id: auditPayload.scan_id || null,
        user_id: user?.id || null,
        product_name: prodName,
        brand: brand,
        compliance_score: score,
        compliance_status: status,
        health_score: auditPayload.health_report?.health_score ?? null,
        violations_count: violations,
        timestamp: auditPayload.audit_timestamp || new Date().toISOString(),
        image_signed_url: auditPayload.image_signed_url || null,
        report_signed_url: auditPayload.report_signed_url || null,
        auditData: auditPayload
      };

      const updated = [scanEntry, ...existingScans.filter(s => s.id !== scanEntry.id)];
      localStorage.setItem('labellens_user_scans', JSON.stringify(updated.slice(0, 50)));
    } catch (e) {
      console.warn('Failed to cache scan history:', e);
    }

    setInspectionSection('overview');
    setActiveTab('compliance');
  };

  const handleOpenReportsGroup = (target) => {
    if (target === 'pdf-reports') {
      if (currentAudit) {
        setInspectionSection('audit-summary');
        setActiveTab('compliance');
      } else {
        setActiveTab('history');
      }
      return;
    }
    setActiveTab('history');
  };

  const handleSelectAudit = async (auditOrTab) => {
    if (typeof auditOrTab === 'object' && auditOrTab !== null) {
      if (auditOrTab.parsed_label || auditOrTab.compliance_result) {
        setCurrentAudit(auditOrTab);
        setActiveTab('compliance');
        return;
      }
      if (auditOrTab.analysis_json) {
        setCurrentAudit({
          ...auditOrTab.analysis_json,
          scan_id: auditOrTab.id || auditOrTab.scan_id,
          image_signed_url: auditOrTab.image_signed_url || null,
          report_signed_url: auditOrTab.report_signed_url || null
        });
        setActiveTab('compliance');
        return;
      }
      const targetId = auditOrTab.scan_id || auditOrTab.id;
      if (targetId && typeof targetId === 'string' && !targetId.startsWith('scan_')) {
        try {
          const detail = await fetchScanDetail(targetId);
          if (detail?.scan?.analysis_json) {
            setCurrentAudit({
              ...detail.scan.analysis_json,
              scan_id: detail.scan.id,
              image_signed_url: detail.scan.image_signed_url || null,
              report_signed_url: detail.reports?.[0]?.signed_url || null
            });
            setActiveTab('compliance');
            return;
          }
        } catch (err) {
          console.warn('Could not load scan detail from Supabase:', err);
        }
      }
      setCurrentAudit(auditOrTab.auditData || auditOrTab);
      setActiveTab('compliance');
    } else if (typeof auditOrTab === 'string') {
      setActiveTab(auditOrTab);
    }
  };

  const pName = currentAudit?.parsed_label?.product_information?.product_name;
  const brand = currentAudit?.parsed_label?.product_information?.brand_name;
  const cleanTitle = cleanProductName(pName, brand);
  const score = currentAudit?.compliance_result?.score;

  return (
    <div className="min-h-screen w-full max-w-full overflow-x-hidden bg-[#F8FAFC] dark:bg-[#08172B] text-[#0C2340] dark:text-gray-100 flex font-sans antialiased transition-colors">
      {/* 1. Left Sidebar (Slide-over drawer on mobile/tablet, fixed on lg+) */}
      <Sidebar
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        inspectionSection={inspectionSection}
        onSelectInspectionSection={setInspectionSection}
        onOpenReportsGroup={handleOpenReportsGroup}
        collapsed={sidebarCollapsed}
        setCollapsed={setSidebarCollapsed}
        mobileOpen={mobileSidebarOpen}
        setMobileOpen={setMobileSidebarOpen}
        currentAudit={currentAudit}
      />

      {/* 2. Main Content Wrapper */}
      <div
        className={`print-main-wrapper flex-1 min-w-0 flex flex-col transition-all duration-300 min-h-screen ${
          sidebarCollapsed ? 'lg:ml-16' : 'lg:ml-64'
        }`}
      >
        {/* Top Navbar */}
        <Navbar
          activeTab={activeTab}
          setActiveTab={setActiveTab}
          collapsed={sidebarCollapsed}
          onToggleMobileMenu={() => setMobileSidebarOpen((v) => !v)}
        />

        {/* Authentication Modal */}
        <AuthModal />

        {/* Active Audit Context Ribbon (Visible only for consumers when an audit is active) */}
        {!isOfficer && currentAudit && (
          <div className="no-print bg-white dark:bg-[#0C2340] border-b border-slate-200 dark:border-white/[0.08] px-4 sm:px-6 py-2.5 transition-colors">
            <div className="w-full min-w-0 flex flex-wrap items-center justify-between gap-2.5 text-xs">
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <span className="flex h-2.5 w-2.5 rounded-full bg-emerald-500 animate-pulse shrink-0"></span>
                <span className="text-slate-500 dark:text-gray-400 font-medium">Inspecting:</span>
                <span className="font-bold text-[#0C2340] dark:text-white break-words">
                  {cleanTitle}
                </span>
                {score !== undefined && score !== null && (
                  <span className="font-bold px-2.5 py-0.5 rounded-md bg-blue-50 text-[#0C2340] dark:bg-blue-500/15 dark:text-blue-300 border border-blue-200 dark:border-blue-500/30 whitespace-nowrap">
                    FSSAI Score: {score}/100
                  </span>
                )}
              </div>

              {/* Quick Tab Workflow Shortcuts */}
              <div className="flex flex-wrap items-center gap-1.5 font-medium">
                <button
                  onClick={() => setActiveTab('scanner')}
                  className={`px-2.5 py-1 rounded-lg transition-colors cursor-pointer ${
                    activeTab === 'scanner'
                      ? 'bg-[#0C2340] text-white font-bold shadow-xs dark:bg-blue-600'
                      : 'text-slate-600 dark:text-gray-300 hover:text-[#0C2340] hover:bg-blue-50 dark:hover:text-white dark:hover:bg-white/[0.06]'
                  }`}
                >
                  Scanner
                </button>
                <span className="text-slate-300 dark:text-gray-600">→</span>
                <button
                  onClick={() => { setInspectionSection('overview'); setActiveTab('compliance'); }}
                  className={`px-2.5 py-1 rounded-lg transition-colors cursor-pointer ${
                    activeTab === 'compliance'
                      ? 'bg-[#0C2340] text-white font-bold shadow-xs dark:bg-emerald-600'
                      : 'text-slate-600 dark:text-gray-300 hover:text-[#0C2340] hover:bg-slate-100 dark:hover:text-white dark:hover:bg-white/[0.06]'
                  }`}
                >
                  Product Inspection
                </button>
                <span className="text-slate-300 dark:text-gray-600">→</span>
                <button
                  onClick={() => setActiveTab('complaints')}
                  className={`px-2.5 py-1 rounded-lg transition-colors cursor-pointer ${
                    activeTab === 'complaints'
                      ? 'bg-orange-600 text-white font-bold shadow-xs'
                      : 'text-slate-600 dark:text-gray-300 hover:text-orange-600 hover:bg-orange-50 dark:hover:text-white dark:hover:bg-white/[0.06]'
                  }`}
                >
                  File Complaint
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Main Content Body - Responsive Contained Width */}
        <main className="flex-1 w-full min-w-0 px-3.5 sm:px-6 lg:px-8 py-5 space-y-6">
          {isOfficer ? (
            <>
              {activeTab === 'about' ? (
                <AboutView onNavigateToScanner={() => setActiveTab('history')} />
              ) : (
                <HistoryView onSelectAudit={handleSelectAudit} />
              )}
            </>
          ) : (
            <>
              {activeTab === 'dashboard' && (
                <DashboardView
                  onNavigateToScanner={() => setActiveTab('scanner')}
                  onSelectAudit={handleSelectAudit}
                  currentAudit={currentAudit}
                />
              )}

              {activeTab === 'scanner' && (
                <ScannerStation
                  onAuditComplete={handleAuditComplete}
                  currentAudit={currentAudit}
                  onNavigateToCompliance={() => setActiveTab('compliance')}
                />
              )}

              {activeTab === 'compliance' && (
                <ComplianceView
                  auditData={currentAudit}
                  activeSection={inspectionSection}
                  onSectionChange={setInspectionSection}
                  onNavigateToComplaints={() => setActiveTab('complaints')}
                  onNavigateToScanner={() => setActiveTab('scanner')}
                />
              )}

              {activeTab === 'complaints' && (
                <ComplaintView auditData={currentAudit} />
              )}

              {activeTab === 'history' && (
                <HistoryView onSelectAudit={handleSelectAudit} />
              )}

              {activeTab === 'about' && (
                <AboutView onNavigateToScanner={() => setActiveTab('scanner')} />
              )}
            </>
          )}
        </main>

        {/* Minimal FSSAI Authority Footer */}
        <footer className="no-print min-h-14 py-3 bg-white dark:bg-[#0C2340] border-t border-slate-200 dark:border-white/[0.08] px-4 sm:px-6 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-gray-400 transition-colors">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span className="font-extrabold text-[#0C2340] dark:text-white">LabelLens</span>
            <span>•</span>
            <span>Food Packaging Safety & Statutory Compliance</span>
          </div>

          <div className="flex items-center gap-2">
            <span className="font-semibold text-blue-700 dark:text-blue-400">Official FSSAI Standards</span>
            <span>•</span>
            <span>Version 2.0</span>
          </div>
        </footer>
      </div>
    </div>
  );
}
