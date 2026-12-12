import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Building2,
  Loader2,
  MapPin,
  Play,
  Plus,
  RefreshCw,
  Search,
  Square,
  Zap,
} from 'lucide-react';
import { toast } from 'sonner';
import { api } from '@/lib/api';
import { formatDateTime, formatINR } from '@/lib/utils';
import { useSseEvent } from '@/hooks/useSse';
import type {
  ChargerWithDetails,
  Connector,
  CpoTenant,
  EvUser,
  OcppVersion,
  PageProps,
  StationWithDetails,
  TariffWithCpo,
} from '@/types';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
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
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';

function ocppLabel(version: OcppVersion | string): string {
  return version === '1.6' ? '1.6J' : version;
}

function connectorBadgeVariant(
  status: string,
): 'success' | 'warning' | 'info' | 'destructive' | 'secondary' {
  switch (status) {
    case 'Available':
      return 'success';
    case 'Preparing':
    case 'Finishing':
      return 'warning';
    case 'Charging':
    case 'Occupied':
    case 'SuspendedEV':
    case 'SuspendedEVSE':
      return 'info';
    case 'Faulted':
      return 'destructive';
    default:
      return 'secondary';
  }
}

function isChargingConnector(status: string): boolean {
  return ['Charging', 'Occupied', 'SuspendedEV', 'SuspendedEVSE'].includes(status);
}

