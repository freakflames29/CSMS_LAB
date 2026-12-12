import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  BatteryCharging,
  IndianRupee,
  Loader2,
  PlugZap,
  RefreshCw,
  Square,
  Zap,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { toast } from 'sonner';
import { api } from '@/lib/api';
import { formatDuration, formatINR, formatKwh } from '@/lib/utils';
import { useSseEvent } from '@/hooks/useSse';
import type { ChargingSessionWithDetails, OverviewResponse, PageProps } from '@/types';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';

const CONNECTOR_COLORS: Record<string, string> = {
  Available: '#10b981',
  Charging: '#3b82f6',
  Preparing: '#f59e0b',
  Faulted: '#ef4444',
  SuspendedEV: '#8b5cf6',
  SuspendedEVSE: '#a855f7',
  Finishing: '#06b6d4',
  Unavailable: '#64748b',
  Reserved: '#ec4899',
  Occupied: '#6366f1',
};

function getStatusColor(status: string): string {
  return CONNECTOR_COLORS[status] ?? '#94a3b8';
}

function formatOcppBadge(ver: string): string {
  return ver === '1.6' ? '1.6J' : ver;
}

export default function OverviewPage({ selectedCpoId }: PageProps) {
  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [stoppingId, setStoppingId] = useState<number | null>(null);
  const [tick, setTick] = useState(0);

  const fetchOverview = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      else setRefreshing(true);
      try {
        const data = await api.getOverview(selectedCpoId);
        setOverview(data);
      } catch (err) {
        if (!silent) {
          toast.error(err instanceof Error ? err.message : 'Failed to load overview');
        }
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [selectedCpoId],
  );

  useEffect(() => {
    void fetchOverview(false);
  }, [fetchOverview]);

  // 1-second ticker for live elapsed time on active sessions
  useEffect(() => {
    const id = window.setInterval(() => setTick((t) => t + 1), 1000);
    return () => window.clearInterval(id);
  }, []);

  // Live SSE updates
  useSseEvent(['charger_status', 'connector_status'], () => {
    void fetchOverview(true);
  });

  useSseEvent('session_started', ({ session }) => {
    if (selectedCpoId !== null && session.cpo_id !== selectedCpoId) return;
    setOverview((prev) => {
      if (!prev) return prev;
      const exists = prev.activeSessions.some((s) => s.id === session.id);
      const nextSessions = exists
        ? prev.activeSessions.map((s) => (s.id === session.id ? session : s))
        : [session, ...prev.activeSessions];
      return {
        ...prev,
        kpis: { ...prev.kpis, activeSessions: nextSessions.length },
        activeSessions: nextSessions,
      };
    });
    void fetchOverview(true);
  });

  useSseEvent('session_updated', ({ session }) => {
    if (selectedCpoId !== null && session.cpo_id !== selectedCpoId) return;
    setOverview((prev) => {
      if (!prev) return prev;
      const exists = prev.activeSessions.some((s) => s.id === session.id);
      const nextSessions = exists
        ? prev.activeSessions.map((s) => (s.id === session.id ? session : s))
        : [session, ...prev.activeSessions];
      return {
        ...prev,
        activeSessions: nextSessions,
      };
    });
  });

  useSseEvent('session_ended', ({ session }) => {
    if (selectedCpoId !== null && session.cpo_id !== selectedCpoId) return;
    setOverview((prev) => {
      if (!prev) return prev;
      const nextSessions = prev.activeSessions.filter((s) => s.id !== session.id);
      return {
        ...prev,
        kpis: { ...prev.kpis, activeSessions: nextSessions.length },
        activeSessions: nextSessions,
      };
    });
    void fetchOverview(true);
  });

  const handleRemoteStop = async (session: ChargingSessionWithDetails) => {
    setStoppingId(session.id);
    try {
      await api.remoteStop(session.charge_point_id, {
        sessionId: session.id,
        externalTxId: session.external_tx_id,
      });
      toast.success(`Remote stop sent to ${session.charge_point_id}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Remote stop failed');
    } finally {
      setStoppingId(null);
    }
  };

  const chartData = useMemo(() => {
    return (overview?.stationBreakdown ?? []).map((item) => ({
      name:
        item.stationName.length > 18
          ? `${item.stationName.slice(0, 18)}…`
          : item.stationName,
      fullName: item.stationName,
      energyKwh: Number(item.energyKwh.toFixed(3)),
      revenueInr: Number(item.revenueInr.toFixed(2)),
      sessions: item.sessionsCount,
    }));
  }, [overview?.stationBreakdown]);

  const connectorDist = useMemo(() => {
    return (overview?.connectorDistribution ?? []).filter((d) => d.count > 0);
  }, [overview?.connectorDistribution]);

  const totalConnectors = useMemo(
    () => connectorDist.reduce((acc, item) => acc + item.count, 0),
    [connectorDist],
  );

  // Use tick so linter/compiler knows tick drives elapsed re-render
  void tick;

  if (loading && !overview) {
    return (
      <div className="flex h-64 items-center justify-center text-muted-foreground gap-2">
        <Loader2 className="h-5 w-5 animate-spin text-primary" />
        <span className="text-sm">Loading CSMS overview...</span>
      </div>
    );
  }

  const kpis = overview?.kpis ?? {
    onlineChargers: 0,
    totalChargers: 0,
    activeSessions: 0,
    totalEnergyKwh: 0,
    totalRevenueInr: 0,
  };

  const onlinePct =
    kpis.totalChargers > 0 ? Math.round((kpis.onlineChargers / kpis.totalChargers) * 100) : 0;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Operations Overview</h1>
          <p className="text-xs text-muted-foreground">
            Real-time network telemetry across OCPP 1.6J, 2.0.1, and 2.1 charge points.
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={() => void fetchOverview(true)}
          disabled={refreshing}
        >
          <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          Refresh
        </Button>
      </div>

      {/* 4 KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-xs font-medium text-muted-foreground">
              Online Chargers
            </CardTitle>
            <PlugZap className="h-4 w-4 text-emerald-500" />
          </CardHeader>
          <CardContent className="space-y-2">
            <div className="flex items-baseline gap-2">
              <span className="text-2xl font-bold tabular-nums">{kpis.onlineChargers}</span>
              <span className="text-xs text-muted-foreground tabular-nums">
                / {kpis.totalChargers} registered
              </span>
            </div>
            <Progress value={onlinePct} className="h-1.5" />
            <p className="text-[11px] text-muted-foreground">{onlinePct}% WebSocket connected</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-xs font-medium text-muted-foreground">
              Active Sessions
            </CardTitle>
            <Activity className="h-4 w-4 text-blue-500" />
          </CardHeader>
          <CardContent className="space-y-1.5">
            <div className="flex items-center gap-2">
              <span className="text-2xl font-bold tabular-nums">{kpis.activeSessions}</span>
              {kpis.activeSessions > 0 && (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-600 dark:text-emerald-400">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
                  Live
                </span>
              )}
            </div>
            <p className="text-[11px] text-muted-foreground">
              Ongoing EV charging transactions
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-xs font-medium text-muted-foreground">
              Total Energy Delivered
            </CardTitle>
            <Zap className="h-4 w-4 text-amber-500" />
          </CardHeader>
          <CardContent className="space-y-1.5">
            <div className="text-2xl font-bold tabular-nums">
              {formatKwh(kpis.totalEnergyKwh)}
            </div>
            <p className="text-[11px] text-muted-foreground">
              Cumulative metered energy across sessions
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-xs font-medium text-muted-foreground">
              Total Revenue (incl. GST)
            </CardTitle>
            <IndianRupee className="h-4 w-4 text-primary" />
          </CardHeader>
          <CardContent className="space-y-1.5">
            <div className="text-2xl font-bold tabular-nums">
              {formatINR(kpis.totalRevenueInr)}
            </div>
            <p className="text-[11px] text-muted-foreground">
              Time-of-Day billed + 18% GST (CGST + SGST)
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Charts Row */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Energy &amp; Revenue by Station</CardTitle>
            <CardDescription>
              Delivered energy (kWh) and gross revenue (₹ incl. GST) per charging hub
            </CardDescription>
          </CardHeader>
          <CardContent>
            {chartData.length === 0 ? (
              <div className="flex h-64 items-center justify-center text-xs text-muted-foreground border border-dashed rounded-md">
                No station energy or revenue data recorded yet.
              </div>
            ) : (
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={chartData} margin={{ top: 8, right: 16, left: 0, bottom: 4 }}>
                    <CartesianGrid strokeDasharray="3 3" className="stroke-border" vertical={false} />
                    <XAxis
                      dataKey="name"
                      tick={{ fontSize: 11 }}
                      className="fill-muted-foreground"
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis
                      yAxisId="left"
                      tick={{ fontSize: 11 }}
                      className="fill-muted-foreground"
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis
                      yAxisId="right"
                      orientation="right"
                      tick={{ fontSize: 11 }}
                      className="fill-muted-foreground"
                      axisLine={false}
                      tickLine={false}
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: 'hsl(var(--card))',
                        borderColor: 'hsl(var(--border))',
                        borderRadius: '8px',
                        fontSize: '12px',
                        color: 'hsl(var(--card-foreground))',
                      }}
                      formatter={(value, name) => {
                        const num = Number(value ?? 0);
                        if (name === 'Energy (kWh)') return [`${num.toFixed(3)} kWh`, name];
                        return [formatINR(num), name];
                      }}
                    />
                    <Bar
                      yAxisId="left"
                      dataKey="energyKwh"
                      name="Energy (kWh)"
                      fill="#3b82f6"
                      radius={[4, 4, 0, 0]}
                      maxBarSize={38}
                    />
                    <Bar
                      yAxisId="right"
                      dataKey="revenueInr"
                      name="Revenue (₹)"
                      fill="#10b981"
                      radius={[4, 4, 0, 0]}
                      maxBarSize={38}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Connector Status Distribution</CardTitle>
            <CardDescription>
              Live state of {totalConnectors} EVSE connectors
            </CardDescription>
          </CardHeader>
          <CardContent>
            {connectorDist.length === 0 ? (
              <div className="flex h-64 items-center justify-center text-xs text-muted-foreground border border-dashed rounded-md">
                No connectors registered.
              </div>
            ) : (
              <div className="space-y-4">
                <div className="h-44 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={connectorDist}
                        dataKey="count"
                        nameKey="status"
                        cx="50%"
                        cy="50%"
                        innerRadius={45}
                        outerRadius={72}
                        paddingAngle={3}
                      >
                        {connectorDist.map((entry) => (
                          <Cell key={entry.status} fill={getStatusColor(entry.status)} />
                        ))}
                      </Pie>
                      <Tooltip
                        contentStyle={{
                          backgroundColor: 'hsl(var(--card))',
                          borderColor: 'hsl(var(--border))',
                          borderRadius: '8px',
                          fontSize: '12px',
                          color: 'hsl(var(--card-foreground))',
                        }}
                      />
                    </PieChart>
                  </ResponsiveContainer>
                </div>

                <div className="grid grid-cols-2 gap-2 text-xs">
                  {connectorDist.map((item) => (
                    <div
                      key={item.status}
                      className="flex items-center justify-between rounded-md border px-2.5 py-1.5"
                    >
                      <span className="flex items-center gap-1.5 truncate">
                        <span
                          className="h-2 w-2 rounded-full shrink-0"
                          style={{ backgroundColor: getStatusColor(item.status) }}
                        />
                        <span className="truncate">{item.status}</span>
                      </span>
                      <span className="font-semibold tabular-nums">{item.count}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Live Active Sessions */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle className="flex items-center gap-2">
              <BatteryCharging className="h-4 w-4 text-primary" />
              Live Active Sessions
            </CardTitle>
            <CardDescription>
              Real-time MeterValues &amp; TransactionEvent telemetry streamed via SSE
            </CardDescription>
          </div>
          <Badge variant={overview?.activeSessions.length ? 'info' : 'secondary'}>
            {overview?.activeSessions.length ?? 0} Active
          </Badge>
        </CardHeader>
        <CardContent>
          {!overview?.activeSessions.length ? (
            <div className="flex flex-col items-center justify-center py-10 text-center border border-dashed rounded-lg">
              <Zap className="h-7 w-7 text-muted-foreground/50 mb-2" />
              <p className="text-sm font-medium">No active charging sessions</p>
              <p className="text-xs text-muted-foreground mt-0.5">
                Start a session from Stations &amp; Chargers or connect an OCPPLab simulator.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {overview.activeSessions.map((session) => {
                const hasSoc = session.soc_percent !== null && session.soc_percent !== undefined;
                return (
                  <div
                    key={session.id}
                    className="rounded-lg border p-4 space-y-3 bg-muted/20 hover:bg-muted/30 transition-colors"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-sm font-semibold">
                            {session.charge_point_id}
                          </span>
                          <Badge variant="outline" className="text-[10px]">
                            OCPP {formatOcppBadge(session.ocpp_version)}
                          </Badge>
                          <Badge variant="info" className="text-[10px]">
                            #{session.external_tx_id}
                          </Badge>
                        </div>
                        <p className="text-xs text-muted-foreground mt-0.5">
                          {session.station_name} · Connector #{session.connector_number}
                        </p>
                      </div>
                      <Button
                        variant="destructive"
                        size="sm"
                        className="h-7 px-2.5 text-xs"
                        disabled={stoppingId === session.id}
                        onClick={() => void handleRemoteStop(session)}
                      >
                        {stoppingId === session.id ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <Square className="h-3 w-3" />
                        )}
                        Stop
                      </Button>
                    </div>

                    <div className="grid grid-cols-4 gap-2 text-xs">
                      <div className="rounded bg-background/70 border px-2 py-1.5">
                        <span className="text-[10px] text-muted-foreground block">Driver</span>
                        <span className="font-medium truncate block">
                          {session.user_name || session.id_tag}
                        </span>
                      </div>
                      <div className="rounded bg-background/70 border px-2 py-1.5">
                        <span className="text-[10px] text-muted-foreground block">Elapsed</span>
                        <span className="font-mono font-medium tabular-nums">
                          {formatDuration(session.started_at)}
                        </span>
                      </div>
                      <div className="rounded bg-background/70 border px-2 py-1.5">
                        <span className="text-[10px] text-muted-foreground block">Energy / Power</span>
                        <span className="font-medium tabular-nums">
                          {formatKwh(session.energy_kwh)} · {session.power_kw.toFixed(1)} kW
                        </span>
                      </div>
                      <div className="rounded bg-background/70 border px-2 py-1.5">
                        <span className="text-[10px] text-muted-foreground block">Live Cost</span>
                        <span className="font-semibold text-primary tabular-nums">
                          {formatINR(session.total_cost)}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-3 text-xs">
                      <span className="text-muted-foreground shrink-0">Battery SoC</span>
                      {!hasSoc ? (
                        <span className="text-muted-foreground font-mono text-[11px]">
                          {session.charger_type === 'AC' ? 'N/A (AC)' : 'Waiting for SoC'}
                        </span>
                      ) : (
                        <div className="flex items-center gap-2 flex-1 max-w-xs">
                          <Progress value={session.soc_percent ?? 0} className="h-2" />
                          <span className="font-mono font-medium tabular-nums w-12 text-right">
                            {session.soc_percent}%
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
