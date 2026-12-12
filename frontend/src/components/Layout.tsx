import React, { useState } from 'react';
import {
  Activity,
  BookOpen,
  Building2,
  ExternalLink,
  LayoutDashboard,
  Menu,
  Moon,
  Radio,
  Sun,
  Tags,
  Terminal,
  X,
  Zap,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import type { CpoTenant, NavTab } from '@/types';
import { useSseStatus } from '@/hooks/useSse';
import { SimulatorBadge } from '@/components/SimulatorBadge';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Separator } from '@/components/ui/separator';

interface NavItem {
  id: NavTab;
  label: string;
  description: string;
  icon: React.ComponentType<{ className?: string }>;
}

const NAV_ITEMS: NavItem[] = [
  {
    id: 'overview',
    label: 'Overview',
    description: 'Fleet KPIs & live energy',
    icon: LayoutDashboard,
  },
  {
    id: 'stations',
    label: 'Stations & Chargers',
    description: 'Topology & remote control',
    icon: Zap,
  },
  {
    id: 'sessions',
    label: 'Sessions & Billing',
    description: 'Live meter & GST invoices',
    icon: Activity,
  },
  {
    id: 'tariffs-users',
    label: 'Tariffs & EV Users',
    description: 'ToD pricing, 2.1 push & RFID',
    icon: Tags,
  },
  {
    id: 'ocpp-inspector',
    label: 'OCPP Inspector',
    description: 'Live JSON wire console',
    icon: Terminal,
  },
];

interface LayoutProps {
  activeTab: NavTab;
  onTabChange: (tab: NavTab) => void;
  tenants: CpoTenant[];
  selectedCpoId: number | null;
  onCpoChange: (cpoId: number | null) => void;
  isDark: boolean;
  onToggleDark: () => void;
  children: React.ReactNode;
}

