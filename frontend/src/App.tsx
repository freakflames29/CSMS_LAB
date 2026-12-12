import { useCallback, useEffect, useState } from 'react';
import { Toaster, toast } from 'sonner';
import { api } from '@/lib/api';
import { formatINR } from '@/lib/utils';
import type { CpoTenant, NavTab } from '@/types';
import { SseProvider, useSseEvent } from '@/hooks/useSse';
import { Layout } from '@/components/Layout';
import OverviewPage from '@/pages/OverviewPage';
import StationsPage from '@/pages/StationsPage';
import SessionsPage from '@/pages/SessionsPage';
import TariffsUsersPage from '@/pages/TariffsUsersPage';
import OcppInspectorPage from '@/pages/OcppInspectorPage';

function CsmsShell() {
  const [activeTab, setActiveTab] = useState<NavTab>('overview');
  const [tenants, setTenants] = useState<CpoTenant[]>([]);
  const [selectedCpoId, setSelectedCpoId] = useState<number | null>(null);
  const [isDark, setIsDark] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('csms_theme');
      if (saved === 'dark') return true;
      if (saved === 'light') return false;
    } catch {
      // ignore storage access issues
    }
    return false;
  });

  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDark);
    try {
      localStorage.setItem('csms_theme', isDark ? 'dark' : 'light');
    } catch {
      // ignore
    }
  }, [isDark]);

  const loadTenants = useCallback(async () => {
    try {
      const list = await api.getTenants();
      setTenants(list);
    } catch {
      // Backend might still be booting
    }
  }, []);

  useEffect(() => {
    loadTenants();
  }, [loadTenants]);

  // Global live SSE toast notifications
  useSseEvent('charger_status', (evt) => {
    setTenants((prev) => {
      if (!prev.some((t) => t.id === evt.cpo_id)) {
        void loadTenants();
      }
      return prev;
    });
    if (selectedCpoId !== null && evt.cpo_id !== selectedCpoId) return;
    if (evt.is_online) {
      toast.success(`Charger ${evt.charge_point_id} online (OCPP ${evt.ocpp_version})`);
    } else {
      toast.warning(`Charger ${evt.charge_point_id} disconnected`);
    }
  });

  useSseEvent('session_started', ({ session }) => {
    if (selectedCpoId !== null && session.cpo_id !== selectedCpoId) return;
    toast.info(
      `Session started on ${session.charge_point_id} (${session.id_tag})`,
    );
  });

  useSseEvent('session_ended', ({ session }) => {
    if (selectedCpoId !== null && session.cpo_id !== selectedCpoId) return;
    toast.success(
      `Session completed on ${session.charge_point_id} — ${session.energy_kwh.toFixed(3)} kWh · ${formatINR(session.total_cost)}`,
    );
  });

  return (
    <>
      <Layout
        activeTab={activeTab}
        onTabChange={setActiveTab}
        tenants={tenants}
        selectedCpoId={selectedCpoId}
        onCpoChange={setSelectedCpoId}
        isDark={isDark}
        onToggleDark={() => setIsDark((prev) => !prev)}
      >
        {activeTab === 'overview' && <OverviewPage selectedCpoId={selectedCpoId} />}
        {activeTab === 'stations' && <StationsPage selectedCpoId={selectedCpoId} />}
        {activeTab === 'sessions' && <SessionsPage selectedCpoId={selectedCpoId} />}
        {activeTab === 'tariffs-users' && <TariffsUsersPage selectedCpoId={selectedCpoId} />}
        {activeTab === 'ocpp-inspector' && (
          <OcppInspectorPage selectedCpoId={selectedCpoId} />
        )}
      </Layout>
      <Toaster
        position="bottom-right"
        richColors
        theme={isDark ? 'dark' : 'light'}
        closeButton
      />
    </>
  );
}

export default function App() {
  return (
    <SseProvider>
      <CsmsShell />
    </SseProvider>
  );
}
