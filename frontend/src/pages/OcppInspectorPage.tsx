import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  Check,
  Copy,
  Gauge,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  Search,
  Terminal,
  Trash2,
  Zap,
} from 'lucide-react';
import { toast } from 'sonner';
import { api } from '@/lib/api';
import { formatDateTime, formatTimeOnly } from '@/lib/utils';
import { useSseEvent } from '@/hooks/useSse';
import type { ChargerWithDetails, OcppLog, PageProps } from '@/types';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Switch } from '@/components/ui/switch';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';

const MESSAGE_TYPE_LABELS: Record<number, string> = {
  2: 'CALL [2]',
  3: 'CALLRESULT [3]',
  4: 'CALLERROR [4]',
  5: 'CALLRESULTERROR [5]',
  6: 'SEND [6]',
};

type CategoryFilter = 'ALL' | 'METER_TX' | 'STATUS_BOOT' | 'REMOTE' | 'ERRORS';

interface ParsedSampleRow {
  timestamp: string;
  measurand: string;
  rawValue: string;
  unit: string;
  normalized: string;
  context: string;
  location: string;
}

interface ParsedSummary {
  pills: string[];
  samples: ParsedSampleRow[];
  transactionId?: string;
}

function formatOcppVersion(ver: string): string {
  return ver === '1.6' ? '1.6J' : ver;
}

function safeParseJson(raw: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
}

function prettyJson(raw: string): string {
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}

function buildRawOcppWireFrame(log: OcppLog): string {
  let parsedPayload: unknown = log.payload;
  try {
    parsedPayload = JSON.parse(log.payload);
  } catch {
    // keep raw string
  }
  if (log.message_type === 2 || log.message_type === 6) {
    return JSON.stringify([log.message_type, log.message_id, log.action, parsedPayload], null, 2);
  }
  if (log.message_type === 3) {
    return JSON.stringify([3, log.message_id, parsedPayload], null, 2);
  }
  return JSON.stringify(
    [log.message_type, log.message_id, log.action || 'Error', '', parsedPayload],
    null,
    2,
  );
}

function normalizeSampleDisplay(measurand: string, rawNum: number, unit: string): string {
  const u = unit.trim().toLowerCase();
  if (measurand === 'Energy.Active.Import.Register') {
    const kwh = u === 'kwh' ? rawNum : u === 'mwh' ? rawNum * 1000 : rawNum / 1000;
    return `${kwh.toFixed(3)} kWh`;
  }
  if (measurand === 'Power.Active.Import') {
    const kw = u === 'kw' ? rawNum : u === 'mw' ? rawNum * 1000 : rawNum / 1000;
    return `${kw.toFixed(2)} kW`;
  }
  if (measurand === 'SoC') return `${rawNum}%`;
  if (measurand === 'Voltage') return `${rawNum} V`;
  if (measurand === 'Current.Import') return `${rawNum} A`;
  return unit ? `${rawNum} ${unit}` : String(rawNum);
}

