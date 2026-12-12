import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Check,
  Copy,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  Search,
  Terminal,
  Trash2,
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

const MESSAGE_TYPE_LABELS: Record<number, string> = {
  2: 'CALL [2]',
  3: 'CALLRESULT [3]',
  4: 'CALLERROR [4]',
  5: 'CALLRESULTERROR [5]',
  6: 'SEND [6]',
};

function formatOcppVersion(ver: string): string {
  return ver === '1.6' ? '1.6J' : ver;
}

function prettyJson(raw: string): string {
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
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
  const [hideHeartbeat, setHideHeartbeat] = useState<boolean>(true);
  const [liveStreaming, setLiveStreaming] = useState<boolean>(true);

  // Selected log for Sheet JSON viewer
  const [selectedLog, setSelectedLog] = useState<OcppLog | null>(null);
  const [copied, setCopied] = useState(false);

  const loadChargers = useCallback(async () => {
    try {
      const list = await api.getChargers(selectedCpoId);
      setChargers(list);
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
          limit: 200,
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
      return [log, ...prev].slice(0, 300);
    });
  });

  const visibleLogs = useMemo(() => {
    if (!cpoChargePointIds) return logs;
    return logs.filter((l) => cpoChargePointIds.has(l.charge_point_id));
  }, [logs, cpoChargePointIds]);

  const handleCopyPayload = async () => {
    if (!selectedLog) return;
    try {
      await navigator.clipboard.writeText(prettyJson(selectedLog.payload));
      setCopied(true);
      toast.success('JSON payload copied to clipboard');
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      toast.error('Clipboard copy failed');
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">OCPP Live Inspector</h1>
          <p className="text-xs text-muted-foreground">
            Real-time WebSocket JSON frame console across OCPP 1.6J, 2.0.1, and 2.1 (including SEND
            [6] frames).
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
              Click any frame row to inspect the formatted JSON payload in the slide-over viewer.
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
                  <TableHead className="w-32">Charge Point</TableHead>
                  <TableHead className="w-20">Ver</TableHead>
                  <TableHead className="w-32">Frame Type</TableHead>
                  <TableHead className="w-44">Action</TableHead>
                  <TableHead>Payload Preview</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {visibleLogs.length === 0 ? (
                  <TableRow>
                    <TableCell
                      colSpan={7}
                      className="text-center py-12 text-xs text-muted-foreground"
                    >
                      No OCPP frames captured matching current filters. Connect an OCPPLab simulator
                      to see live wire traffic.
                    </TableCell>
                  </TableRow>
                ) : (
                  visibleLogs.map((log) => {
                    const isIn = log.direction === 'IN';
                    const isError = log.message_type === 4 || log.message_type === 5;
                    const isSend = log.message_type === 6;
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
                        <TableCell className="max-w-md truncate text-[11px] text-muted-foreground">
                          {log.payload}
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

      {/* Slide-over Sheet JSON Viewer */}
      <Sheet
        open={selectedLog !== null}
        onOpenChange={(open) => {
          if (!open) setSelectedLog(null);
        }}
      >
        <SheetContent side="right" className="sm:max-w-xl flex flex-col gap-4">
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
                </div>
                <SheetTitle className="font-mono text-base pt-1">
                  {selectedLog.action || 'OCPP Response Frame'}
                </SheetTitle>
                <SheetDescription className="font-mono text-xs">
                  {selectedLog.charge_point_id} · Msg ID: {selectedLog.message_id} ·{' '}
                  {formatDateTime(selectedLog.created_at)}
                </SheetDescription>
              </SheetHeader>

              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-muted-foreground">
                  Formatted JSON Payload
                </span>
                <Button variant="outline" size="sm" className="h-7 text-xs" onClick={handleCopyPayload}>
                  {copied ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
                  {copied ? 'Copied' : 'Copy JSON'}
                </Button>
              </div>

              <div className="flex-1 overflow-auto rounded-lg border bg-zinc-950 text-zinc-100 p-4 font-mono text-xs leading-relaxed">
                <pre className="whitespace-pre-wrap break-words">
                  {prettyJson(selectedLog.payload)}
                </pre>
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}