export default function StationsPage({ selectedCpoId }: PageProps) {
  const [stations, setStations] = useState<StationWithDetails[]>([]);
  const [chargers, setChargers] = useState<ChargerWithDetails[]>([]);
  const [tenants, setTenants] = useState<CpoTenant[]>([]);
  const [tariffs, setTariffs] = useState<TariffWithCpo[]>([]);
  const [users, setUsers] = useState<EvUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // Filters
  const [search, setSearch] = useState('');
  const [versionFilter, setVersionFilter] = useState<string>('ALL');
  const [selectedStationId, setSelectedStationId] = useState<number | null>(null);

  // Add Station Dialog
  const [stationDialogOpen, setStationDialogOpen] = useState(false);
  const [stationSubmitting, setStationSubmitting] = useState(false);
  const [stationForm, setStationForm] = useState({
    cpo_id: '',
    name: '',
    address: '',
    city: 'Kolkata',
    state: 'West Bengal',
  });

  // Register Charger Dialog
  const [chargerDialogOpen, setChargerDialogOpen] = useState(false);
  const [chargerSubmitting, setChargerSubmitting] = useState(false);
  const [chargerForm, setChargerForm] = useState({
    charge_point_id: '',
    station_id: '',
    ocpp_version: '2.0.1' as OcppVersion,
    charger_type: 'DC_FAST' as 'AC' | 'DC_FAST',
    max_power_kw: '60',
    vendor: 'Delta Electronics',
    model: 'DC Wallbox 60kW',
    connectors_count: '2',
    connector_type: 'CCS2',
    tariff_id: 'NONE',
  });

  // Remote Start Dialog
  const [remoteStartTarget, setRemoteStartTarget] = useState<{
    charger: ChargerWithDetails;
    connector: Connector;
  } | null>(null);
  const [selectedIdTag, setSelectedIdTag] = useState('');
  const [customIdTag, setCustomIdTag] = useState('');
  const [remoteStarting, setRemoteStarting] = useState(false);
  const [stoppingConnectorKey, setStoppingConnectorKey] = useState<string | null>(null);

  const loadAll = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      else setRefreshing(true);
      try {
        const [stList, chList, tnList, tfList, usList] = await Promise.all([
          api.getStations(selectedCpoId),
          api.getChargers(selectedCpoId),
          api.getTenants(),
          api.getTariffs(selectedCpoId),
          api.getUsers(),
        ]);
        setStations(stList);
        setChargers(chList);
        setTenants(tnList);
        setTariffs(tfList);
        setUsers(usList);
      } catch (err) {
        if (!silent) {
          toast.error(err instanceof Error ? err.message : 'Failed to load stations & chargers');
        }
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [selectedCpoId],
  );

  useEffect(() => {
    setSelectedStationId(null);
    void loadAll(false);
  }, [loadAll]);

  const chargersRef = useRef<ChargerWithDetails[]>([]);
  chargersRef.current = chargers;

  // Live SSE updates for charger & connector status
  useSseEvent('charger_status', (evt) => {
    if (selectedCpoId !== null && evt.cpo_id !== selectedCpoId) return;
    const existing = chargersRef.current.find(
      (c) => c.charge_point_id === evt.charge_point_id || c.id === evt.charger_id,
    );

    if (!existing) {
      void loadAll(true);
      return;
    }

    const becameAccepted =
      existing.boot_status !== evt.boot_status && evt.boot_status === 'Accepted';

    setChargers((prev) =>
      prev.map((c) =>
        c.charge_point_id === evt.charge_point_id || c.id === evt.charger_id
          ? {
              ...c,
              ocpp_version: evt.ocpp_version,
              is_online: evt.is_online ? 1 : 0,
              last_heartbeat_at: evt.last_heartbeat_at,
              boot_status: evt.boot_status,
            }
          : c,
      ),
    );

    if (becameAccepted || existing.is_online !== (evt.is_online ? 1 : 0)) {
      void loadAll(true);
    }
  });

  useSseEvent('connector_status', (evt) => {
    if (selectedCpoId !== null && evt.cpo_id !== selectedCpoId) return;
    const targetCharger = chargersRef.current.find(
      (c) => c.id === evt.charger_id || c.charge_point_id === evt.charge_point_id,
    );

    if (!targetCharger) {
      void loadAll(true);
      return;
    }

    setChargers((prev) =>
      prev.map((c) => {
        if (c.id !== evt.charger_id && c.charge_point_id !== evt.charge_point_id) return c;
        const matchIdx = c.connectors.findIndex(
          (conn) =>
            conn.id === evt.connector_id ||
            (conn.evse_id === evt.evse_id && conn.connector_number === evt.connector_number),
        );

        if (matchIdx === -1) {
          const newConn: Connector = {
            id: evt.connector_id,
            charger_id: evt.charger_id,
            evse_id: evt.evse_id,
            connector_number: evt.connector_number,
            connector_type: c.charger_type === 'DC_FAST' ? 'CCS2' : 'Type2',
            max_power_kw: c.max_power_kw,
            status: evt.status,
            error_code: evt.error_code,
            updated_at: evt.updated_at,
          };
          return {
            ...c,
            is_online: 1,
            connectors: [...c.connectors, newConn].sort(
              (a, b) => a.evse_id - b.evse_id || a.connector_number - b.connector_number,
            ),
          };
        }

        return {
          ...c,
          is_online: 1,
          connectors: c.connectors.map((conn, idx) =>
            idx === matchIdx
              ? {
                  ...conn,
                  status: evt.status,
                  error_code: evt.error_code,
                  updated_at: evt.updated_at,
                }
              : conn,
          ),
        };
      }),
    );
  });

  const openAddStation = () => {
    const defaultCpo = selectedCpoId ?? tenants[0]?.id;
    setStationForm({
      cpo_id: defaultCpo ? String(defaultCpo) : '',
      name: '',
      address: '',
      city: 'Kolkata',
      state: 'West Bengal',
    });
    setStationDialogOpen(true);
  };

  const handleCreateStation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!stationForm.cpo_id || !stationForm.name.trim()) {
      toast.error('Please select a CPO and enter a station name');
      return;
    }
    setStationSubmitting(true);
    try {
      await api.createStation({
        cpo_id: Number(stationForm.cpo_id),
        name: stationForm.name.trim(),
        address: stationForm.address.trim() || 'Sector V, Salt Lake',
        city: stationForm.city.trim() || 'Kolkata',
        state: stationForm.state.trim() || 'West Bengal',
      });
      toast.success(`Station "${stationForm.name.trim()}" created`);
      setStationDialogOpen(false);
      await loadAll(true);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to create station');
    } finally {
      setStationSubmitting(false);
    }
  };

  const openRegisterCharger = () => {
    const defaultStation = selectedStationId ?? stations[0]?.id;
    const defaultTariff = tariffs[0]?.id;
    setChargerForm({
      charge_point_id: '',
      station_id: defaultStation ? String(defaultStation) : '',
      ocpp_version: '2.0.1',
      charger_type: 'DC_FAST',
      max_power_kw: '60',
      vendor: 'Delta Electronics',
      model: 'DC Wallbox 60kW',
      connectors_count: '2',
      connector_type: 'CCS2',
      tariff_id: defaultTariff ? String(defaultTariff) : 'NONE',
    });
    setChargerDialogOpen(true);
  };

  const handleCreateCharger = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!chargerForm.charge_point_id.trim() || !chargerForm.station_id) {
      toast.error('Charge Point ID and Station are required');
      return;
    }
    const station = stations.find((s) => s.id === Number(chargerForm.station_id));
    setChargerSubmitting(true);
    try {
      await api.createCharger({
        charge_point_id: chargerForm.charge_point_id.trim(),
        station_id: Number(chargerForm.station_id),
        cpo_id: station?.cpo_id,
        tariff_id: chargerForm.tariff_id !== 'NONE' ? Number(chargerForm.tariff_id) : null,
        ocpp_version: chargerForm.ocpp_version,
        charger_type: chargerForm.charger_type,
        max_power_kw: Number(chargerForm.max_power_kw) || 22,
        vendor: chargerForm.vendor.trim() || 'Generic',
        model: chargerForm.model.trim() || 'OCPP EVSE',
        connectors_count: Math.max(1, Number(chargerForm.connectors_count) || 1),
        connector_type: chargerForm.connector_type.trim() || 'Type2',
      });
      toast.success(`Charger ${chargerForm.charge_point_id.trim()} registered`);
      setChargerDialogOpen(false);
      await loadAll(true);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to register charger');
    } finally {
      setChargerSubmitting(false);
    }
  };

  const openRemoteStart = (charger: ChargerWithDetails, connector: Connector) => {
    const firstActiveUser = users.find((u) => !u.is_blocked);
    setRemoteStartTarget({ charger, connector });
    setSelectedIdTag(firstActiveUser?.id_tag ?? '');
    setCustomIdTag('');
  };

  const handleRemoteStart = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!remoteStartTarget) return;
    const idTag = (customIdTag.trim() || selectedIdTag).trim();
    if (!idTag) {
      toast.error('Please pick an EV User or enter an idTag');
      return;
    }
    setRemoteStarting(true);
    try {
      await api.remoteStart(remoteStartTarget.charger.charge_point_id, {
        connectorNumber: remoteStartTarget.connector.connector_number,
        evseId: remoteStartTarget.connector.evse_id,
        idTag,
      });
      toast.success(
        `Remote start sent to ${remoteStartTarget.charger.charge_point_id} (Connector #${remoteStartTarget.connector.connector_number}) for ${idTag}`,
      );
      setRemoteStartTarget(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Remote start failed');
    } finally {
      setRemoteStarting(false);
    }
  };

  const handleRemoteStop = async (charger: ChargerWithDetails, connector: Connector) => {
    const key = `${charger.charge_point_id}-${connector.id}`;
    setStoppingConnectorKey(key);
    try {
      await api.remoteStop(charger.charge_point_id, {});
      toast.success(
        `Remote stop sent to ${charger.charge_point_id} (Connector #${connector.connector_number})`,
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Remote stop failed');
    } finally {
      setStoppingConnectorKey(null);
    }
  };

  const filteredChargers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return chargers.filter((c) => {
      if (selectedStationId !== null && c.station_id !== selectedStationId) return false;
      if (versionFilter !== 'ALL' && c.ocpp_version !== versionFilter) return false;
      if (!q) return true;
      return (
        c.charge_point_id.toLowerCase().includes(q) ||
        c.station_name.toLowerCase().includes(q) ||
        c.cpo_name.toLowerCase().includes(q) ||
        c.vendor.toLowerCase().includes(q)
      );
    });
  }, [chargers, search, versionFilter, selectedStationId]);

  if (loading && stations.length === 0 && chargers.length === 0) {
    return (
      <div className="flex h-64 items-center justify-center text-muted-foreground gap-2">
        <Loader2 className="h-5 w-5 animate-spin text-primary" />
        <span className="text-sm">Loading stations and charge points...</span>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Stations &amp; Chargers</h1>
          <p className="text-xs text-muted-foreground">
            Manage multi-tenant charging hubs, OCPP charge points, and remote connector controls.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => void loadAll(true)}
            disabled={refreshing}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
          <Button variant="outline" size="sm" onClick={openAddStation}>
            <Building2 className="h-3.5 w-3.5" />
            Add Station
          </Button>
          <Button size="sm" onClick={openRegisterCharger}>
            <Plus className="h-3.5 w-3.5" />
            Register Charger
          </Button>
        </div>
      </div>

      {/* Station Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {stations.map((station) => {
          const isSelected = selectedStationId === station.id;
          return (
            <Card
              key={station.id}
              onClick={() => setSelectedStationId(isSelected ? null : station.id)}
              className={`cursor-pointer transition-all hover:border-primary/50 ${
                isSelected ? 'border-primary ring-1 ring-primary/30 bg-primary/[0.02]' : ''
              }`}
            >
              <CardHeader className="pb-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="space-y-1">
                    <CardTitle className="text-sm">{station.name}</CardTitle>
                    <CardDescription className="flex items-center gap-1">
                      <MapPin className="h-3 w-3 shrink-0" />
                      <span className="truncate">
                        {station.address}, {station.city}
                      </span>
                    </CardDescription>
                  </div>
                  <Badge variant="outline" className="shrink-0 text-[11px]">
                    {station.cpo_code}
                  </Badge>
                </div>
              </CardHeader>
              <CardContent className="flex items-center justify-between pt-2 text-xs">
                <span className="text-muted-foreground truncate">{station.cpo_name}</span>
                <div className="flex items-center gap-2 shrink-0">
                  <Badge variant={station.online_charger_count > 0 ? 'success' : 'secondary'}>
                    {station.online_charger_count}/{station.charger_count} Online
                  </Badge>
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>

      {/* Chargers Table */}
      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
            <div>
              <CardTitle className="flex items-center gap-2">
                <Zap className="h-4 w-4 text-primary" />
                Registered Charge Points
                {selectedStationId !== null && (
                  <Badge
                    variant="secondary"
                    className="cursor-pointer"
                    onClick={() => setSelectedStationId(null)}
                  >
                    Filtered by station ×
                  </Badge>
                )}
              </CardTitle>
              <CardDescription>
                Click Remote Start on any Available/Preparing connector or Remote Stop during charging.
              </CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative w-56">
                <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-2.5 top-2.5" />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search chargePointId, station..."
                  className="pl-8 h-8 text-xs"
                />
              </div>
              <Select value={versionFilter} onValueChange={setVersionFilter}>
                <SelectTrigger className="w-32 h-8 text-xs">
                  <SelectValue placeholder="OCPP Version" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">All Versions</SelectItem>
                  <SelectItem value="1.6">OCPP 1.6J</SelectItem>
                  <SelectItem value="2.0.1">OCPP 2.0.1</SelectItem>
                  <SelectItem value="2.1">OCPP 2.1</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
        </CardHeader>

        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Charge Point</TableHead>
                <TableHead>CPO / Station</TableHead>
                <TableHead>Protocol &amp; Spec</TableHead>
                <TableHead>Tariff</TableHead>
                <TableHead>Connectors &amp; Remote Control</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredChargers.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={5} className="text-center py-8 text-xs text-muted-foreground">
                    No charge points match the current filters.
                  </TableCell>
                </TableRow>
              ) : (
                filteredChargers.map((charger) => {
                  const isOnline = Boolean(charger.is_online);
                  return (
                    <TableRow key={charger.id}>
                      <TableCell className="align-top">
                        <div className="flex items-center gap-2">
                          <span
                            className={`h-2.5 w-2.5 rounded-full shrink-0 ${
                              isOnline
                                ? 'bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.7)]'
                                : 'bg-slate-400 dark:bg-slate-600'
                            }`}
                            title={isOnline ? 'Online' : 'Offline'}
                          />
                          <div>
                            <div className="font-mono font-semibold text-xs">
                              {charger.charge_point_id}
                            </div>
                            <div className="text-[11px] text-muted-foreground">
                              {charger.vendor} · {charger.model}
                            </div>
                            <div className="text-[10px] text-muted-foreground mt-0.5">
                              {isOnline
                                ? `Heartbeat: ${formatDateTime(charger.last_heartbeat_at)}`
                                : 'Offline'}
                            </div>
                          </div>
                        </div>
                      </TableCell>

                      <TableCell className="align-top">
                        <div className="space-y-1">
                          <Badge variant="outline" className="text-[10px]">
                            {charger.cpo_name}
                          </Badge>
                          <div className="text-xs text-muted-foreground">
                            {charger.station_name}
                          </div>
                        </div>
                      </TableCell>

                      <TableCell className="align-top">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge variant="info" className="font-mono text-[11px]">
                            {ocppLabel(charger.ocpp_version)}
                          </Badge>
                          <Badge variant="secondary" className="text-[11px]">
                            {charger.charger_type === 'DC_FAST' ? 'DC Fast' : 'AC'}{' '}
                            {charger.max_power_kw} kW
                          </Badge>
                        </div>
                      </TableCell>

                      <TableCell className="align-top text-xs">
                        {charger.tariff_name ? (
                          <span className="font-medium">{charger.tariff_name}</span>
                        ) : (
                          <span className="text-muted-foreground italic">Default / None</span>
                        )}
                      </TableCell>

                      <TableCell className="align-top">
                        <div className="space-y-1.5">
                          {charger.connectors.length === 0 ? (
                            <span className="text-xs text-muted-foreground">No connectors</span>
                          ) : (
                            charger.connectors.map((conn) => {
                              const charging = isChargingConnector(conn.status);
                              const canStart =
                                isOnline &&
                                ['Available', 'Preparing'].includes(conn.status);
                              const canStop = isOnline && charging;
                              const stopKey = `${charger.charge_point_id}-${conn.id}`;

                              return (
                                <div
                                  key={conn.id}
                                  className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-muted/20 px-2.5 py-1.5"
                                >
                                  <div className="flex items-center gap-2 text-xs">
                                    <span className="font-mono text-[11px] font-medium">
                                      #{conn.connector_number}
                                      {charger.ocpp_version !== '1.6'
                                        ? ` (EVSE ${conn.evse_id})`
                                        : ''}
                                    </span>
                                    <span className="text-[11px] text-muted-foreground">
                                      {conn.connector_type}
                                    </span>
                                    <Badge
                                      variant={connectorBadgeVariant(conn.status)}
                                      className="text-[10px]"
                                    >
                                      {conn.status}
                                    </Badge>
                                  </div>

                                  <div className="flex items-center gap-1.5">
                                    {canStop ? (
                                      <Button
                                        variant="destructive"
                                        size="sm"
                                        className="h-6 px-2 text-[11px]"
                                        disabled={stoppingConnectorKey === stopKey}
                                        onClick={() => void handleRemoteStop(charger, conn)}
                                      >
                                        {stoppingConnectorKey === stopKey ? (
                                          <Loader2 className="h-3 w-3 animate-spin" />
                                        ) : (
                                          <Square className="h-3 w-3" />
                                        )}
                                        Remote Stop
                                      </Button>
                                    ) : (
                                      <Button
                                        variant="outline"
                                        size="sm"
                                        className="h-6 px-2 text-[11px]"
                                        disabled={!canStart}
                                        title={
                                          !isOnline
                                            ? 'Charger must be online via OCPP WebSocket'
                                            : `Connector is ${conn.status}`
                                        }
                                        onClick={() => openRemoteStart(charger, conn)}
                                      >
                                        <Play className="h-3 w-3" />
                                        Remote Start
                                      </Button>
                                    )}
                                  </div>
                                </div>
                              );
                            })
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {/* Add Station Dialog */}
      <Dialog open={stationDialogOpen} onOpenChange={setStationDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add Charging Station</DialogTitle>
            <DialogDescription>
              Create a physical charging hub assigned to a CPO tenant.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreateStation} className="space-y-4">
            <div className="space-y-1.5">
              <Label>CPO Tenant</Label>
              <Select
                value={stationForm.cpo_id}
                onValueChange={(v) => setStationForm((p) => ({ ...p, cpo_id: v }))}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Select CPO tenant" />
                </SelectTrigger>
                <SelectContent>
                  {tenants.map((t) => (
                    <SelectItem key={t.id} value={String(t.id)}>
                      {t.name} ({t.code})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="st-name">Station Name</Label>
              <Input
                id="st-name"
                required
                placeholder="e.g., Howrah Maidan Fast Hub"
                value={stationForm.name}
                onChange={(e) => setStationForm((p) => ({ ...p, name: e.target.value }))}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="st-addr">Street Address</Label>
              <Input
                id="st-addr"
                placeholder="Plot 12, IT Park Road"
                value={stationForm.address}
                onChange={(e) => setStationForm((p) => ({ ...p, address: e.target.value }))}
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="st-city">City</Label>
                <Input
                  id="st-city"
                  value={stationForm.city}
                  onChange={(e) => setStationForm((p) => ({ ...p, city: e.target.value }))}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="st-state">State</Label>
                <Input
                  id="st-state"
                  value={stationForm.state}
                  onChange={(e) => setStationForm((p) => ({ ...p, state: e.target.value }))}
                />
              </div>
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setStationDialogOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={stationSubmitting}>
                {stationSubmitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Create Station
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Register Charger Dialog */}
      <Dialog open={chargerDialogOpen} onOpenChange={setChargerDialogOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Register Charge Point</DialogTitle>
            <DialogDescription>
              Pre-register an OCPP 1.6J, 2.0.1, or 2.1 charger and provision its connectors.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreateCharger} className="space-y-3.5">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="cp-id">Charge Point ID</Label>
                <Input
                  id="cp-id"
                  required
                  className="font-mono"
                  placeholder="CP-001"
                  value={chargerForm.charge_point_id}
                  onChange={(e) =>
                    setChargerForm((p) => ({ ...p, charge_point_id: e.target.value }))
                  }
                />
              </div>
              <div className="space-y-1.5">
                <Label>Station</Label>
                <Select
                  value={chargerForm.station_id}
                  onValueChange={(v) => setChargerForm((p) => ({ ...p, station_id: v }))}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Select station" />
                  </SelectTrigger>
                  <SelectContent>
                    {stations.map((s) => (
                      <SelectItem key={s.id} value={String(s.id)}>
                        {s.name} ({s.cpo_code})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div className="space-y-1.5">
                <Label>OCPP Version</Label>
                <Select
                  value={chargerForm.ocpp_version}
                  onValueChange={(v) =>
                    setChargerForm((p) => ({ ...p, ocpp_version: v as OcppVersion }))
                  }
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="1.6">OCPP 1.6J</SelectItem>
                    <SelectItem value="2.0.1">OCPP 2.0.1</SelectItem>
                    <SelectItem value="2.1">OCPP 2.1</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label>Charger Type</Label>
                <Select
                  value={chargerForm.charger_type}
                  onValueChange={(v) =>
                    setChargerForm((p) => ({
                      ...p,
                      charger_type: v as 'AC' | 'DC_FAST',
                      connector_type: v === 'AC' ? 'Type2' : 'CCS2',
                      max_power_kw: v === 'AC' ? '22' : '60',
                    }))
                  }
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="AC">AC</SelectItem>
                    <SelectItem value="DC_FAST">DC Fast</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="cp-kw">Max Power (kW)</Label>
                <Input
                  id="cp-kw"
                  type="number"
                  min="1"
                  value={chargerForm.max_power_kw}
                  onChange={(e) =>
                    setChargerForm((p) => ({ ...p, max_power_kw: e.target.value }))
                  }
                />
              </div>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="cp-conns">Connectors</Label>
                <Input
                  id="cp-conns"
                  type="number"
                  min="1"
                  max="8"
                  value={chargerForm.connectors_count}
                  onChange={(e) =>
                    setChargerForm((p) => ({ ...p, connectors_count: e.target.value }))
                  }
                />
              </div>
              <div className="space-y-1.5">
                <Label>Connector Type</Label>
                <Select
                  value={chargerForm.connector_type}
                  onValueChange={(v) => setChargerForm((p) => ({ ...p, connector_type: v }))}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="CCS2">CCS2</SelectItem>
                    <SelectItem value="Type2">Type2</SelectItem>
                    <SelectItem value="CHAdeMO">CHAdeMO</SelectItem>
                    <SelectItem value="GB/T">GB/T</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>Tariff Plan</Label>
                <Select
                  value={chargerForm.tariff_id}
                  onValueChange={(v) => setChargerForm((p) => ({ ...p, tariff_id: v }))}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="NONE">Use CPO Default</SelectItem>
                    {tariffs.map((t) => (
                      <SelectItem key={t.id} value={String(t.id)}>
                        {t.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="cp-vendor">Vendor</Label>
                <Input
                  id="cp-vendor"
                  value={chargerForm.vendor}
                  onChange={(e) => setChargerForm((p) => ({ ...p, vendor: e.target.value }))}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="cp-model">Model</Label>
                <Input
                  id="cp-model"
                  value={chargerForm.model}
                  onChange={(e) => setChargerForm((p) => ({ ...p, model: e.target.value }))}
                />
              </div>
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setChargerDialogOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={chargerSubmitting}>
                {chargerSubmitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Register Charger
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Remote Start Dialog */}
      <Dialog
        open={remoteStartTarget !== null}
        onOpenChange={(open) => {
          if (!open) setRemoteStartTarget(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Remote Start Session</DialogTitle>
            <DialogDescription>
              {remoteStartTarget && (
                <>
                  Dispatch{' '}
                  <span className="font-mono font-medium text-foreground">
                    {remoteStartTarget.charger.ocpp_version === '1.6'
                      ? 'RemoteStartTransaction'
                      : 'RequestStartTransaction'}
                  </span>{' '}
                  to{' '}
                  <span className="font-mono font-semibold text-foreground">
                    {remoteStartTarget.charger.charge_point_id}
                  </span>{' '}
                  (Connector #{remoteStartTarget.connector.connector_number}).
                </>
              )}
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleRemoteStart} className="space-y-4">
            <div className="space-y-1.5">
              <Label>Select EV User / RFID Tag</Label>
              <Select value={selectedIdTag} onValueChange={setSelectedIdTag}>
                <SelectTrigger>
                  <SelectValue placeholder="Choose EV driver idTag" />
                </SelectTrigger>
                <SelectContent>
                  {users.map((u) => (
                    <SelectItem key={u.id} value={u.id_tag}>
                      {u.name} ({u.id_tag}) · {formatINR(u.wallet_balance)}
                      {u.is_blocked ? ' [BLOCKED]' : ''}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="custom-idtag">Or Enter Custom idTag (Optional)</Label>
              <Input
                id="custom-idtag"
                className="font-mono"
                placeholder="Overrides dropdown if filled, e.g. TAG-001"
                value={customIdTag}
                onChange={(e) => setCustomIdTag(e.target.value)}
              />
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setRemoteStartTarget(null)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={remoteStarting}>
                {remoteStarting ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Play className="h-3.5 w-3.5" />
                )}
                Send Remote Start
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