function parseTelemetryFromLog(log: OcppLog): ParsedSummary {
  const obj = safeParseJson(log.payload);
  if (!obj) return { pills: [], samples: [] };

  const pills: string[] = [];
  const samples: ParsedSampleRow[] = [];

  const txInfo =
    typeof obj.transactionInfo === 'object' && obj.transactionInfo !== null
      ? (obj.transactionInfo as Record<string, unknown>)
      : null;

  const txId =
    obj.transactionId !== undefined
      ? String(obj.transactionId)
      : txInfo?.transactionId !== undefined
        ? String(txInfo.transactionId)
        : undefined;

  if (txId) pills.push(`tx #${txId}`);
  if (typeof obj.eventType === 'string') pills.push(obj.eventType);
  if (typeof obj.status === 'string') pills.push(obj.status);
  if (typeof obj.meterStart === 'number') pills.push(`start ${(obj.meterStart / 1000).toFixed(3)} kWh`);
  if (typeof obj.meterStop === 'number') pills.push(`stop ${(obj.meterStop / 1000).toFixed(3)} kWh`);
  if (typeof obj.totalCost === 'number') pills.push(`₹${obj.totalCost.toFixed(2)}`);

  const meterGroups: unknown[] = [];
  if (Array.isArray(obj.meterValue)) meterGroups.push(...obj.meterValue);
  if (Array.isArray(obj.transactionData)) meterGroups.push(...obj.transactionData);

  for (const group of meterGroups) {
    if (!group || typeof group !== 'object') continue;
    const g = group as Record<string, unknown>;
    const ts = typeof g.timestamp === 'string' ? g.timestamp : log.created_at;
    const sampled = Array.isArray(g.sampledValue) ? g.sampledValue : [];
    for (const item of sampled) {
      if (!item || typeof item !== 'object') continue;
      const sv = item as Record<string, unknown>;
      const measurand =
        typeof sv.measurand === 'string' ? sv.measurand : 'Energy.Active.Import.Register';
      const rawValue = sv.value !== undefined ? String(sv.value) : '';
      const uom =
        typeof sv.unitOfMeasure === 'object' && sv.unitOfMeasure !== null
          ? (sv.unitOfMeasure as Record<string, unknown>)
          : null;
      const unit =
        typeof uom?.unit === 'string'
          ? uom.unit
          : typeof sv.unit === 'string'
            ? sv.unit
            : measurand === 'Energy.Active.Import.Register'
              ? 'Wh'
              : measurand === 'Power.Active.Import'
                ? 'W'
                : '';
      const numVal = Number(rawValue);
      const normalized = Number.isFinite(numVal)
        ? normalizeSampleDisplay(measurand, numVal, unit)
        : rawValue;

      samples.push({
        timestamp: ts,
        measurand,
        rawValue,
        unit: unit || '—',
        normalized,
        context: typeof sv.context === 'string' ? sv.context : 'Sample.Periodic',
        location: typeof sv.location === 'string' ? sv.location : 'Outlet',
      });

      if (measurand === 'Energy.Active.Import.Register') pills.push(normalized);
      else if (measurand === 'Power.Active.Import') pills.push(normalized);
      else if (measurand === 'SoC') pills.push(`SoC ${normalized}`);
      else if (measurand === 'Voltage') pills.push(normalized);
      else if (measurand === 'Current.Import') pills.push(normalized);
    }
  }

  return { pills: Array.from(new Set(pills)).slice(0, 6), samples, transactionId: txId };
}

function matchesCategory(log: OcppLog, category: CategoryFilter): boolean {
  if (category === 'ALL') return true;
  const act = log.action.toLowerCase();
  if (category === 'ERRORS') {
    return log.message_type === 4 || log.message_type === 5 || act.includes('error');
  }
  if (category === 'METER_TX') {
    return (
      act.includes('meter') ||
      act.includes('transaction') ||
      act.includes('authorize') ||
      act.includes('costupdated') ||
      act.includes('periodic')
    );
  }
  if (category === 'STATUS_BOOT') {
    return act.includes('boot') || act.includes('status') || act.includes('heartbeat');
  }
  if (category === 'REMOTE') {
    return (
      act.includes('remote') ||
      act.includes('requeststart') ||
      act.includes('requeststop') ||
      act.includes('trigger') ||
      act.includes('changeconfiguration') ||
      act.includes('setvariables') ||
      act.includes('setdefaulttariff')
    );
  }
  return true;
}

