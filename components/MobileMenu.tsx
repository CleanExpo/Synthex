'use client';

import { useState, useEffect } from 'react';
import {
  Menu,
  X,
  Home,
  BarChart3,
  Calendar,
  LogOut,
  User,
  Sparkles,
  DollarSign,
  Brain,
  Search,
  Database,
  GitBranch as GitPullRequest,
  Users,
} from '@/components/icons';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Button } from '@/components/ui/button';

const menuItems = [
  { href: '/dashboard', label: 'Home', icon: Home },
  // Sidebar group: CONTENT
  { href: '/dashboard/creative-suite', label: 'Content', icon: Sparkles },
  // Sidebar group: PLANNING
  { href: '/dashboard/calendar', label: 'Planning', icon: Calendar },
  // Sidebar group: ANALYTICS
  { href: '/dashboard/analytics', label: 'Analytics', icon: BarChart3 },
  // Sidebar group: MONETIZATION
  { href: '/dashboard/revenue', label: 'Monetization', icon: DollarSign },
  // Sidebar group: BUSINESS INTEL
  { href: '/dashboard/audience', label: 'Business Intel', icon: Brain },
  // Sidebar group: SEO & AUTHORITY
  { href: '/dashboard/seo', label: 'SEO & Authority', icon: Search },
  // Sidebar group: RESEARCH & MEDIA
  { href: '/dashboard/research', label: 'Research & Media', icon: Database },
  // Sidebar group: AI AGENTS
  { href: '/dashboard/autonomous', label: 'AI Agents', icon: GitPullRequest },
  // Sidebar group: TEAM & ADMIN
  { href: '/dashboard/team', label: 'Team & Admin', icon: Users },
];

export default function MobileMenu() {
  const [isOpen, setIsOpen] = useState(false);
  const pathname = usePathname();

  // Close menu when route changes
  useEffect(() => {
    setIsOpen(false);
  }, [pathname]);

  // Prevent body scroll when menu is open
  useEffect(() => {
    if (isOpen) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = 'unset';
    }

    return () => {
      document.body.style.overflow = 'unset';
    };
  }, [isOpen]);

  // Close menu on Escape key (WCAG 2.1.2 — keyboard dismissal)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isOpen) setIsOpen(false);
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [isOpen]);

  const toggleMenu = () => setIsOpen(!isOpen);

  return (
    <>
      {/* Mobile Menu Button - Only visible on mobile */}
      <Button
        onClick={toggleMenu}
        className="md:hidden fixed top-4 left-4 z-50 p-2 bg-white/10 backdrop-blur-md border border-white/20 rounded-lg"
        aria-label="Toggle mobile menu"
        aria-expanded={isOpen}
        aria-controls="mobile-menu"
      >
        {isOpen ? (
          <X className="w-6 h-6 text-white" />
        ) : (
          <Menu className="w-6 h-6 text-white" />
        )}
      </Button>

      {/* Mobile Menu Overlay */}
      {isOpen && (
        <div
          className="md:hidden fixed inset-0 bg-black/60 backdrop-blur-sm z-40"
          onClick={toggleMenu}
          aria-hidden="true"
        />
      )}

      {/* Mobile Menu Panel */}
      <nav
        id="mobile-menu"
        className={`md:hidden fixed top-0 left-0 h-full w-72 bg-[#0A0A0A]/95 backdrop-blur-xl border-r border-white/10 transform transition-transform duration-300 ease-in-out z-40 ${
          isOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
        aria-label="Mobile navigation"
      >
        <div className="flex flex-col h-full">
          {/* Header */}
          <div className="p-6 border-b border-white/10">
            <h2 className="text-2xl font-bold gradient-text">SYNTHEX</h2>
          </div>

          {/* Navigation Links */}
          <div className="flex-1 py-6 px-4 space-y-2 overflow-y-auto">
            {menuItems.map(item => {
              const Icon = item.icon;
              const isActive = pathname === item.href;

              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`flex items-center gap-3 px-4 py-3 rounded-lg transition-all ${
                    isActive
                      ? 'bg-orange-500/20 text-orange-400 border-l-2 border-orange-400'
                      : 'text-gray-300 hover:text-white hover:bg-white/5'
                  }`}
                  aria-current={isActive ? 'page' : undefined}
                >
                  <Icon className="w-5 h-5" />
                  <span className="font-medium">{item.label}</span>
                </Link>
              );
            })}
          </div>

          {/* User Section */}
          <div className="p-4 border-t border-white/10">
            <div className="flex items-center gap-3 p-3 rounded-lg bg-white/5">
              <div className="w-10 h-10 rounded-full bg-orange-500/20 flex items-center justify-center">
                <User className="w-5 h-5 text-orange-400" />
              </div>
              <div className="flex-1">
                <p className="text-sm font-medium text-white">User</p>
                <p className="text-xs text-gray-500">Pro Member</p>
              </div>
            </div>

            <Button
              variant="ghost"
              className="w-full mt-3 justify-start text-gray-300 hover:text-white hover:bg-white/5"
              onClick={() => {
                // Handle logout
                localStorage.clear();
                // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- SYN-1493
                window.location.href = '/login';
              }}
            >
              <LogOut className="w-4 h-4 mr-2" />
              Sign Out
            </Button>
          </div>
        </div>
      </nav>
    </>
  );
}
