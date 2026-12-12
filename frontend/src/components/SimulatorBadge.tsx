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

export function SimulatorBadge() {
  const [cpId, setCpId] = useState('SD1');
  const [tunnelHost, setTunnelHost] = useState('your-tunnel.trycloudflare.com');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const cleanCp = cpId.trim() || 'SD1';
  const localUrl = `ws://localhost:8080/ocpp/${cleanCp}`;
  const cleanHost = tunnelHost
    .trim()
    .replace(/^https?:\/\//, '')
    .replace(/^wss?:\/\//, '')
    .replace(/\/+$/, '');
  const hostDisplay = cleanHost || 'your-tunnel.trycloudflare.com';
  const tunnelBaseUrl = `wss://${hostDisplay}/ocpp`;
  const tunnelFullUrl = `wss://${hostDisplay}/ocpp/${cleanCp}`;
  const cloudflaredCmd = 'cloudflared tunnel --url http://127.0.0.1:8080 --protocol http2';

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
          <span className="hidden sm:inline">Connect Charger</span>
          <code className="hidden xl:inline rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
            /ocpp/{cleanCp}
          </code>
        </Button>
      </DialogTrigger>

      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Plug className="h-4 w-4 text-primary" />
            Connect OCPP Charger / Simulator
          </DialogTitle>
          <DialogDescription>
            Chargers appear live in the dashboard as soon as they connect over WebSocket (OCPP 1.6J, 2.0.1, or 2.1).
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="sim-cp-id">ChargePoint ID</Label>
            <Input
              id="sim-cp-id"
              value={cpId}
              onChange={(e) => setCpId(e.target.value)}
              placeholder="e.g. SD1 or CHG-001"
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
              <span className="text-xs font-medium">Cloudflare Tunnel / Ngrok (for OCPPLab Web)</span>
              <Badge variant="info" className="text-[10px]">
                TLS / WSS
              </Badge>
            </div>
            <div className="flex items-center gap-2">
              <Terminal className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
              <code className="flex-1 truncate rounded border bg-background px-2.5 py-1 font-mono text-xs">
                {cloudflaredCmd}
              </code>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-7 px-2 text-xs"
                onClick={() => copyValue('cmd', cloudflaredCmd, 'cloudflared command')}
              >
                {copiedKey === 'cmd' ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
              </Button>
            </div>
            <Input
              value={tunnelHost}
              onChange={(e) => setTunnelHost(e.target.value)}
              placeholder="your-tunnel.trycloudflare.com"
              className="h-8 font-mono text-xs"
            />
            <div className="space-y-1.5">
              <p className="text-[11px] text-muted-foreground">
                If your simulator appends the Charge Point ID automatically, use Base URL:
              </p>
              <div className="flex items-center gap-2">
                <code className="flex-1 truncate rounded border bg-background px-2.5 py-1.5 font-mono text-xs">
                  {tunnelBaseUrl}
                </code>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  className="h-8 shrink-0"
                  onClick={() => copyValue('base', tunnelBaseUrl, 'base OCPP WSS URL')}
                >
                  {copiedKey === 'base' ? (
                    <Check className="h-3.5 w-3.5 text-emerald-500" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                </Button>
              </div>
              <p className="text-[11px] text-muted-foreground">
                Full single-field WebSocket URL:
              </p>
              <div className="flex items-center gap-2">
                <code className="flex-1 truncate rounded border bg-background px-2.5 py-1.5 font-mono text-xs">
                  {tunnelFullUrl}
                </code>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  className="h-8 shrink-0"
                  onClick={() => copyValue('full', tunnelFullUrl, 'full OCPP WSS URL')}
                >
                  {copiedKey === 'full' ? (
                    <Check className="h-3.5 w-3.5 text-emerald-500" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                </Button>
              </div>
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
              <p>Connect to <code className="font-mono text-foreground">/ocpp/{cleanCp}</code>. Supports BootNotification, Heartbeat, StatusNotification, Authorize, Start/StopTransaction, MeterValues (Wh/kWh), and RemoteStart/Stop.</p>
            </TabsContent>
            <TabsContent value="2.0.1" className="rounded-md border p-3 text-xs space-y-1.5 text-muted-foreground">
              <p className="font-medium text-foreground">Subprotocol: <code className="font-mono">ocpp2.0.1</code></p>
              <p>Connect to <code className="font-mono text-foreground">/ocpp/{cleanCp}</code>. Supports TransactionEvent (Started/Updated/Ended), EVSE StatusNotification, RequestStart/StopTransaction, and live CostUpdated ticks.</p>
            </TabsContent>
            <TabsContent value="2.1" className="rounded-md border p-3 text-xs space-y-1.5 text-muted-foreground">
              <p className="font-medium text-foreground">Subprotocol: <code className="font-mono">ocpp2.1</code></p>
              <p>Connect to <code className="font-mono text-foreground">/ocpp/{cleanCp}</code>. Extends 2.0.1 with unconfirmed <code className="font-mono">SEND [6,...]</code> frames (NotifyPeriodicEventStream) and <code className="font-mono">SetDefaultTariff</code> push.</p>
            </TabsContent>
          </Tabs>
        </div>
      </DialogContent>
    </Dialog>
  );
}