export default function OcppInspectorPage({ selectedCpoId }: PageProps) {
  const [logs, setLogs] = useState<OcppLog[]>([]);
  const [chargers, setChargers] = useState<ChargerWithDetails[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // Filters
  const [chargePointId, setChargePointId] = useState<string>('ALL');
  const [ocppVersion, setOcppVersion] = useState<string>('ALL');
  const [direction, setDirection] = useState<string>('ALL');
  const [actionFilter, setActionFilter] = useState<string>('');
  const [category, setCategory] = useState<CategoryFilter>('ALL');
  const [hideHeartbeat, setHideHeartbeat] = useState<boolean>(true);
  const [liveStreaming, setLiveStreaming] = useState<boolean>(true);

  // Diagnostics action bar
  const [diagCpId, setDiagCpId] = useState<string>('');
  const [diagBusy, setDiagBusy] = useState<'meter' | 'interval' | null>(null);

  // Selected log for Sheet JSON viewer
  const [selectedLog, setSelectedLog] = useState<OcppLog | null>(null);
  const [copiedMode, setCopiedMode] = useState<'json' | 'wire' | null>(null);

  const loadChargers = useCallback(async () => {
    try {
      const list = await api.getChargers(selectedCpoId);
      setChargers(list);
      setDiagCpId((curr) => {
        if (curr && list.some((c) => c.charge_point_id === curr && c.is_online)) return curr;
        return list.find((c) => c.is_online)?.charge_point_id ?? '';
      });
    } catch {
      // ignore
    }
  }, [selectedCpoId]);

  const loadLogs = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      else setRefreshing(true);
      try {
        const list = await api.getOcppLogs({
          chargePointId: chargePointId !== 'ALL' ? chargePointId : undefined,
          ocppVersion: ocppVersion !== 'ALL' ? ocppVersion : undefined,
          direction: direction !== 'ALL' ? direction : undefined,
          action: actionFilter.trim() || undefined,
          hideHeartbeat,
          limit: 250,
        });
        setLogs(list);
      } catch (err) {
        if (!silent) {
          toast.error(err instanceof Error ? err.message : 'Failed to load OCPP logs');
        }
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [chargePointId, ocppVersion, direction, actionFilter, hideHeartbeat],
  );

  useEffect(() => {
    void loadChargers();
  }, [loadChargers]);

  useEffect(() => {
    void loadLogs(false);
  }, [loadLogs]);

  useSseEvent('charger_status', () => {
    void loadChargers();
  });

  const cpoChargePointIds = useMemo(() => {
    if (selectedCpoId === null) return null;
    return new Set(chargers.map((c) => c.charge_point_id));
  }, [chargers, selectedCpoId]);

  // Live SSE streaming of incoming/outgoing OCPP frames
  useSseEvent('ocpp_log', ({ log }) => {
    if (!liveStreaming) return;
    if (cpoChargePointIds && !cpoChargePointIds.has(log.charge_point_id)) return;
    if (chargePointId !== 'ALL' && log.charge_point_id !== chargePointId) return;
    if (ocppVersion !== 'ALL' && log.ocpp_version !== ocppVersion) return;
    if (direction !== 'ALL' && log.direction !== direction) return;
    if (hideHeartbeat && log.action.toLowerCase() === 'heartbeat') return;
    if (
      actionFilter.trim() &&
      !log.action.toLowerCase().includes(actionFilter.trim().toLowerCase())
    ) {
      return;
    }

    setLogs((prev) => {
      if (prev.some((existing) => existing.id === log.id)) return prev;
      return [log, ...prev].slice(0, 350);
    });
  });

  const visibleLogs = useMemo(() => {
    const base = cpoChargePointIds
      ? logs.filter((l) => cpoChargePointIds.has(l.charge_point_id))
      : logs;
    return base.filter((l) => matchesCategory(l, category));
  }, [logs, cpoChargePointIds, category]);

  const stats = useMemo(() => {
    const meterCount = logs.filter((l) => matchesCategory(l, 'METER_TX')).length;
    const errorCount = logs.filter((l) => matchesCategory(l, 'ERRORS')).length;
    return { total: logs.length, meterCount, errorCount };
  }, [logs]);

  const onlineChargers = useMemo(() => chargers.filter((c) => c.is_online === 1), [chargers]);

  // Correlated request/response pair for selectedLog
  const correlatedPair = useMemo(() => {
    if (!selectedLog) return null;
    const matches = logs.filter(
      (l) =>
        l.id !== selectedLog.id &&
        l.charge_point_id === selectedLog.charge_point_id &&
        l.message_id === selectedLog.message_id,
    );
    const counterpart = matches[0] ?? null;
    if (!counterpart) return null;
    const t1 = new Date(selectedLog.created_at).getTime();
    const t2 = new Date(counterpart.created_at).getTime();
    const latencyMs =
      Number.isFinite(t1) && Number.isFinite(t2) ? Math.abs(t2 - t1) : null;
    return { counterpart, latencyMs };
  }, [selectedLog, logs]);

  const selectedParsed = useMemo(
    () => (selectedLog ? parseTelemetryFromLog(selectedLog) : null),
    [selectedLog],
  );

  const handleCopy = async (mode: 'json' | 'wire') => {
    if (!selectedLog) return;
    const text =
      mode === 'wire' ? buildRawOcppWireFrame(selectedLog) : prettyJson(selectedLog.payload);
    try {
      await navigator.clipboard.writeText(text);
      setCopiedMode(mode);
      toast.success(mode === 'wire' ? 'OCPP wire frame copied' : 'JSON payload copied');
      window.setTimeout(() => setCopiedMode(null), 1800);
    } catch {
      toast.error('Clipboard copy failed');
    }
  };

  const handleTriggerMeter = async () => {
    if (!diagCpId) return;
    setDiagBusy('meter');
    try {
      const res = await api.triggerMeter(diagCpId);
      toast.success(`TriggerMessage(MeterValues) on ${diagCpId}: ${res.status}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'TriggerMessage failed');
    } finally {
      setDiagBusy(null);
    }
  };

  const handleSetFastInterval = async () => {
    if (!diagCpId) return;
    setDiagBusy('interval');
    try {
      const res = await api.setSampleInterval(diagCpId, 5);
      toast.success(`Sample interval -> 5s on ${diagCpId}: ${res.status}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Sample interval update failed');
    } finally {
      setDiagBusy(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">OCPP &amp; Telemetry Inspector</h1>
          <p className="text-xs text-muted-foreground">
            Real-time OCPP 1.6J / 2.0.1 / 2.1 wire frames, parsed MeterValues measurands, and
            request/response latency correlation.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant={liveStreaming ? 'default' : 'outline'}
            size="sm"
            onClick={() => setLiveStreaming((v) => !v)}
          >
            {liveStreaming ? (
              <>
                <Pause className="h-3.5 w-3.5" />
                Live Streaming
              </>
            ) : (
              <>
                <Play className="h-3.5 w-3.5" />
                Paused
              </>
            )}
          </Button>
          <Button variant="outline" size="sm" onClick={() => setLogs([])}>
            <Trash2 className="h-3.5 w-3.5" />
            Clear View
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void loadLogs(true)}
            disabled={refreshing}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            Reload
          </Button>
        </div>
      </div>

      {/* Live Diagnostics Bar + Category Tabs */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <Card className="lg:col-span-7">
          <CardContent className="p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'ALL', label: `All (${stats.total})` },
                  { id: 'METER_TX', label: `Meter & Tx (${stats.meterCount})` },
                  { id: 'STATUS_BOOT', label: 'Boot & Status' },
                  { id: 'REMOTE', label: 'Remote Cmds' },
                  { id: 'ERRORS', label: `Errors (${stats.errorCount})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setCategory(tab.id)}
                  className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                    category === tab.id
                      ? 'border-primary bg-primary/10 text-primary'
                      : 'border-border bg-background text-muted-foreground hover:bg-muted'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </CardContent>
        </Card>

        <Card className="lg:col-span-5">
          <CardContent className="p-4 flex flex-wrap items-center gap-2">
            <Gauge className="h-4 w-4 text-primary shrink-0" />
            <Select value={diagCpId} onValueChange={setDiagCpId} disabled={onlineChargers.length === 0}>
              <SelectTrigger className="h-8 flex-1 min-w-[140px] text-xs">
                <SelectValue
                  placeholder={onlineChargers.length ? 'Select online charger' : 'No online charger'}
                />
              </SelectTrigger>
              <SelectContent>
                {onlineChargers.map((c) => (
                  <SelectItem key={c.id} value={c.charge_point_id}>
                    {c.charge_point_id} ({formatOcppVersion(c.ocpp_version)})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button
              size="sm"
              variant="outline"
              className="h-8 text-xs"
              disabled={!diagCpId || diagBusy !== null}
              onClick={() => void handleTriggerMeter()}
            >
              {diagBusy === 'meter' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Zap className="h-3.5 w-3.5 text-amber-500" />
              )}
              Fetch MeterValues
            </Button>
            <Button
              size="sm"
              variant="secondary"
              className="h-8 text-xs"
              disabled={!diagCpId || diagBusy !== null}
              onClick={() => void handleSetFastInterval()}
              title="Send ChangeConfiguration(MeterValueSampleInterval=5) or SetVariables"
            >
              {diagBusy === 'interval' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Activity className="h-3.5 w-3.5" />
              )}
              5s Interval
            </Button>
          </CardContent>
        </Card>
      </div>

      {/* Filter Toolbar */}
      <Card>
        <CardContent className="p-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end">
            <div className="space-y-1.5">
              <Label>Charge Point ID</Label>
              <Select value={chargePointId} onValueChange={setChargePointId}>
                <SelectTrigger className="h-8 text-xs">
                  <SelectValue placeholder="All Chargers" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">All Charge Points</SelectItem>
                  {chargers.map((c) => (
                    <SelectItem key={c.id} value={c.charge_point_id}>
                      {c.charge_point_id} ({formatOcppVersion(c.ocpp_version)})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label>OCPP Version</Label>
              <Select value={ocppVersion} onValueChange={setOcppVersion}>
                <SelectTrigger className="h-8 text-xs">
                  <SelectValue placeholder="All Versions" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">All Versions</SelectItem>
                  <SelectItem value="1.6">OCPP 1.6J</SelectItem>
                  <SelectItem value="2.0.1">OCPP 2.0.1</SelectItem>
                  <SelectItem value="2.1">OCPP 2.1</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label>Direction</Label>
              <Select value={direction} onValueChange={setDirection}>
                <SelectTrigger className="h-8 text-xs">
                  <SelectValue placeholder="All Directions" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">IN &amp; OUT</SelectItem>
                  <SelectItem value="IN">IN (Charger → CSMS)</SelectItem>
                  <SelectItem value="OUT">OUT (CSMS → Charger)</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="action-filter">Action Filter</Label>
              <div className="relative">
                <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-2.5 top-2" />
                <Input
                  id="action-filter"
                  value={actionFilter}
                  onChange={(e) => setActionFilter(e.target.value)}
                  placeholder="BootNotification, Meter..."
                  className="pl-8 h-8 text-xs"
                />
              </div>
            </div>

            <div className="flex items-center justify-between rounded-md border px-3 h-8">
              <Label htmlFor="hide-hb" className="cursor-pointer">
                Hide Heartbeat
              </Label>
              <Switch
                id="hide-hb"
                checked={hideHeartbeat}
                onCheckedChange={setHideHeartbeat}
              />
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Console Table */}
      <Card>
        <CardHeader className="pb-2 flex flex-row items-center justify-between">
          <div>
            <CardTitle className="flex items-center gap-2">
              <Terminal className="h-4 w-4 text-primary" />
              OCPP Wire Frame Log
            </CardTitle>
            <CardDescription>
              Click any frame row to inspect parsed measurands, request/response correlation, and raw
              OCPP-J JSON.
            </CardDescription>
          </div>
          <Badge variant="outline" className="font-mono text-[11px]">
            {visibleLogs.length} frames
          </Badge>
        </CardHeader>

        <CardContent>
          {loading ? (
            <div className="flex h-48 items-center justify-center text-muted-foreground gap-2">
              <Loader2 className="h-5 w-5 animate-spin text-primary" />
              <span className="text-xs">Loading OCPP frames...</span>
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-24">Time</TableHead>
                  <TableHead className="w-20">Dir</TableHead>
                  <TableHead className="w-28">Charger</TableHead>
                  <TableHead className="w-16">Ver</TableHead>
                  <TableHead className="w-32">Frame Type</TableHead>
                  <TableHead className="w-40">Action</TableHead>
                  <TableHead>Parsed Telemetry &amp; Payload</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {visibleLogs.length === 0 ? (
                  <TableRow>
                    <TableCell
                      colSpan={7}
                      className="text-center py-12 text-xs text-muted-foreground"
                    >
                      No OCPP frames captured matching current filters. Connect a charger to see
                      live wire traffic.
                    </TableCell>
                  </TableRow>
                ) : (
                  visibleLogs.map((log) => {
                    const isIn = log.direction === 'IN';
                    const isError = log.message_type === 4 || log.message_type === 5;
                    const isSend = log.message_type === 6;
                    const summary = parseTelemetryFromLog(log);
                    return (
                      <TableRow
                        key={log.id}
                        className="cursor-pointer font-mono text-xs"
                        onClick={() => setSelectedLog(log)}
                      >
                        <TableCell
                          className="text-[11px] text-muted-foreground tabular-nums"
                          title={formatDateTime(log.created_at)}
                        >
                          {formatTimeOnly(log.created_at)}
                        </TableCell>
                        <TableCell>
                          {isIn ? (
                            <Badge variant="info" className="text-[10px] gap-0.5 px-1.5">
                              <ArrowDownLeft className="h-3 w-3" />
                              IN
                            </Badge>
                          ) : (
                            <Badge variant="warning" className="text-[10px] gap-0.5 px-1.5">
                              <ArrowUpRight className="h-3 w-3" />
                              OUT
                            </Badge>
                          )}
                        </TableCell>
                        <TableCell className="font-semibold text-[11px]">
                          {log.charge_point_id}
                        </TableCell>
                        <TableCell>
                          <Badge variant="outline" className="text-[10px]">
                            {formatOcppVersion(log.ocpp_version)}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          <Badge
                            variant={
                              isError ? 'destructive' : isSend ? 'success' : 'secondary'
                            }
                            className="text-[10px]"
                          >
                            {MESSAGE_TYPE_LABELS[log.message_type] ?? `TYPE [${log.message_type}]`}
                          </Badge>
                        </TableCell>
                        <TableCell className="font-semibold text-foreground">
                          {log.action || '—'}
                        </TableCell>
                        <TableCell className="max-w-lg">
                          {summary.pills.length > 0 && (
                            <div className="flex flex-wrap gap-1 mb-1">
                              {summary.pills.map((pill) => (
                                <Badge
                                  key={pill}
                                  variant="secondary"
                                  className="text-[10px] px-1.5 py-0 font-mono"
                                >
                                  {pill}
                                </Badge>
                              ))}
                            </div>
                          )}
                          <div className="truncate text-[11px] text-muted-foreground">
                            {log.payload}
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })
                )}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {/* Slide-over Detailed Sheet Inspector */}
      <Sheet
        open={selectedLog !== null}
        onOpenChange={(open) => {
          if (!open) setSelectedLog(null);
        }}
      >
        <SheetContent side="right" className="sm:max-w-2xl flex flex-col gap-4 overflow-y-auto">
          {selectedLog && (
            <>
              <SheetHeader>
                <div className="flex flex-wrap items-center gap-2 pr-6">
                  <Badge variant={selectedLog.direction === 'IN' ? 'info' : 'warning'}>
                    {selectedLog.direction}
                  </Badge>
                  <Badge variant="outline" className="font-mono">
                    {formatOcppVersion(selectedLog.ocpp_version)}
                  </Badge>
                  <Badge variant="secondary" className="font-mono">
                    {MESSAGE_TYPE_LABELS[selectedLog.message_type] ??
                      `TYPE [${selectedLog.message_type}]`}
                  </Badge>
                  {selectedParsed?.transactionId && (
                    <Badge variant="info" className="font-mono">
                      tx #{selectedParsed.transactionId}
                    </Badge>
                  )}
                  {correlatedPair?.latencyMs !== null && correlatedPair?.latencyMs !== undefined && (
                    <Badge variant="outline" className="font-mono gap-1">
                      <ArrowLeftRight className="h-3 w-3" />
                      {correlatedPair.latencyMs} ms RTT
                    </Badge>
                  )}
                </div>
                <SheetTitle className="font-mono text-base pt-1">
                  {selectedLog.action || 'OCPP Response Frame'}
                </SheetTitle>
                <SheetDescription className="font-mono text-xs">
                  {selectedLog.charge_point_id} · Msg ID: {selectedLog.message_id} ·{' '}
                  {formatDateTime(selectedLog.created_at)}
                </SheetDescription>
              </SheetHeader>

              {/* Parsed Measurands Table (when MeterValues / TransactionData exists) */}
              {selectedParsed && selectedParsed.samples.length > 0 && (
                <div className="rounded-lg border p-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold">
                      Parsed Telemetry Measurands ({selectedParsed.samples.length})
                    </span>
                    <span className="text-[11px] text-muted-foreground font-mono">
                      Raw → CSMS Normalized
                    </span>
                  </div>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="text-[11px]">Measurand</TableHead>
                        <TableHead className="text-[11px]">Raw</TableHead>
                        <TableHead className="text-[11px]">Normalized</TableHead>
                        <TableHead className="text-[11px]">Context / Loc</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {selectedParsed.samples.map((s, idx) => (
                        <TableRow key={`${s.measurand}-${idx}`} className="font-mono text-[11px]">
                          <TableCell className="font-medium">{s.measurand}</TableCell>
                          <TableCell className="text-muted-foreground">
                            {s.rawValue} {s.unit}
                          </TableCell>
                          <TableCell className="font-semibold text-primary">
                            {s.normalized}
                          </TableCell>
                          <TableCell className="text-muted-foreground">
                            {s.context} · {s.location}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}

              {/* Payload / Wire Frame / Correlated Pair Tabs */}
              <Tabs defaultValue="payload" className="flex-1 flex flex-col min-h-0">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <TabsList>
                    <TabsTrigger value="payload">Payload JSON</TabsTrigger>
                    <TabsTrigger value="wire">OCPP-J Wire Frame</TabsTrigger>
                    {correlatedPair && (
                      <TabsTrigger value="pair">
                        Matched {correlatedPair.counterpart.direction} Frame
                      </TabsTrigger>
                    )}
                  </TabsList>

                  <div className="flex items-center gap-1.5">
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-7 text-xs"
                      onClick={() => void handleCopy('json')}
                    >
                      {copiedMode === 'json' ? (
                        <Check className="h-3.5 w-3.5 text-emerald-500" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      Copy Payload
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-7 text-xs"
                      onClick={() => void handleCopy('wire')}
                    >
                      {copiedMode === 'wire' ? (
                        <Check className="h-3.5 w-3.5 text-emerald-500" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      Copy Wire
                    </Button>
                  </div>
                </div>

                <TabsContent value="payload" className="flex-1 mt-3">
                  <div className="max-h-[420px] overflow-auto rounded-lg border bg-zinc-950 text-zinc-100 p-4 font-mono text-xs leading-relaxed">
                    <pre className="whitespace-pre-wrap break-words">
                      {prettyJson(selectedLog.payload)}
                    </pre>
                  </div>
                </TabsContent>

                <TabsContent value="wire" className="flex-1 mt-3">
                  <div className="max-h-[420px] overflow-auto rounded-lg border bg-zinc-950 text-zinc-100 p-4 font-mono text-xs leading-relaxed">
                    <pre className="whitespace-pre-wrap break-words">
                      {buildRawOcppWireFrame(selectedLog)}
                    </pre>
                  </div>
                </TabsContent>

                {correlatedPair && (
                  <TabsContent value="pair" className="flex-1 mt-3 space-y-2">
                    <div className="text-xs text-muted-foreground font-mono">
                      {correlatedPair.counterpart.direction} ·{' '}
                      {MESSAGE_TYPE_LABELS[correlatedPair.counterpart.message_type]} ·{' '}
                      {formatDateTime(correlatedPair.counterpart.created_at)}
                    </div>
                    <div className="max-h-[380px] overflow-auto rounded-lg border bg-zinc-950 text-zinc-100 p-4 font-mono text-xs leading-relaxed">
                      <pre className="whitespace-pre-wrap break-words">
                        {buildRawOcppWireFrame(correlatedPair.counterpart)}
                      </pre>
                    </div>
                  </TabsContent>
                )}
              </Tabs>
            </>
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}
