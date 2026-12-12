import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CreditCard,
  Edit3,
  IndianRupee,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  Tag,
  UserPlus,
  Users,
  Wallet,
} from 'lucide-react';
import { toast } from 'sonner';
import { api } from '@/lib/api';
import { formatINR } from '@/lib/utils';
import { useSseEvent } from '@/hooks/useSse';
import type {
  ChargerWithDetails,
  CpoTenant,
  EvUser,
  PageProps,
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

function formatHour(hour: number): string {
  return `${String(hour).padStart(2, '0')}:00`;
}

export default function TariffsUsersPage({ selectedCpoId }: PageProps) {
  const [tariffs, setTariffs] = useState<TariffWithCpo[]>([]);
  const [chargers, setChargers] = useState<ChargerWithDetails[]>([]);
  const [tenants, setTenants] = useState<CpoTenant[]>([]);
  const [users, setUsers] = useState<EvUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // Tariff Create/Edit Dialog
  const [tariffDialogOpen, setTariffDialogOpen] = useState(false);
  const [editingTariff, setEditingTariff] = useState<TariffWithCpo | null>(null);
  const [tariffSubmitting, setTariffSubmitting] = useState(false);
  const [tariffForm, setTariffForm] = useState({
    cpo_id: '',
    name: '',
    base_rate_per_kwh: '12',
    peak_rate_per_kwh: '18',
    peak_start_hour: '18',
    peak_end_hour: '22',
    gst_percent: '18',
    is_default: false,
  });

  // Push Tariff 2.1 state
  const [pushingTariffId, setPushingTariffId] = useState<number | null>(null);
  const [assigningChargerId, setAssigningChargerId] = useState<number | null>(null);

  // EV Users state
  const [userSearch, setUserSearch] = useState('');
  const [addUserOpen, setAddUserOpen] = useState(false);
  const [userSubmitting, setUserSubmitting] = useState(false);
  const [userForm, setUserForm] = useState({
    id_tag: '',
    name: '',
    email: '',
    phone: '',
    wallet_balance: '500',
  });

  // Top-up Wallet Dialog
  const [topupUser, setTopupUser] = useState<EvUser | null>(null);
  const [topupAmount, setTopupAmount] = useState('500');
  const [topupSubmitting, setTopupSubmitting] = useState(false);
  const [togglingUserId, setTogglingUserId] = useState<number | null>(null);

  const loadAll = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      else setRefreshing(true);
      try {
        const [tfList, chList, tnList, usList] = await Promise.all([
          api.getTariffs(selectedCpoId),
          api.getChargers(selectedCpoId),
          api.getTenants(),
          api.getUsers(),
        ]);
        setTariffs(tfList);
        setChargers(chList);
        setTenants(tnList);
        setUsers(usList);
      } catch (err) {
        if (!silent) {
          toast.error(err instanceof Error ? err.message : 'Failed to load tariffs and users');
        }
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [selectedCpoId],
  );

  useEffect(() => {
    void loadAll(false);
  }, [loadAll]);

  useSseEvent(['charger_status', 'session_ended'], () => {
    void loadAll(true);
  });

  const openCreateTariff = () => {
    const defaultCpo = selectedCpoId ?? tenants[0]?.id;
    setEditingTariff(null);
    setTariffForm({
      cpo_id: defaultCpo ? String(defaultCpo) : '',
      name: '',
      base_rate_per_kwh: '12',
      peak_rate_per_kwh: '18',
      peak_start_hour: '18',
      peak_end_hour: '22',
      gst_percent: '18',
      is_default: false,
    });
    setTariffDialogOpen(true);
  };

  const openEditTariff = (tariff: TariffWithCpo) => {
    setEditingTariff(tariff);
    setTariffForm({
      cpo_id: String(tariff.cpo_id),
      name: tariff.name,
      base_rate_per_kwh: String(tariff.base_rate_per_kwh),
      peak_rate_per_kwh: String(tariff.peak_rate_per_kwh),
      peak_start_hour: String(tariff.peak_start_hour),
      peak_end_hour: String(tariff.peak_end_hour),
      gst_percent: String(tariff.gst_percent),
      is_default: Boolean(tariff.is_default),
    });
    setTariffDialogOpen(true);
  };

  const handleSaveTariff = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tariffForm.name.trim() || !tariffForm.cpo_id) {
      toast.error('CPO and Tariff Name are required');
      return;
    }
    setTariffSubmitting(true);
    try {
      const payload = {
        cpo_id: Number(tariffForm.cpo_id),
        name: tariffForm.name.trim(),
        base_rate_per_kwh: Number(tariffForm.base_rate_per_kwh) || 0,
        peak_rate_per_kwh: Number(tariffForm.peak_rate_per_kwh) || 0,
        peak_start_hour: Math.min(23, Math.max(0, Number(tariffForm.peak_start_hour) || 0)),
        peak_end_hour: Math.min(24, Math.max(0, Number(tariffForm.peak_end_hour) || 0)),
        gst_percent: Number(tariffForm.gst_percent) || 18,
        is_default: tariffForm.is_default,
      };
      if (editingTariff) {
        await api.updateTariff(editingTariff.id, payload);
        toast.success(`Tariff "${payload.name}" updated`);
      } else {
        await api.createTariff(payload);
        toast.success(`Tariff "${payload.name}" created`);
      }
      setTariffDialogOpen(false);
      await loadAll(true);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save tariff');
    } finally {
      setTariffSubmitting(false);
    }
  };

  const handleAssignChargerTariff = async (chargerId: number, value: string) => {
    setAssigningChargerId(chargerId);
    try {
      const tariffId = value === 'NONE' ? null : Number(value);
      await api.assignChargerTariff(chargerId, tariffId);
      toast.success('Charger tariff assignment updated');
      await loadAll(true);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to assign tariff');
    } finally {
      setAssigningChargerId(null);
    }
  };

  const handlePushTariff21 = async (tariff: TariffWithCpo) => {
    setPushingTariffId(tariff.id);
    try {
      const res = await api.pushTariff21(tariff.id);
      if (res.pushed === 0 && res.results.length === 0) {
        toast.info(
          `No connected OCPP 2.1 chargers currently assigned to "${tariff.name}". Connect an OCPP 2.1 simulator first.`,
        );
      } else {
        const okCount = res.results.filter((r) => r.status === 'Accepted' || !r.error).length;
        toast.success(
          `Pushed SetDefaultTariff (OCPP 2.1) to ${okCount}/${res.results.length} charger(s)`,
        );
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to push OCPP 2.1 tariff');
    } finally {
      setPushingTariffId(null);
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userForm.id_tag.trim() || !userForm.name.trim()) {
      toast.error('RFID idTag and Driver Name are required');
      return;
    }
    setUserSubmitting(true);
    try {
      await api.createUser({
        id_tag: userForm.id_tag.trim(),
        name: userForm.name.trim(),
        email: userForm.email.trim() || undefined,
        phone: userForm.phone.trim() || undefined,
        wallet_balance: Number(userForm.wallet_balance) || 0,
      });
      toast.success(`EV User ${userForm.name.trim()} (${userForm.id_tag.trim()}) added`);
      setAddUserOpen(false);
      setUserForm({ id_tag: '', name: '', email: '', phone: '', wallet_balance: '500' });
      await loadAll(true);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to create EV user');
    } finally {
      setUserSubmitting(false);
    }
  };

  const handleTopupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!topupUser) return;
    const amt = Number(topupAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      toast.error('Enter a positive top-up amount');
      return;
    }
    setTopupSubmitting(true);
    try {
      const updated = await api.topupUser(topupUser.id, amt);
      setUsers((prev) => prev.map((u) => (u.id === updated.id ? updated : u)));
      toast.success(`Added ${formatINR(amt)} to ${topupUser.name}'s wallet`);
      setTopupUser(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Wallet top-up failed');
    } finally {
      setTopupSubmitting(false);
    }
  };

  const handleToggleUserStatus = async (user: EvUser) => {
    const nextBlocked = !Boolean(user.is_blocked);
    setTogglingUserId(user.id);
    try {
      const updated = await api.updateUserStatus(user.id, nextBlocked);
      setUsers((prev) => prev.map((u) => (u.id === updated.id ? updated : u)));
      toast.success(
        `${user.id_tag} is now ${nextBlocked ? 'Blocked (Authorize will reject)' : 'Active'}`,
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to update user status');
    } finally {
      setTogglingUserId(null);
    }
  };

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    if (!q) return users;
    return users.filter(
      (u) =>
        u.name.toLowerCase().includes(q) ||
        u.id_tag.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        u.phone.toLowerCase().includes(q),
    );
  }, [users, userSearch]);

  const connected21CountForTariff = useCallback(
    (tariffId: number) =>
      chargers.filter(
        (c) =>
          c.ocpp_version === '2.1' &&
          Boolean(c.is_online) &&
          c.tariff_id === tariffId,
      ).length,
    [chargers],
  );

  if (loading && tariffs.length === 0 && users.length === 0) {
    return (
      <div className="flex h-64 items-center justify-center text-muted-foreground gap-2">
        <Loader2 className="h-5 w-5 animate-spin text-primary" />
        <span className="text-sm">Loading tariffs and EV users...</span>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Tariffs &amp; EV Users</h1>
          <p className="text-xs text-muted-foreground">
            Configure Time-of-Day GST tariffs, push OCPP 2.1 SetDefaultTariff, and manage RFID wallets.
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={() => void loadAll(true)}
          disabled={refreshing}
        >
          <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          Refresh
        </Button>
      </div>

      <Tabs defaultValue="tariffs" className="space-y-4">
        <TabsList>
          <TabsTrigger value="tariffs" className="gap-2">
            <IndianRupee className="h-3.5 w-3.5" />
            Tariffs &amp; OCPP 2.1 Push
            <Badge variant="secondary" className="ml-1 px-1.5 py-0 text-[10px]">
              {tariffs.length}
            </Badge>
          </TabsTrigger>
          <TabsTrigger value="users" className="gap-2">
            <Users className="h-3.5 w-3.5" />
            EV Users &amp; RFID Wallets
            <Badge variant="secondary" className="ml-1 px-1.5 py-0 text-[10px]">
              {users.length}
            </Badge>
          </TabsTrigger>
        </TabsList>

        {/* Tariffs Tab */}
        <TabsContent value="tariffs" className="space-y-6">
          <Card>
            <CardHeader className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div>
                <CardTitle>Time-of-Day Tariff Plans</CardTitle>
                <CardDescription>
                  Base and peak ₹/kWh rates with Indian GST % and instant OCPP 2.1 tariff push.
                </CardDescription>
              </div>
              <Button size="sm" onClick={openCreateTariff}>
                <Plus className="h-3.5 w-3.5" />
                New Tariff Plan
              </Button>
            </CardHeader>

            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Tariff Plan</TableHead>
                    <TableHead>CPO</TableHead>
                    <TableHead className="text-right">Base Rate</TableHead>
                    <TableHead className="text-right">Peak Rate</TableHead>
                    <TableHead>Peak Hours</TableHead>
                    <TableHead className="text-right">GST</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {tariffs.length === 0 ? (
                    <TableRow>
                      <TableCell
                        colSpan={7}
                        className="text-center py-8 text-xs text-muted-foreground"
                      >
                        No tariffs configured yet.
                      </TableCell>
                    </TableRow>
                  ) : (
                    tariffs.map((tariff) => {
                      const online21Count = connected21CountForTariff(tariff.id);
                      return (
                        <TableRow key={tariff.id}>
                          <TableCell>
                            <div className="flex items-center gap-2">
                              <span className="font-medium text-xs">{tariff.name}</span>
                              {Boolean(tariff.is_default) && (
                                <Badge variant="info" className="text-[10px]">
                                  Default
                                </Badge>
                              )}
                            </div>
                          </TableCell>
                          <TableCell>
                            <Badge variant="outline" className="text-[11px]">
                              {tariff.cpo_name}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-right font-mono text-xs tabular-nums">
                            {formatINR(tariff.base_rate_per_kwh)}/kWh
                          </TableCell>
                          <TableCell className="text-right font-mono text-xs tabular-nums">
                            {formatINR(tariff.peak_rate_per_kwh)}/kWh
                          </TableCell>
                          <TableCell className="text-xs font-mono">
                            {formatHour(tariff.peak_start_hour)} –{' '}
                            {formatHour(tariff.peak_end_hour)}
                          </TableCell>
                          <TableCell className="text-right font-mono text-xs tabular-nums">
                            {tariff.gst_percent}%
                          </TableCell>
                          <TableCell className="text-right">
                            <div className="flex items-center justify-end gap-2">
                              <Button
                                variant="outline"
                                size="sm"
                                className="h-7 px-2.5 text-xs"
                                onClick={() => openEditTariff(tariff)}
                              >
                                <Edit3 className="h-3 w-3" />
                                Edit
                              </Button>
                              <Button
                                size="sm"
                                className="h-7 px-2.5 text-xs"
                                disabled={pushingTariffId === tariff.id}
                                onClick={() => void handlePushTariff21(tariff)}
                                title="Send OCPP 2.1 SetDefaultTariff to connected 2.1 chargers on this tariff"
                              >
                                {pushingTariffId === tariff.id ? (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                ) : (
                                  <Send className="h-3 w-3" />
                                )}
                                Push Tariff (OCPP 2.1)
                                {online21Count > 0 && (
                                  <span className="ml-1 rounded bg-primary-foreground/20 px-1 text-[10px]">
                                    {online21Count}
                                  </span>
                                )}
                              </Button>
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

          {/* Charger -> Tariff Assignment Table */}
          <Card>
            <CardHeader>
              <CardTitle>Assign Tariffs to Chargers</CardTitle>
              <CardDescription>
                Bind each charge point to a Time-of-Day tariff plan. Connected OCPP 2.1 chargers can
                then receive live <span className="font-mono">SetDefaultTariff</span> updates.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Charge Point</TableHead>
                    <TableHead>OCPP</TableHead>
                    <TableHead>Station</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="w-64">Assigned Tariff</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {chargers.map((charger) => (
                    <TableRow key={charger.id}>
                      <TableCell className="font-mono text-xs font-semibold">
                        {charger.charge_point_id}
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline" className="font-mono text-[11px]">
                          {charger.ocpp_version === '1.6' ? '1.6J' : charger.ocpp_version}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {charger.station_name}
                      </TableCell>
                      <TableCell>
                        <Badge variant={charger.is_online ? 'success' : 'secondary'}>
                          {charger.is_online ? 'Online' : 'Offline'}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <Select
                          value={charger.tariff_id ? String(charger.tariff_id) : 'NONE'}
                          disabled={assigningChargerId === charger.id}
                          onValueChange={(val) => void handleAssignChargerTariff(charger.id, val)}
                        >
                          <SelectTrigger className="h-8 text-xs">
                            <SelectValue placeholder="Select tariff" />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="NONE">Unassigned (Use CPO Default)</SelectItem>
                            {tariffs.map((t) => (
                              <SelectItem key={t.id} value={String(t.id)}>
                                {t.name} ({formatINR(t.base_rate_per_kwh)}/kWh)
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>

        {/* EV Users Tab */}
        <TabsContent value="users">
          <Card>
            <CardHeader className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
              <div>
                <CardTitle>EV Users &amp; RFID Tags</CardTitle>
                <CardDescription>
                  Manage prepaid driver wallets and Active / Blocked authorization status for OCPP
                  Authorize.
                </CardDescription>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative w-56">
                  <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-2.5 top-2.5" />
                  <Input
                    value={userSearch}
                    onChange={(e) => setUserSearch(e.target.value)}
                    placeholder="Search name, idTag, email..."
                    className="pl-8 h-8 text-xs"
                  />
                </div>
                <Button size="sm" onClick={() => setAddUserOpen(true)}>
                  <UserPlus className="h-3.5 w-3.5" />
                  Add EV User
                </Button>
              </div>
            </CardHeader>

            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Driver</TableHead>
                    <TableHead>RFID / idTag</TableHead>
                    <TableHead>Contact</TableHead>
                    <TableHead className="text-right">Wallet Balance</TableHead>
                    <TableHead>Auth Status</TableHead>
                    <TableHead className="text-right">Wallet &amp; Access</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredUsers.length === 0 ? (
                    <TableRow>
                      <TableCell
                        colSpan={6}
                        className="text-center py-8 text-xs text-muted-foreground"
                      >
                        No EV users match the search filter.
                      </TableCell>
                    </TableRow>
                  ) : (
                    filteredUsers.map((user) => {
                      const isBlocked = Boolean(user.is_blocked);
                      const lowBalance = user.wallet_balance < 100;
                      return (
                        <TableRow key={user.id}>
                          <TableCell>
                            <div className="font-medium text-xs">{user.name}</div>
                            <div className="text-[10px] text-muted-foreground">
                              ID #{user.id}
                            </div>
                          </TableCell>
                          <TableCell>
                            <Badge variant="outline" className="font-mono text-xs gap-1">
                              <Tag className="h-3 w-3" />
                              {user.id_tag}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-xs text-muted-foreground">
                            <div>{user.email || '—'}</div>
                            <div>{user.phone || ''}</div>
                          </TableCell>
                          <TableCell className="text-right">
                            <span
                              className={`font-mono text-xs font-semibold tabular-nums ${
                                lowBalance ? 'text-amber-600 dark:text-amber-400' : ''
                              }`}
                            >
                              {formatINR(user.wallet_balance)}
                            </span>
                          </TableCell>
                          <TableCell>
                            <div className="flex items-center gap-2">
                              <Switch
                                checked={!isBlocked}
                                disabled={togglingUserId === user.id}
                                onCheckedChange={() => void handleToggleUserStatus(user)}
                                aria-label={`Toggle active status for ${user.id_tag}`}
                              />
                              {isBlocked ? (
                                <Badge variant="destructive" className="text-[10px] gap-1">
                                  <ShieldAlert className="h-3 w-3" />
                                  Blocked
                                </Badge>
                              ) : (
                                <Badge variant="success" className="text-[10px] gap-1">
                                  <ShieldCheck className="h-3 w-3" />
                                  Active
                                </Badge>
                              )}
                            </div>
                          </TableCell>
                          <TableCell className="text-right">
                            <Button
                              variant="outline"
                              size="sm"
                              className="h-7 px-2.5 text-xs"
                              onClick={() => {
                                setTopupUser(user);
                                setTopupAmount('500');
                              }}
                            >
                              <Wallet className="h-3 w-3" />
                              Top Up
                            </Button>
                          </TableCell>
                        </TableRow>
                      );
                    })
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* Create / Edit Tariff Dialog */}
      <Dialog open={tariffDialogOpen} onOpenChange={setTariffDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editingTariff ? 'Edit Tariff Plan' : 'Create Tariff Plan'}</DialogTitle>
            <DialogDescription>
              Configure Time-of-Day ₹/kWh pricing and GST percentage.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSaveTariff} className="space-y-3.5">
            <div className="space-y-1.5">
              <Label>CPO Tenant</Label>
              <Select
                value={tariffForm.cpo_id}
                onValueChange={(v) => setTariffForm((p) => ({ ...p, cpo_id: v }))}
                disabled={Boolean(editingTariff)}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Select CPO" />
                </SelectTrigger>
                <SelectContent>
                  {tenants.map((t) => (
                    <SelectItem key={t.id} value={String(t.id)}>
                      {t.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="tf-name">Plan Name</Label>
              <Input
                id="tf-name"
                required
                placeholder="e.g., Superfast DC ToD Plan"
                value={tariffForm.name}
                onChange={(e) => setTariffForm((p) => ({ ...p, name: e.target.value }))}
              />
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="tf-base">Base ₹/kWh</Label>
                <Input
                  id="tf-base"
                  type="number"
                  step="0.5"
                  min="0"
                  value={tariffForm.base_rate_per_kwh}
                  onChange={(e) =>
                    setTariffForm((p) => ({ ...p, base_rate_per_kwh: e.target.value }))
                  }
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="tf-peak">Peak ₹/kWh</Label>
                <Input
                  id="tf-peak"
                  type="number"
                  step="0.5"
                  min="0"
                  value={tariffForm.peak_rate_per_kwh}
                  onChange={(e) =>
                    setTariffForm((p) => ({ ...p, peak_rate_per_kwh: e.target.value }))
                  }
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="tf-gst">GST %</Label>
                <Input
                  id="tf-gst"
                  type="number"
                  step="0.5"
                  min="0"
                  max="100"
                  value={tariffForm.gst_percent}
                  onChange={(e) => setTariffForm((p) => ({ ...p, gst_percent: e.target.value }))}
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="tf-pstart">Peak Start Hour (0-23)</Label>
                <Input
                  id="tf-pstart"
                  type="number"
                  min="0"
                  max="23"
                  value={tariffForm.peak_start_hour}
                  onChange={(e) =>
                    setTariffForm((p) => ({ ...p, peak_start_hour: e.target.value }))
                  }
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="tf-pend">Peak End Hour (0-24)</Label>
                <Input
                  id="tf-pend"
                  type="number"
                  min="0"
                  max="24"
                  value={tariffForm.peak_end_hour}
                  onChange={(e) =>
                    setTariffForm((p) => ({ ...p, peak_end_hour: e.target.value }))
                  }
                />
              </div>
            </div>

            <div className="flex items-center justify-between rounded-md border p-3">
              <div>
                <Label className="text-xs">Set as CPO Default Tariff</Label>
                <p className="text-[11px] text-muted-foreground">
                  Applied to auto-registered chargers for this CPO
                </p>
              </div>
              <Switch
                checked={tariffForm.is_default}
                onCheckedChange={(v) => setTariffForm((p) => ({ ...p, is_default: v }))}
              />
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setTariffDialogOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={tariffSubmitting}>
                {tariffSubmitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {editingTariff ? 'Save Changes' : 'Create Tariff'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Add EV User Dialog */}
      <Dialog open={addUserOpen} onOpenChange={setAddUserOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add EV User / RFID Tag</DialogTitle>
            <DialogDescription>
              Register an RFID idTag with an initial prepaid INR wallet balance.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleCreateUser} className="space-y-3.5">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="u-tag">RFID / idTag</Label>
                <Input
                  id="u-tag"
                  required
                  className="font-mono"
                  placeholder="RFID_202"
                  value={userForm.id_tag}
                  onChange={(e) => setUserForm((p) => ({ ...p, id_tag: e.target.value }))}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="u-name">Full Name</Label>
                <Input
                  id="u-name"
                  required
                  placeholder="Anirban Chatterjee"
                  value={userForm.name}
                  onChange={(e) => setUserForm((p) => ({ ...p, name: e.target.value }))}
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="u-email">Email</Label>
                <Input
                  id="u-email"
                  type="email"
                  placeholder="driver@example.in"
                  value={userForm.email}
                  onChange={(e) => setUserForm((p) => ({ ...p, email: e.target.value }))}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="u-phone">Phone</Label>
                <Input
                  id="u-phone"
                  placeholder="+91 98300 00000"
                  value={userForm.phone}
                  onChange={(e) => setUserForm((p) => ({ ...p, phone: e.target.value }))}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="u-wallet">Initial Wallet Balance (₹)</Label>
              <Input
                id="u-wallet"
                type="number"
                min="0"
                step="50"
                value={userForm.wallet_balance}
                onChange={(e) => setUserForm((p) => ({ ...p, wallet_balance: e.target.value }))}
              />
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setAddUserOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={userSubmitting}>
                {userSubmitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Create User
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Wallet Top-up Dialog */}
      <Dialog
        open={topupUser !== null}
        onOpenChange={(open) => {
          if (!open) setTopupUser(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <CreditCard className="h-4 w-4 text-primary" />
              Top Up Wallet Balance
            </DialogTitle>
            <DialogDescription>
              {topupUser && (
                <>
                  Adding prepaid balance for <span className="font-semibold">{topupUser.name}</span>{' '}
                  (<span className="font-mono">{topupUser.id_tag}</span>). Current balance:{' '}
                  <span className="font-semibold text-foreground">
                    {formatINR(topupUser.wallet_balance)}
                  </span>
                  .
                </>
              )}
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleTopupSubmit} className="space-y-4">
            <div className="flex flex-wrap gap-2">
              {['200', '500', '1000', '2000'].map((preset) => (
                <Button
                  key={preset}
                  type="button"
                  variant={topupAmount === preset ? 'default' : 'outline'}
                  size="sm"
                  onClick={() => setTopupAmount(preset)}
                >
                  +₹{preset}
                </Button>
              ))}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="topup-amt">Custom Amount (₹ INR)</Label>
              <Input
                id="topup-amt"
                type="number"
                min="1"
                step="1"
                required
                value={topupAmount}
                onChange={(e) => setTopupAmount(e.target.value)}
              />
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setTopupUser(null)}>
                Cancel
              </Button>
              <Button type="submit" disabled={topupSubmitting}>
                {topupSubmitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Confirm Top-Up
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