export function Layout({
  activeTab,
  onTabChange,
  tenants,
  selectedCpoId,
  onCpoChange,
  isDark,
  onToggleDark,
  children,
}: LayoutProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const sseStatus = useSseStatus();

  const currentNav = NAV_ITEMS.find((item) => item.id === activeTab) ?? NAV_ITEMS[0];

  const handleNavSelect = (tab: NavTab) => {
    onTabChange(tab);
    setMobileMenuOpen(false);
  };

  const sidebarContent = (
    <div className="flex h-full flex-col">
      {/* Brand */}
      <div className="flex h-14 items-center gap-2.5 px-4 border-b">
        <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-primary-foreground shadow-sm">
          <Zap className="h-4 w-4" />
        </div>
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="text-sm font-semibold tracking-tight">VoltGrid CSMS</span>
          </div>
          <p className="text-[11px] font-mono text-muted-foreground">
            OCPP 1.6J · 2.0.1 · 2.1
          </p>
        </div>
      </div>

      {/* Navigation */}
      <nav className="flex-1 space-y-1 p-3 overflow-y-auto">
        <div className="px-2 pb-1.5 text-[11px] font-medium text-muted-foreground">
          Operations
        </div>
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handleNavSelect(item.id)}
              className={cn(
                'flex w-full items-center gap-3 rounded-md px-2.5 py-2 text-left transition-colors',
                isActive
                  ? 'bg-primary/10 text-primary font-medium'
                  : 'text-muted-foreground hover:bg-muted/70 hover:text-foreground',
              )}
            >
              <Icon className={cn('h-4 w-4 shrink-0', isActive ? 'text-primary' : '')} />
              <div className="min-w-0 flex-1">
                <div className="truncate text-xs leading-tight">{item.label}</div>
                <div className="truncate text-[10px] text-muted-foreground/80 mt-0.5">
                  {item.description}
                </div>
              </div>
            </button>
          );
        })}
      </nav>

      {/* Bottom status */}
      <Separator />
      <div className="p-3 space-y-2 text-xs">
        <div className="rounded-md border bg-muted/40 p-2.5 space-y-1">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium text-muted-foreground">Event Stream</span>
            <span
              className={cn(
                'inline-flex items-center gap-1.5 text-[11px] font-medium',
                sseStatus.connected
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : sseStatus.reconnecting
                    ? 'text-amber-600 dark:text-amber-400'
                    : 'text-muted-foreground',
              )}
            >
              <span
                className={cn(
                  'h-1.5 w-1.5 rounded-full',
                  sseStatus.connected
                    ? 'bg-emerald-500 animate-pulse'
                    : sseStatus.reconnecting
                      ? 'bg-amber-500 animate-pulse'
                      : 'bg-zinc-400',
                )}
              />
              {sseStatus.connected
                ? 'Live'
                : sseStatus.reconnecting
                  ? 'Reconnecting'
                  : 'Disconnected'}
            </span>
          </div>
          <p className="text-[10px] text-muted-foreground font-mono truncate">
            {tenants.length} CPO tenant{tenants.length === 1 ? '' : 's'} active
          </p>
        </div>
        <a
          href="/api-docs"
          target="_blank"
          rel="noreferrer"
          className="flex items-center justify-between rounded-md border bg-background px-2.5 py-2 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
        >
          <span className="inline-flex items-center gap-2">
            <BookOpen className="h-3.5 w-3.5 text-primary" />
            Swagger API &amp; OCPI Docs
          </span>
          <ExternalLink className="h-3 w-3 opacity-70" />
        </a>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-background text-foreground flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-60 shrink-0 border-r bg-card/60 sticky top-0 h-screen">
        {sidebarContent}
      </aside>

      {/* Mobile Sidebar Overlay */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/50 backdrop-blur-[1px]"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative z-10 w-64 bg-card border-r h-full shadow-xl">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              className="absolute right-3 top-3.5 rounded-md p-1 text-muted-foreground hover:bg-muted"
              aria-label="Close navigation"
            >
              <X className="h-4 w-4" />
            </button>
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main Column */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Header */}
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-3 border-b bg-background/85 backdrop-blur-md px-4 lg:px-6">
          <div className="flex items-center gap-3 min-w-0">
            <Button
              variant="ghost"
              size="icon"
              className="lg:hidden h-8 w-8"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation"
            >
              <Menu className="h-4 w-4" />
            </Button>
            <div className="min-w-0">
              <h1 className="text-sm font-semibold tracking-tight truncate">
                {currentNav.label}
              </h1>
              <p className="hidden sm:block text-[11px] text-muted-foreground truncate">
                {currentNav.description}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
            {/* Global CPO Tenant Filter */}
            <div className="flex items-center gap-1.5">
              <Building2 className="hidden md:block h-3.5 w-3.5 text-muted-foreground" />
              <Select
                value={selectedCpoId !== null ? String(selectedCpoId) : 'all'}
                onValueChange={(val) => onCpoChange(val === 'all' ? null : Number(val))}
              >
                <SelectTrigger className="h-8 w-[150px] sm:w-[190px] text-xs">
                  <SelectValue placeholder="All CPOs" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All CPO Tenants</SelectItem>
                  {tenants.map((t) => (
                    <SelectItem key={t.id} value={String(t.id)}>
                      {t.name} ({t.code})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* SSE Live Badge */}
            <div
              className={cn(
                'hidden md:inline-flex items-center gap-1.5 rounded-md border px-2.5 h-8 text-xs font-medium',
                sseStatus.connected
                  ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                  : sseStatus.reconnecting
                    ? 'border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-400'
                    : 'border-border bg-muted text-muted-foreground',
              )}
              title="Server-Sent Events (/api/events)"
            >
              <Radio className="h-3.5 w-3.5" />
              <span>{sseStatus.connected ? 'SSE Live' : sseStatus.reconnecting ? 'Syncing' : 'Offline'}</span>
            </div>

            {/* Connect Simulator Modal Button */}
            <SimulatorBadge />

            {/* Dark/Light Mode Toggle */}
            <Button
              variant="outline"
              size="icon"
              className="h-8 w-8"
              onClick={onToggleDark}
              aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
              title={isDark ? 'Light mode' : 'Dark mode'}
            >
              {isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </Button>
          </div>
        </header>

        {/* Page Content */}
        <main className="flex-1 p-4 lg:p-6 max-w-[1600px] w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
}
