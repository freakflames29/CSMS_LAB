import { useState } from 'react';
import { Check, Copy, Plug, Terminal } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';

const PRESET_CHARGERS = [
  { id: 'WB-CP-101', label: 'WB-CP-101 (OCPP 1.6J)' },
  { id: 'WB-CP-201', label: 'WB-CP-201 (OCPP 2.0.1)' },
  { id: 'WB-CP-210', label: 'WB-CP-210 (OCPP 2.1)' },
];

export function SimulatorBadge() {
  const [cpId, setCpId] = useState('WB-CP-101');
  const [ngrokHost, setNgrokHost] = useState('your-tunnel.ngrok-free.app');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const cleanCp = cpId.trim() || 'WB-CP-101';
  const localUrl = `ws://localhost:8080/ocpp/${cleanCp}`;
  const cleanHost = ngrokHost.trim().replace(/^https?:\/\//, '').replace(/^wss?:\/\//, '').replace(/\/+$/, '');
  const ngrokUrl = `wss://${cleanHost || 'your-tunnel.ngrok-free.app'}/ocpp/${cleanCp}`;
  const ngrokCmd = 'ngrok http 8080';

  const copyValue = async (key: string, text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      toast.success(`Copied ${label}`);
      window.setTimeout(() => setCopiedKey((curr) => (curr === key ? null : curr)), 1800);
    } catch {
      toast.error('Clipboard permission unavailable');
    }
  };

  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          className="h-8 gap-2 border-dashed text-xs font-medium"
        >
          <Plug className="h-3.5 w-3.5 text-primary" />
          <span className="hidden sm:inline">Connect Simulator</span>
          <code className="hidden xl:inline rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
            /ocpp/{cleanCp}
          </code>
        </Button>
      </DialogTrigger>

      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Plug className="h-4 w-4 text-primary" />
            Connect OCPP Simulator (OCPPLab)
          </DialogTitle>
          <DialogDescription>
            Connect any OCPP 1.6J, 2.0.1, or 2.1 simulator directly to this CSMS. Unknown ChargePoint IDs auto-register on BootNotification.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="sim-cp-id">ChargePoint ID</Label>
            <div className="flex flex-wrap gap-1.5">
              {PRESET_CHARGERS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => setCpId(preset.id)}
                  className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                    cpId === preset.id
                      ? 'border-primary bg-primary/10 text-primary'
                      : 'border-border bg-background text-muted-foreground hover:bg-muted'
                  }`}
                >
                  {preset.label}
                </button>
              ))}
            </div>
            <Input
              id="sim-cp-id"
              value={cpId}
              onChange={(e) => setCpId(e.target.value)}
              placeholder="e.g. WB-CP-101 or CUSTOM-SIM-01"
              className="font-mono text-xs"
            />
          </div>

          <div className="rounded-lg border bg-muted/40 p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium">Local WebSocket Endpoint</span>
              <Badge variant="outline" className="font-mono text-[10px]">
                ws://localhost:8080
              </Badge>
            </div>
            <div className="flex items-center gap-2">
              <code className="flex-1 truncate rounded border bg-background px-2.5 py-1.5 font-mono text-xs">
                {localUrl}
              </code>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                className="h-8 shrink-0"
                onClick={() => copyValue('local', localUrl, 'local OCPP URL')}
              >
                {copiedKey === 'local' ? (
                  <Check className="h-3.5 w-3.5 text-emerald-500" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
              </Button>
            </div>
          </div>

          <div className="rounded-lg border bg-muted/40 p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium">Ngrok / Remote WSS Endpoint (for OCPPLab Web)</span>
              <Badge variant="info" className="text-[10px]">
                TLS / WSS
              </Badge>
            </div>
            <div className="flex items-center gap-2">
              <Terminal className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
              <code className="flex-1 rounded border bg-background px-2.5 py-1 font-mono text-xs">
                {ngrokCmd}
              </code>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-7 px-2 text-xs"
                onClick={() => copyValue('cmd', ngrokCmd, 'ngrok command')}
              >
                {copiedKey === 'cmd' ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
              </Button>
            </div>
            <Input
              value={ngrokHost}
              onChange={(e) => setNgrokHost(e.target.value)}
              placeholder="your-tunnel.ngrok-free.app"
              className="h-8 font-mono text-xs"
            />
            <div className="flex items-center gap-2">
              <code className="flex-1 truncate rounded border bg-background px-2.5 py-1.5 font-mono text-xs">
                {ngrokUrl}
              </code>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                className="h-8 shrink-0"
                onClick={() => copyValue('ngrok', ngrokUrl, 'ngrok WSS URL')}
              >
                {copiedKey === 'ngrok' ? (
                  <Check className="h-3.5 w-3.5 text-emerald-500" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
              </Button>
            </div>
          </div>

          <Tabs defaultValue="1.6" className="w-full">
            <TabsList className="grid w-full grid-cols-3">
              <TabsTrigger value="1.6">OCPP 1.6J</TabsTrigger>
              <TabsTrigger value="2.0.1">OCPP 2.0.1</TabsTrigger>
              <TabsTrigger value="2.1">OCPP 2.1</TabsTrigger>
            </TabsList>
            <TabsContent value="1.6" className="rounded-md border p-3 text-xs space-y-1.5 text-muted-foreground">
              <p className="font-medium text-foreground">Subprotocol: <code className="font-mono">ocpp1.6</code></p>
              <p>Connect to <code className="font-mono text-foreground">/ocpp/WB-CP-101</code>. Supports BootNotification, Heartbeat, StatusNotification, Authorize, Start/StopTransaction, MeterValues (Wh/kWh), and RemoteStart/Stop.</p>
            </TabsContent>
            <TabsContent value="2.0.1" className="rounded-md border p-3 text-xs space-y-1.5 text-muted-foreground">
              <p className="font-medium text-foreground">Subprotocol: <code className="font-mono">ocpp2.0.1</code></p>
              <p>Connect to <code className="font-mono text-foreground">/ocpp/WB-CP-201</code>. Supports TransactionEvent (Started/Updated/Ended), EVSE StatusNotification, RequestStart/StopTransaction, and live CostUpdated ticks.</p>
            </TabsContent>
            <TabsContent value="2.1" className="rounded-md border p-3 text-xs space-y-1.5 text-muted-foreground">
              <p className="font-medium text-foreground">Subprotocol: <code className="font-mono">ocpp2.1</code></p>
              <p>Connect to <code className="font-mono text-foreground">/ocpp/WB-CP-210</code>. Extends 2.0.1 with unconfirmed <code className="font-mono">SEND [6,...]</code> frames (NotifyPeriodicEventStream) and <code className="font-mono">SetDefaultTariff</code> push.</p>
            </TabsContent>
          </Tabs>

          <div className="flex flex-wrap items-center gap-2 rounded-md border px-3 py-2 text-xs text-muted-foreground">
            <span className="font-medium text-foreground">Seeded RFID Tags:</span>
            <Badge variant="success" className="font-mono">USER_001 (₹1500)</Badge>
            <Badge variant="info" className="font-mono">RFID_101 (₹800)</Badge>
            <Badge variant="destructive" className="font-mono">BLOCKED_99 (Blocked)</Badge>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
