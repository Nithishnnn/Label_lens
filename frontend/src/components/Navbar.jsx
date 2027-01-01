import React, { useState, useRef, useEffect } from 'react';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import {
  ShieldCheck, Sun, Moon, LogIn, LogOut,
  User, ChevronDown, Shield, BadgeCheck, ShieldAlert, Menu
} from 'lucide-react';

export default function Navbar({ activeTab, setActiveTab, onToggleMobileMenu = () => {} }) {
  const { 
    user, isOfficer, 
    openAuth, logout 
  } = useAuth();
  const { theme, toggleTheme, isDark } = useTheme();
  
  const [profileOpen, setProfileOpen] = useState(false);
  const profileRef = useRef(null);

  // Close profile dropdown on outside click
  useEffect(() => {
    function handleClickOutside(event) {
      if (profileRef.current && !profileRef.current.contains(event.target)) {
        setProfileOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const userName = user?.user_metadata?.full_name || user?.email?.split('@')[0] || (isOfficer ? 'Authorized Officer' : 'Consumer Complainant');
  const userOrg = user?.user_metadata?.organization || (isOfficer ? 'Food Safety Regulatory Cell' : 'Citizen Consumer');
  const roleDisplay = isOfficer ? 'Food Safety Officer (Admin)' : (user ? 'Registered Consumer' : 'Public Access');

  return (
    <header className="no-print sticky top-0 z-30 h-16 bg-white/95 dark:bg-[#0C2340]/95 backdrop-blur-md border-b border-slate-200 dark:border-white/[0.1] px-3 sm:px-6 flex items-center justify-between gap-2 transition-colors shadow-xs w-full min-w-0">

      {/* 1. Left: Mobile Menu Toggle + Page Context (no duplicate logo on desktop) */}
      <div className="flex items-center gap-2.5 min-w-0">
        <button
          type="button"
          onClick={onToggleMobileMenu}
          className="lg:hidden p-2 rounded-xl text-[#0C2340] dark:text-white hover:bg-slate-100 dark:hover:bg-white/[0.08] transition-colors cursor-pointer shrink-0"
          aria-label="Open navigation menu"
        >
          <Menu className="w-5 h-5" />
        </button>

        {/* Mobile brand indicator (reuses single /labellens-logo.png) */}
        <div
          className="flex lg:hidden items-center gap-2 cursor-pointer select-none min-w-0"
          onClick={() => setActiveTab(isOfficer ? 'history' : 'dashboard')}
        >
          <div className="bg-white rounded-md px-1 py-0.5 border border-slate-200 shrink-0">
            <img src="/labellens-logo.png" alt="LabelLens" className="h-7 w-auto object-contain block" />
          </div>
        </div>

        {/* Desktop main header brand mark + context (reuses single /labellens-logo.png) */}
        <div className="hidden lg:flex items-center gap-2.5 min-w-0">
          <div className="bg-white rounded-md px-1 py-0.5 border border-slate-200 shrink-0">
            <img src="/labellens-logo.png" alt="LabelLens" className="h-6 w-auto object-contain block" />
          </div>
          <span className="text-sm font-bold text-[#0C2340] dark:text-white truncate">
            {activeTab === 'dashboard' && 'Food Safety Dashboard'}
            {activeTab === 'scanner' && 'Scan Food Label'}
            {activeTab === 'compliance' && 'Product Inspection & FSSAI Comparison'}
            {activeTab === 'complaints' && 'File Regulatory Complaint'}
            {activeTab === 'history' && (isOfficer ? 'Consumer Complaints Docket' : 'Scan History & Reports')}
            {activeTab === 'about' && 'About LabelLens'}
          </span>
          <span className="hidden xl:inline-block text-slate-300 dark:text-slate-600">|</span>
          <span className="hidden xl:inline-block text-xs text-slate-500 dark:text-slate-300 truncate">
            {isOfficer
              ? 'Consumer Complaints Review & Regulatory Action Center'
              : 'Plain-English FSSAI Verification for Consumers & Inspectors'}
          </span>
        </div>
      </div>

      {/* 2. Right Controls: Light/Dark Theme & User Profile */}
      <div className="flex items-center space-x-1.5 sm:space-x-2.5 shrink-0">
        
        {/* Light / Dark Mode Toggle */}
        <button
          type="button"
          onClick={toggleTheme}
          className="p-2 rounded-xl text-slate-600 hover:text-[#0C2340] hover:bg-slate-100 dark:text-gray-300 dark:hover:text-white dark:hover:bg-white/[0.08] transition-colors cursor-pointer"
          title={`Switch to ${isDark ? 'Light' : 'Dark'} mode`}
          aria-label="Toggle theme"
        >
          {isDark ? <Sun className="w-4 h-4 text-orange-400" /> : <Moon className="w-4 h-4 text-[#0C2340]" />}
        </button>

        {/* User Account / Profile */}
        {user ? (
          <div className="relative" ref={profileRef}>
            <button
              type="button"
              onClick={() => setProfileOpen(!profileOpen)}
              className="flex items-center space-x-2 p-1.5 pr-2.5 rounded-xl bg-slate-100 hover:bg-slate-200/80 dark:bg-[#15325B] dark:hover:bg-[#1E3A8A] border border-slate-200 dark:border-white/[0.1] transition-colors cursor-pointer"
            >
              <div className={`w-7 h-7 rounded-lg font-bold text-xs flex items-center justify-center ${
                isOfficer 
                  ? 'bg-orange-500/20 text-orange-700 dark:text-orange-400' 
                  : 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-400'
              }`}>
                {userName.charAt(0).toUpperCase()}
              </div>
              <div className="text-left hidden sm:block">
                <div className="text-xs font-semibold text-slate-900 dark:text-white leading-tight">{userName}</div>
                <div className="text-[11px] text-slate-500 dark:text-slate-300 leading-tight">{roleDisplay}</div>
              </div>
              <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
            </button>

            {profileOpen && (
              <div 
                className="absolute right-0 mt-2 w-64 bg-white dark:bg-[#0C2340] border border-slate-200 dark:border-white/[0.1] rounded-2xl shadow-xl py-2 z-50 text-xs text-slate-700 dark:text-gray-200 animate-in fade-in zoom-in-95 duration-150"
              >
                <div className="px-4 py-2.5 border-b border-slate-100 dark:border-white/[0.08]">
                  <div className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                    <span>{userName}</span>
                    {isOfficer && <BadgeCheck className="w-3.5 h-3.5 text-orange-500" />}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-gray-300 truncate">{user.email}</div>
                  <div className="text-xs font-semibold text-emerald-600 dark:text-emerald-400 mt-0.5">
                    {userOrg}
                  </div>
                </div>

                <div className="py-1">
                  <button
                    onClick={() => { setActiveTab('history'); setProfileOpen(false); }}
                    className="w-full text-left px-4 py-2 hover:bg-slate-50 dark:hover:bg-white/[0.06] transition-colors flex items-center gap-2"
                  >
                    {isOfficer ? (
                      <>
                        <ShieldAlert className="w-3.5 h-3.5 text-orange-500" />
                        <span>Enforcement Complaints Queue</span>
                      </>
                    ) : (
                      <>
                        <User className="w-3.5 h-3.5 text-emerald-600" />
                        <span>My History & Complaints</span>
                      </>
                    )}
                  </button>
                </div>

                <div className="pt-1 border-t border-slate-100 dark:border-white/[0.08]">
                  <button
                    onClick={() => { logout(); setProfileOpen(false); }}
                    className="w-full text-left px-4 py-2 text-orange-600 dark:text-orange-400 hover:bg-orange-50 dark:hover:bg-orange-500/10 flex items-center gap-2 transition-colors cursor-pointer font-bold"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>Sign Out</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <button
              onClick={() => openAuth('login', 'consumer')}
              className="px-3.5 py-2 text-white bg-emerald-600 hover:bg-emerald-700 font-bold rounded-xl text-xs flex items-center gap-1.5 transition-colors cursor-pointer shadow-sm"
            >
              <LogIn className="w-3.5 h-3.5" />
              <span>Consumer Sign In</span>
            </button>
            <button
              onClick={() => openAuth('login', 'officer')}
              className="px-3.5 py-2 bg-orange-600 hover:bg-orange-700 text-white font-bold rounded-xl text-xs flex items-center gap-1.5 shadow-sm transition-colors cursor-pointer"
            >
              <Shield className="w-3.5 h-3.5" />
              <span>Officer Portal</span>
            </button>
          </div>
        )}

      </div>
    </header>
  );
}
