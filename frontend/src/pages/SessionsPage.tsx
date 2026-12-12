import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  BatteryCharging,
  Clock,
  FileText,
  History,
  Loader2,
  RefreshCw,
  Search,
  Square,
  Zap,
} from 'lucide-react';
import { toast } from 'sonner';
import { api } from '@/lib/api';
import { formatDateTime, formatDuration, formatINR, formatKwh, formatTimeOnly } from '@/lib/utils';
import { useSseEvent } from '@/hooks/useSse';
import type { ChargingSessionWithDetails, PageProps } from '@/types';
import { GstInvoiceModal } from '@/components/GstInvoiceModal';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Progress } from '@/components/ui/progress';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';

function ocppLabel(ver: string): string {
  return ver === '1.6' ? '1.6J' : ver;
}

export default function SessionsPage({ selectedCpoId }: PageProps) {
  const [activeSessions, setActiveSessions] = useState<ChargingSessionWithDetails[]>([]);
  const [completedSessions, setCompletedSessions] = useState<ChargingSessionWithDetails[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [stoppingId, setStoppingId] = useState<number | null>(null);
  const [pollingMeterId, setPollingMeterId] = useState<number | null>(null);
  const [tick, setTick] = useState(0);

  // History filters
  const [historySearch, setHistorySearch] = useState('');
  const [historyVersion, setHistoryVersion] = useState('ALL');
  const [historyTod, setHistoryTod] = useState('ALL');

  // GST Invoice Modal
  const [invoiceSessionId, setInvoiceSessionId] = useState<number | null>(null);
  const [invoiceOpen, setInvoiceOpen] = useState(false);

  const loadSessions = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      else setRefreshing(true);
      try {
        const [activeList, completedList] = await Promise.all([
          api.getSessions({ status: 'ACTIVE', cpoId: selectedCpoId }),
          api.getSessions({ status: 'COMPLETED', cpoId: selectedCpoId }),
        ]);
        setActiveSessions(activeList);
        setCompletedSessions(completedList);
      } catch (err) {
        if (!silent) {
          toast.error(err instanceof Error ? err.message : 'Failed to load charging sessions');
        }
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [selectedCpoId],
  );

  useEffect(() => {
    void loadSessions(false);
  }, [loadSessions]);

  // 1s live timer tick for active session durations
  useEffect(() => {
    const id = window.setInterval(() => setTick((t) => t + 1), 1000);
    return () => window.clearInterval(id);
  }, []);

  // SSE real-time updates
  useSseEvent('session_started', ({ session }) => {
    if (selectedCpoId !== null && session.cpo_id !== selectedCpoId) return;
    setActiveSessions((prev) => {
      const exists = prev.some((s) => s.id === session.id);
      if (exists) return prev.map((s) => (s.id === session.id ? session : s));
      return [session, ...prev];
    });
  });

  useSseEvent('session_updated', ({ session }) => {
    if (selectedCpoId !== null && session.cpo_id !== selectedCpoId) return;
    setActiveSessions((prev) => {
      const exists = prev.some((s) => s.id === session.id);
      if (exists) return prev.map((s) => (s.id === session.id ? session : s));
      return [session, ...prev];
    });
  });

  useSseEvent('session_ended', ({ session }) => {
    if (selectedCpoId !== null && session.cpo_id !== selectedCpoId) return;
    setActiveSessions((prev) => prev.filter((s) => s.id !== session.id));
    setCompletedSessions((prev) => {
      const filtered = prev.filter((s) => s.id !== session.id);
      return [session, ...filtered];
    });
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

  const handleFetchMeter = async (session: ChargingSessionWithDetails) => {
    setPollingMeterId(session.id);
    try {
      const res = await api.triggerMeter(session.charge_point_id, session.connector_number);
      toast.success(`TriggerMessage(MeterValues) -> ${res.status} on ${session.charge_point_id}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to request MeterValues');
    } finally {
      setPollingMeterId(null);
    }
  };

  const openInvoice = (sessionId: number) => {
    setInvoiceSessionId(sessionId);
    setInvoiceOpen(true);
  };

  const filteredCompleted = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    return completedSessions.filter((s) => {
      if (historyVersion !== 'ALL' && s.ocpp_version !== historyVersion) return false;
      if (historyTod === 'PEAK' && !s.is_peak_applied) return false;
      if (historyTod === 'BASE' && s.is_peak_applied) return false;
      if (!q) return true;
      return (
        s.charge_point_id.toLowerCase().includes(q) ||
        s.station_name.toLowerCase().includes(q) ||
        s.id_tag.toLowerCase().includes(q) ||
        (s.user_name ?? '').toLowerCase().includes(q) ||
        (s.invoice_number ?? '').toLowerCase().includes(q) ||
        s.external_tx_id.toLowerCase().includes(q)
      );
    });
  }, [completedSessions, historySearch, historyVersion, historyTod]);

  void tick;

  if (loading && activeSessions.length === 0 && completedSessions.length === 0) {
    return (
      <div className="flex h-64 items-center justify-center text-muted-foreground gap-2">
        <Loader2 className="h-5 w-5 animate-spin text-primary" />
        <span className="text-sm">Loading charging sessions...</span>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Sessions &amp; Billing</h1>
          <p className="text-xs text-muted-foreground">
            Monitor live charging telemetry and inspect completed GST-billed transactions.
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={() => void loadSessions(true)}
          disabled={refreshing}
        >
          <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          Refresh
        </Button>
      </div>

      <Tabs defaultValue="active" className="space-y-4">
        <TabsList>
          <TabsTrigger value="active" className="gap-2">
            <Activity className="h-3.5 w-3.5" />
            Active Sessions
            <Badge
              variant={activeSessions.length > 0 ? 'info' : 'secondary'}
              className="ml-1 px-1.5 py-0 text-[10px]"
            >
              {activeSessions.length}
            </Badge>
          </TabsTrigger>
          <TabsTrigger value="history" className="gap-2">
            <History className="h-3.5 w-3.5" />
            Completed History &amp; Invoices
            <Badge variant="secondary" className="ml-1 px-1.5 py-0 text-[10px]">
              {completedSessions.length}
            </Badge>
          </TabsTrigger>
        </TabsList>

        {/* Active Sessions Tab */}
        <TabsContent value="active" className="space-y-4">
          {activeSessions.length === 0 ? (
            <Card>
              <CardContent className="flex flex-col items-center justify-center py-14 text-center">
                <BatteryCharging className="h-8 w-8 text-muted-foreground/50 mb-2" />
                <p className="text-sm font-medium">No active charging sessions right now</p>
                <p className="text-xs text-muted-foreground mt-1 max-w-md">
                  Trigger a Remote Start from Stations &amp; Chargers or start a transaction from a
                  connected OCPP simulator to see real-time telemetry here.
                </p>
              </CardContent>
            </Card>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {activeSessions.map((session) => {
                const hasSoc = session.soc_percent !== null && session.soc_percent !== undefined;
                return (
                  <Card key={session.id} className="border-blue-500/30">
                    <CardHeader className="pb-3">
                      <div className="flex items-start justify-between gap-3">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
                            <CardTitle className="font-mono text-base">
                              {session.charge_point_id}
                            </CardTitle>
                            <Badge variant="outline" className="font-mono text-[11px]">
                              OCPP {ocppLabel(session.ocpp_version)}
                            </Badge>
                            <Badge variant="info" className="font-mono text-[11px]">
                              TX #{session.external_tx_id}
                            </Badge>
                          </div>
                          <CardDescription>
                            {session.station_name} ({session.cpo_name}) · Connector #
                            {session.connector_number} ({session.connector_type})
                          </CardDescription>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={pollingMeterId === session.id}
                            onClick={() => void handleFetchMeter(session)}
                            title="Send OCPP TriggerMessage(MeterValues) to pull live telemetry now"
                          >
                            {pollingMeterId === session.id ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <RefreshCw className="h-3.5 w-3.5" />
                            )}
                            Fetch Meter
                          </Button>
                          <Button
                            variant="destructive"
                            size="sm"
                            disabled={stoppingId === session.id}
                            onClick={() => void handleRemoteStop(session)}
                          >
                            {stoppingId === session.id ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Square className="h-3.5 w-3.5" />
                            )}
                            Remote Stop
                          </Button>
                        </div>
                      </div>
                    </CardHeader>

                    <CardContent className="space-y-4">
                      {/* Live Metrics Grid */}
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                        <div className="rounded-md border bg-muted/20 p-2.5">
                          <p className="text-[11px] text-muted-foreground">EV Driver</p>
                          <p className="text-xs font-semibold truncate mt-0.5">
                            {session.user_name || 'Guest'}
                          </p>
                          <p className="font-mono text-[10px] text-muted-foreground">
                            {session.id_tag}
                          </p>
                        </div>

                        <div className="rounded-md border bg-muted/20 p-2.5">
                          <p className="text-[11px] text-muted-foreground flex items-center gap-1">
                            <Clock className="h-3 w-3" /> Elapsed
                          </p>
                          <p className="font-mono text-sm font-semibold tabular-nums mt-0.5">
                            {formatDuration(session.started_at)}
                          </p>
                          <p className="text-[10px] text-muted-foreground">
                            Started {formatDateTime(session.started_at).split(',')[1] ?? ''}
                          </p>
                        </div>

                        <div className="rounded-md border bg-muted/20 p-2.5">
                          <p className="text-[11px] text-muted-foreground flex items-center gap-1">
                            <Zap className="h-3 w-3 text-amber-500" /> Energy / Power
                          </p>
                          <p className="text-sm font-semibold tabular-nums mt-0.5">
                            {formatKwh(session.energy_kwh)}
                          </p>
                          <p className="text-[10px] text-muted-foreground tabular-nums">
                            {session.power_kw.toFixed(2)} kW
                            {session.voltage_v !== null ? ` · ${session.voltage_v} V` : ''}
                            {session.current_a !== null ? ` · ${session.current_a} A` : ''}
                          </p>
                        </div>

                        <div className="rounded-md border bg-primary/5 border-primary/20 p-2.5">
                          <p className="text-[11px] text-muted-foreground">Live Total (incl. GST)</p>
                          <p className="text-sm font-bold text-primary tabular-nums mt-0.5">
                            {formatINR(session.total_cost)}
                          </p>
                          <p className="text-[10px] text-muted-foreground tabular-nums">
                            {formatINR(session.energy_cost)} + {formatINR(session.gst_amount)} GST
                          </p>
                        </div>
                      </div>

                      {/* SoC, Meter Sync & Tariff Row */}
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-md border px-3 py-2.5 bg-muted/10 text-xs">
                        <div className="flex items-center gap-3 flex-1">
                          <span className="text-muted-foreground shrink-0 font-medium">
                            Battery SoC:
                          </span>
                          {!hasSoc ? (
                            <Badge variant="secondary" className="font-mono text-[11px]">
                              {session.charger_type === 'AC' ? 'Waiting / N/A (AC)' : 'Waiting for SoC'}
                            </Badge>
                          ) : (
                            <div className="flex items-center gap-2 flex-1 max-w-xs">
                              <Progress value={session.soc_percent ?? 0} className="h-2" />
                              <span className="font-mono font-semibold tabular-nums">
                                {session.soc_percent}%
                              </span>
                            </div>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <Badge
                            variant={session.last_meter_at ? 'outline' : 'warning'}
                            className="font-mono text-[10px]"
                          >
                            {session.last_meter_at
                              ? `Meter sync ${formatTimeOnly(session.last_meter_at)}`
                              : 'Awaiting first MeterValues'}
                          </Badge>
                          <span className="text-muted-foreground">
                            Rate: {formatINR(session.applied_rate_per_kwh)}/kWh
                          </span>
                          {session.is_peak_applied ? (
                            <Badge variant="warning" className="text-[10px]">
                              Peak ToD
                            </Badge>
                          ) : (
                            <Badge variant="outline" className="text-[10px]">
                              Base Rate
                            </Badge>
                          )}
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          )}
        </TabsContent>

        {/* Completed History & Invoices Tab */}
        <TabsContent value="history">
          <Card>
            <CardHeader className="pb-3">
              <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
                <div>
                  <CardTitle>Completed Sessions &amp; Tax Invoices</CardTitle>
                  <CardDescription>
                    Filter historical charging records and open itemized GST invoices.
                  </CardDescription>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative w-56">
                    <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-2.5 top-2.5" />
                    <Input
                      value={historySearch}
                      onChange={(e) => setHistorySearch(e.target.value)}
                      placeholder="Search invoice, charger, tag..."
                      className="pl-8 h-8 text-xs"
                    />
                  </div>
                  <Select value={historyVersion} onValueChange={setHistoryVersion}>
                    <SelectTrigger className="w-32 h-8 text-xs">
                      <SelectValue placeholder="Protocol" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ALL">All Protocols</SelectItem>
                      <SelectItem value="1.6">OCPP 1.6J</SelectItem>
                      <SelectItem value="2.0.1">OCPP 2.0.1</SelectItem>
                      <SelectItem value="2.1">OCPP 2.1</SelectItem>
                    </SelectContent>
                  </Select>
                  <Select value={historyTod} onValueChange={setHistoryTod}>
                    <SelectTrigger className="w-32 h-8 text-xs">
                      <SelectValue placeholder="ToD Rate" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ALL">All ToD Rates</SelectItem>
                      <SelectItem value="PEAK">Peak ToD</SelectItem>
                      <SelectItem value="BASE">Base Rate</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
            </CardHeader>

            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Invoice / TX</TableHead>
                    <TableHead>Charger &amp; Station</TableHead>
                    <TableHead>EV User</TableHead>
                    <TableHead>Duration</TableHead>
                    <TableHead className="text-right">Energy</TableHead>
                    <TableHead>ToD Rate</TableHead>
                    <TableHead className="text-right">Total Paid</TableHead>
                    <TableHead className="text-right">Receipt</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredCompleted.length === 0 ? (
                    <TableRow>
                      <TableCell
                        colSpan={8}
                        className="text-center py-10 text-xs text-muted-foreground"
                      >
                        No completed sessions match the current filters.
                      </TableCell>
                    </TableRow>
                  ) : (
                    filteredCompleted.map((session) => (
                      <TableRow key={session.id}>
                        <TableCell>
                          <div className="font-mono text-xs font-semibold">
                            {session.invoice_number || `SESSION-${session.id}`}
                          </div>
                          <div className="font-mono text-[10px] text-muted-foreground">
                            TX #{session.external_tx_id}
                          </div>
                        </TableCell>
                        <TableCell>
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono text-xs font-medium">
                              {session.charge_point_id}
                            </span>
                            <Badge variant="outline" className="text-[10px]">
                              {ocppLabel(session.ocpp_version)}
                            </Badge>
                          </div>
                          <div className="text-[11px] text-muted-foreground">
                            {session.station_name}
                          </div>
                        </TableCell>
                        <TableCell>
                          <div className="text-xs font-medium">
                            {session.user_name || 'Guest'}
                          </div>
                          <div className="font-mono text-[10px] text-muted-foreground">
                            {session.id_tag}
                          </div>
                        </TableCell>
                        <TableCell className="text-xs">
                          <div className="font-mono tabular-nums">
                            {formatDuration(session.started_at, session.ended_at)}
                          </div>
                          <div className="text-[10px] text-muted-foreground">
                            {formatDateTime(session.ended_at)}
                          </div>
                        </TableCell>
                        <TableCell className="text-right font-mono text-xs tabular-nums">
                          {formatKwh(session.energy_kwh)}
                        </TableCell>
                        <TableCell>
                          <div className="flex flex-col gap-0.5 items-start">
                            <span className="text-xs tabular-nums">
                              {formatINR(session.applied_rate_per_kwh)}/kWh
                            </span>
                            {session.is_peak_applied ? (
                              <Badge variant="warning" className="text-[10px] py-0">
                                Peak ToD
                              </Badge>
                            ) : (
                              <Badge variant="secondary" className="text-[10px] py-0">
                                Base
                              </Badge>
                            )}
                          </div>
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="font-semibold text-xs tabular-nums">
                            {formatINR(session.total_cost)}
                          </div>
                          <div className="text-[10px] text-muted-foreground tabular-nums">
                            incl. {formatINR(session.gst_amount)} GST
                          </div>
                        </TableCell>
                        <TableCell className="text-right">
                          <Button
                            variant="outline"
                            size="sm"
                            className="h-7 px-2.5 text-xs"
                            onClick={() => openInvoice(session.id)}
                          >
                            <FileText className="h-3.5 w-3.5" />
                            View GST Invoice
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      <GstInvoiceModal
        sessionId={invoiceSessionId}
        open={invoiceOpen}
        onOpenChange={setInvoiceOpen}
      />
    </div>
  );
}
