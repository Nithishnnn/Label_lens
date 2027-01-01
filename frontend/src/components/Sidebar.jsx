import React, { useState, useEffect } from 'react';
import {
  LayoutDashboard, ScanLine, ShieldCheck, FileText,
  History, Info, ChevronLeft, ChevronRight, ChevronDown,
  ShieldAlert, X, ClipboardCheck, Scale, Apple,
  FlaskConical, HeartPulse, PackageCheck, BadgeCheck,
  FileDown, FolderOpen
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';

const INSPECTION_ITEMS = [
  { id: 'overview', label: 'Product Overview', icon: ClipboardCheck },
  { id: 'fssai-rules', label: 'FSSAI Compliance', icon: Scale },
  { id: 'nutrition', label: 'Nutrition Check', icon: Apple },
  { id: 'ingredients', label: 'Ingredients & Additives', icon: FlaskConical },
  { id: 'claims-verification', label: 'Sugar & Claims', icon: BadgeCheck },
  { id: 'packaging', label: 'Packaging Verification', icon: PackageCheck },
  { id: 'health', label: 'Health Insights', icon: HeartPulse },
  { id: 'ocr-verification', label: 'OCR Verification', icon: FileDown },
];

const REPORT_ITEMS = [
  { id: 'complaints', label: 'File Complaint', icon: FileText, targetTab: 'complaints' },
  { id: 'generated-reports', label: 'Audit Reports', icon: FolderOpen, targetTab: 'history' },
  { id: 'pdf-reports', label: 'PDF Reports', icon: FileDown, targetTab: 'pdf-reports' },
];

export default function Sidebar({
  activeTab,
  setActiveTab,
  inspectionSection = 'overview',
  onSelectInspectionSection = () => {},
  onOpenReportsGroup = () => {},
  collapsed,
  setCollapsed,
  mobileOpen = false,
  setMobileOpen = () => {},
  currentAudit,
}) {
  const { isOfficer } = useAuth();
  const [inspectionOpen, setInspectionOpen] = useState(true);
  const [reportsOpen, setReportsOpen] = useState(false);

  // Auto-expand the relevant group when user navigates via in-page links
  useEffect(() => {
    if ((activeTab === 'compliance' && inspectionSection !== 'audit-summary') || activeTab === 'health') {
      setInspectionOpen(true);
    }
    if (activeTab === 'complaints' || (activeTab === 'compliance' && inspectionSection === 'audit-summary')) {
      setReportsOpen(true);
    }
  }, [activeTab, inspectionSection]);

  const showExpanded = !collapsed || mobileOpen;

  const selectMain = (id) => {
    setActiveTab(id);
    setMobileOpen(false);
  };

  const selectInspection = (sectionId) => {
    onSelectInspectionSection(sectionId);
    setActiveTab('compliance');
    setInspectionOpen(true);
    setMobileOpen(false);
  };

  const selectReportItem = (item) => {
    if (item.targetTab === 'complaints') {
      setActiveTab('complaints');
    } else {
      onOpenReportsGroup(item.targetTab);
    }
    setReportsOpen(true);
    setMobileOpen(false);
  };

  const navBtnClass = (isActive) =>
    `w-full group flex items-center px-3 py-2.5 rounded-xl text-xs font-semibold transition-all cursor-pointer relative ${
      isActive
        ? isOfficer
          ? 'bg-orange-600 text-white shadow-sm'
          : 'bg-[#0C2340] text-white dark:bg-emerald-600 dark:text-white shadow-sm'
        : 'text-slate-600 hover:text-[#0C2340] hover:bg-slate-100 dark:text-gray-300 dark:hover:text-white dark:hover:bg-white/[0.08]'
    } ${!showExpanded ? 'justify-center' : 'justify-between'}`;

  return (
    <>
      {/* Mobile / Tablet Backdrop */}
      {mobileOpen && (
        <div
          className="no-print fixed inset-0 z-30 bg-[#0C2340]/50 backdrop-blur-[2px] lg:hidden"
          onClick={() => setMobileOpen(false)}
          aria-hidden="true"
        />
      )}

      <aside
        className={`no-print fixed top-0 left-0 z-40 lg:z-30 h-screen bg-white dark:bg-[#0C2340] border-r border-slate-200 dark:border-white/[0.1] flex flex-col transition-all duration-300 shadow-xl lg:shadow-none ${
          mobileOpen ? 'translate-x-0 w-64' : '-translate-x-full lg:translate-x-0'
        } ${collapsed ? 'lg:w-16' : 'lg:w-64'}`}
      >
        {/* Top-Left Brand Logo Header (reuses single /labellens-logo.png asset) */}
        <div className="h-16 shrink-0 px-3 border-b border-slate-200 dark:border-white/[0.1] flex items-center justify-between gap-2 bg-white dark:bg-[#0C2340]">
          <button
            type="button"
            onClick={() => selectMain(isOfficer ? 'history' : 'dashboard')}
            className={`flex items-center gap-2.5 min-w-0 cursor-pointer text-left ${!showExpanded ? 'mx-auto' : ''}`}
            title="LabelLens – FSSAI Portal"
          >
            {showExpanded ? (
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="bg-white rounded-lg px-1 py-0.5 shrink-0 border border-slate-100 shadow-2xs">
                  <img
                    src="/labellens-logo.png"
                    alt="LabelLens shield logo"
                    className="h-9 w-auto object-contain block"
                  />
                </div>
                <div className="min-w-0 leading-tight">
                  <span className="block text-sm font-extrabold text-[#0C2340] dark:text-white truncate">
                    LabelLens
                  </span>
                  <span className={`inline-block mt-0.5 px-1.5 py-0.5 rounded text-[9px] font-bold uppercase tracking-wider border whitespace-nowrap ${
                    isOfficer
                      ? 'bg-orange-50 text-orange-700 border-orange-200'
                      : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                  }`}>
                    {isOfficer ? 'OFFICER PORTAL' : 'FSSAI PORTAL'}
                  </span>
                </div>
              </div>
            ) : (
              <div className="w-10 h-10 bg-white rounded-lg overflow-hidden border border-slate-200 flex items-center justify-center shrink-0">
                <img
                  src="/labellens-logo.png"
                  alt="LabelLens"
                  className="h-9 w-9 object-cover object-left"
                />
              </div>
            )}
          </button>

          {showExpanded && (
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              className="lg:hidden p-1.5 rounded-lg text-slate-400 hover:text-[#0C2340] dark:hover:text-white cursor-pointer shrink-0"
              aria-label="Close navigation menu"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Navigation Groups */}
        <div className="flex-1 p-3 space-y-1 overflow-y-auto">
          {showExpanded && (
            <div className="px-3 pb-1.5 text-[10px] uppercase font-extrabold tracking-widest text-slate-400 dark:text-slate-400">
              {isOfficer ? 'Officer Controls' : 'Main Menu'}
            </div>
          )}

          {isOfficer ? (
            <>
              <button
                type="button"
                onClick={() => selectMain('history')}
                className={navBtnClass(activeTab === 'history')}
                title={!showExpanded ? 'Consumer Complaints' : undefined}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <ShieldAlert className="w-4 h-4 shrink-0" />
                  {showExpanded && <span className="truncate">Consumer Complaints</span>}
                </div>
              </button>

              <button
                type="button"
                onClick={() => selectMain('about')}
                className={navBtnClass(activeTab === 'about')}
                title={!showExpanded ? 'About LabelLens' : undefined}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <Info className="w-4 h-4 shrink-0" />
                  {showExpanded && <span className="truncate">About LabelLens</span>}
                </div>
              </button>
            </>
          ) : (
            <>
              {/* 1. Dashboard */}
              <button
                type="button"
                onClick={() => selectMain('dashboard')}
                className={navBtnClass(activeTab === 'dashboard')}
                title={!showExpanded ? 'Dashboard' : undefined}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <LayoutDashboard className="w-4 h-4 shrink-0" />
                  {showExpanded && <span className="truncate">Dashboard</span>}
                </div>
                {activeTab === 'dashboard' && (
                  <span className="absolute left-0 top-2 bottom-2 w-1 rounded-r-full bg-emerald-400" />
                )}
              </button>

              {/* 2. Scan Food Label */}
              <button
                type="button"
                onClick={() => selectMain('scanner')}
                className={navBtnClass(activeTab === 'scanner')}
                title={!showExpanded ? 'Scan Food Label' : undefined}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <ScanLine className="w-4 h-4 shrink-0" />
                  {showExpanded && <span className="truncate">Scan Food Label</span>}
                </div>
                {activeTab === 'scanner' && (
                  <span className="absolute left-0 top-2 bottom-2 w-1 rounded-r-full bg-emerald-400" />
                )}
              </button>

              {/* 3. Product Inspection (Expandable Group) */}
              <div className="space-y-1">
                <button
                  type="button"
                  onClick={() => {
                    if (!showExpanded) {
                      selectInspection('overview');
                    } else {
                      setInspectionOpen((v) => !v);
                    }
                  }}
                  className={navBtnClass((activeTab === 'compliance' && inspectionSection !== 'audit-summary') || activeTab === 'health')}
                  title={!showExpanded ? 'Product Inspection' : undefined}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <ShieldCheck className="w-4 h-4 shrink-0" />
                    {showExpanded && <span className="truncate">Product Inspection</span>}
                  </div>
                  {showExpanded && (
                    <ChevronDown
                      className={`w-3.5 h-3.5 shrink-0 transition-transform duration-200 ${
                        inspectionOpen ? 'rotate-180' : ''
                      }`}
                    />
                  )}
                  {((activeTab === 'compliance' && inspectionSection !== 'audit-summary') || activeTab === 'health') && (
                    <span className="absolute left-0 top-2 bottom-2 w-1 rounded-r-full bg-emerald-400" />
                  )}
                </button>

                {showExpanded && inspectionOpen && (
                  <div className="ml-4 pl-3 border-l border-slate-200 dark:border-white/[0.12] space-y-0.5 py-0.5">
                    {INSPECTION_ITEMS.map((sub) => {
                      const SubIcon = sub.icon;
                      const isSubActive = activeTab === 'compliance' && inspectionSection === sub.id;
                      return (
                        <button
                          key={sub.id}
                          type="button"
                          onClick={() => selectInspection(sub.id)}
                          className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-[11.5px] font-medium transition-colors cursor-pointer text-left ${
                            isSubActive
                              ? 'bg-emerald-50 text-emerald-800 font-bold dark:bg-emerald-500/20 dark:text-emerald-300'
                              : 'text-slate-600 hover:text-[#0C2340] hover:bg-slate-100/80 dark:text-slate-300 dark:hover:text-white dark:hover:bg-white/[0.06]'
                          }`}
                        >
                          <SubIcon className={`w-3.5 h-3.5 shrink-0 ${isSubActive ? 'text-emerald-600 dark:text-emerald-300' : 'text-slate-400'}`} />
                          <span className="truncate">{sub.label}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* 4. Complaint & Reports (Expandable Group) */}
              <div className="space-y-1">
                <button
                  type="button"
                  onClick={() => {
                    if (!showExpanded) {
                      selectMain('complaints');
                    } else {
                      setReportsOpen((v) => !v);
                    }
                  }}
                  className={navBtnClass(activeTab === 'complaints' || (activeTab === 'compliance' && inspectionSection === 'audit-summary'))}
                  title={!showExpanded ? 'Reports & Complaints' : undefined}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <FileText className="w-4 h-4 shrink-0" />
                    {showExpanded && <span className="truncate">Reports & Complaints</span>}
                  </div>
                  {showExpanded && (
                    <ChevronDown
                      className={`w-3.5 h-3.5 shrink-0 transition-transform duration-200 ${
                        reportsOpen ? 'rotate-180' : ''
                      }`}
                    />
                  )}
                  {(activeTab === 'complaints' || (activeTab === 'compliance' && inspectionSection === 'audit-summary')) && (
                    <span className="absolute left-0 top-2 bottom-2 w-1 rounded-r-full bg-emerald-400" />
                  )}
                </button>

                {showExpanded && reportsOpen && (
                  <div className="ml-4 pl-3 border-l border-slate-200 dark:border-white/[0.12] space-y-0.5 py-0.5">
                    {REPORT_ITEMS.map((sub) => {
                      const SubIcon = sub.icon;
                      const isSubActive =
                        (sub.id === 'complaints' && activeTab === 'complaints') ||
                        (sub.id === 'pdf-reports' && activeTab === 'compliance' && inspectionSection === 'audit-summary');
                      return (
                        <button
                          key={sub.id}
                          type="button"
                          onClick={() => selectReportItem(sub)}
                          className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-[11.5px] font-medium transition-colors cursor-pointer text-left ${
                            isSubActive
                              ? 'bg-emerald-50 text-emerald-800 font-bold dark:bg-emerald-500/20 dark:text-emerald-300'
                              : 'text-slate-600 hover:text-[#0C2340] hover:bg-slate-100/80 dark:text-slate-300 dark:hover:text-white dark:hover:bg-white/[0.06]'
                          }`}
                        >
                          <SubIcon className={`w-3.5 h-3.5 shrink-0 ${isSubActive ? 'text-emerald-600 dark:text-emerald-300' : 'text-slate-400'}`} />
                          <span className="truncate">{sub.label}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* 5. Scan History */}
              <button
                type="button"
                onClick={() => selectMain('history')}
                className={navBtnClass(activeTab === 'history')}
                title={!showExpanded ? 'Scan History' : undefined}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <History className="w-4 h-4 shrink-0" />
                  {showExpanded && <span className="truncate">Scan History</span>}
                </div>
                {activeTab === 'history' && (
                  <span className="absolute left-0 top-2 bottom-2 w-1 rounded-r-full bg-emerald-400" />
                )}
              </button>

              {/* 6. About LabelLens */}
              <button
                type="button"
                onClick={() => selectMain('about')}
                className={navBtnClass(activeTab === 'about')}
                title={!showExpanded ? 'About LabelLens' : undefined}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <Info className="w-4 h-4 shrink-0" />
                  {showExpanded && <span className="truncate">About LabelLens</span>}
                </div>
                {activeTab === 'about' && (
                  <span className="absolute left-0 top-2 bottom-2 w-1 rounded-r-full bg-emerald-400" />
                )}
              </button>
            </>
          )}
        </div>

        {/* Footer & Collapse Toggle */}
        <div className="p-3 border-t border-slate-200 dark:border-white/[0.1] space-y-2 shrink-0">
          {showExpanded && currentAudit && (
            <div className="p-2.5 rounded-xl bg-slate-100 dark:bg-white/[0.06] border border-slate-200 dark:border-white/[0.1] space-y-1">
              <div className="flex items-center justify-between text-[10px] font-bold text-slate-500 dark:text-slate-300 uppercase tracking-wider">
                <span>Active Product</span>
                <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
              </div>
              <div className="text-xs font-bold text-[#0C2340] dark:text-white truncate">
                {currentAudit.parsed_label?.product_information?.product_name || 'Food Product'}
              </div>
            </div>
          )}

          <button
            type="button"
            onClick={() => setCollapsed(!collapsed)}
            className={`hidden lg:flex w-full items-center p-2 rounded-xl text-xs text-slate-500 dark:text-gray-300 hover:text-[#0C2340] dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/[0.06] transition-colors cursor-pointer ${
              collapsed ? 'justify-center' : 'justify-between'
            }`}
            title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          >
            {!collapsed && <span className="text-xs font-medium">Collapse Menu</span>}
            {collapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
          </button>
        </div>
      </aside>
    </>
  );
}
