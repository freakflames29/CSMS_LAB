import { useEffect, useState } from 'react';
import {
  Download,
  FileSpreadsheet,
  FileText,
  Loader2,
  Printer,
  RefreshCw,
  Zap,
} from 'lucide-react';
import { api } from '@/lib/api';
import { formatDateTime, formatDuration, formatINR, formatKwh } from '@/lib/utils';
import type { GstInvoice } from '@/types';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Separator } from '@/components/ui/separator';

interface GstInvoiceModalProps {
  sessionId: number | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

function escapeCsvCell(value: string | number | boolean | null | undefined): string {
  const str = String(value ?? '');
  if (str.includes(',') || str.includes('"') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function triggerDownload(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function GstInvoiceModal({ sessionId, open, onOpenChange }: GstInvoiceModalProps) {
  const [invoice, setInvoice] = useState<GstInvoice | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadInvoice = async (id: number) => {
    setLoading(true);
    setError(null);
    try {
      const data = await api.getSessionInvoice(id);
      setInvoice(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load GST invoice');
      setInvoice(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open && sessionId !== null) {
      void loadInvoice(sessionId);
    } else if (!open) {
      setInvoice(null);
      setError(null);
    }
  }, [open, sessionId]);

  const handlePrint = () => {
    window.print();
  };

  const handleExportCsv = () => {
    if (!invoice) return;
    const headers = [
      'Invoice Number',
      'Issued At',
      'CPO Name',
      'CPO GSTIN',
      'Station Name',
      'Charge Point ID',
      'OCPP Version',
      'User Name',
      'ID Tag',
      'Tariff Name',
      'ToD Mode',
      'Applied Rate (INR/kWh)',
      'Energy (kWh)',
      'Energy Charges (INR)',
      'CGST %',
      'CGST Amount (INR)',
      'SGST %',
      'SGST Amount (INR)',
      'Total GST (INR)',
      'Total Paid (INR)',
      'Started At',
      'Ended At',
      'Stop Reason',
    ];
    const row = [
      invoice.invoice_number,
      invoice.issued_at,
      invoice.cpo_name,
      invoice.cpo_gstin,
      invoice.station_name,
      invoice.charge_point_id,
      invoice.ocpp_version,
      invoice.user_name,
      invoice.id_tag,
      invoice.tariff_name,
      invoice.is_peak_applied ? 'Peak ToD' : 'Base Rate',
      invoice.applied_rate_per_kwh.toFixed(2),
      invoice.energy_kwh.toFixed(3),
      invoice.energy_charges.toFixed(2),
      invoice.cgst_percent,
      invoice.cgst_amount.toFixed(2),
      invoice.sgst_percent,
      invoice.sgst_amount.toFixed(2),
      invoice.total_gst.toFixed(2),
      invoice.total_paid.toFixed(2),
      invoice.started_at,
      invoice.ended_at ?? '',
      invoice.stop_reason ?? '',
    ];
    const csv = `${headers.map(escapeCsvCell).join(',')}\n${row.map(escapeCsvCell).join(',')}\n`;
    triggerDownload(`${invoice.invoice_number}.csv`, csv, 'text/csv;charset=utf-8;');
  };

  const handleExportJson = () => {
    if (!invoice) return;
    triggerDownload(
      `${invoice.invoice_number}.json`,
      JSON.stringify(invoice, null, 2),
      'application/json;charset=utf-8;',
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl p-0 overflow-hidden">
        <DialogHeader className="no-print px-6 pt-6 pb-2">
          <DialogTitle className="flex items-center gap-2 text-base">
            <FileText className="h-4 w-4 text-primary" />
            GST Tax Invoice
          </DialogTitle>
          <DialogDescription>
            Itemized EV charging tax invoice compliant with Indian GST (CGST + SGST).
          </DialogDescription>
        </DialogHeader>

        {loading && (
          <div className="flex flex-col items-center justify-center py-16 text-muted-foreground gap-2">
            <Loader2 className="h-6 w-6 animate-spin text-primary" />
            <span className="text-xs">Generating itemized GST invoice...</span>
          </div>
        )}

        {!loading && error && (
          <div className="px-6 py-10 text-center space-y-3">
            <p className="text-sm text-destructive font-medium">{error}</p>
            {sessionId !== null && (
              <Button variant="outline" size="sm" onClick={() => loadInvoice(sessionId)}>
                <RefreshCw className="h-3.5 w-3.5" />
                Retry
              </Button>
            )}
          </div>
        )}

        {!loading && invoice && (
          <>
            <div className="printable-invoice px-6 py-4 space-y-5 text-sm">
              {/* Header Banner */}
              <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4 rounded-lg border bg-muted/30 p-4">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <div className="flex h-7 w-7 items-center justify-center rounded-md bg-primary text-primary-foreground">
                      <Zap className="h-4 w-4" />
                    </div>
                    <div>
                      <h4 className="font-semibold text-base leading-tight">{invoice.cpo_name}</h4>
                      <p className="text-xs text-muted-foreground">CPO Code: {invoice.cpo_code}</p>
                    </div>
                  </div>
                  <div className="pt-1.5 text-xs space-y-0.5 text-muted-foreground">
                    <p>
                      GSTIN:{' '}
                      <span className="font-mono font-semibold text-foreground">
                        {invoice.cpo_gstin}
                      </span>
                    </p>
                    {invoice.cpo_email && <p>Billing Email: {invoice.cpo_email}</p>}
                  </div>
                </div>

                <div className="sm:text-right space-y-1">
                  <Badge variant="outline" className="font-mono text-xs">
                    TAX INVOICE
                  </Badge>
                  <p className="font-mono font-semibold text-sm text-foreground pt-1">
                    {invoice.invoice_number}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Issued: {formatDateTime(invoice.issued_at)}
                  </p>
                  <p className="text-xs text-muted-foreground font-mono">
                    TX: #{invoice.external_tx_id}
                  </p>
                </div>
              </div>

              {/* Station & Customer Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                <div className="rounded-md border p-3 space-y-1.5">
                  <p className="font-semibold text-foreground uppercase tracking-wider text-[11px]">
                    Charging Station
                  </p>
                  <p className="font-medium text-sm text-foreground">{invoice.station_name}</p>
                  <p className="text-muted-foreground">{invoice.station_address}</p>
                  <div className="pt-1 flex flex-wrap items-center gap-1.5">
                    <Badge variant="secondary" className="font-mono">
                      {invoice.charge_point_id}
                    </Badge>
                    <Badge variant="outline">
                      OCPP {invoice.ocpp_version === '1.6' ? '1.6J' : invoice.ocpp_version}
                    </Badge>
                    <Badge variant="outline">
                      {invoice.charger_type === 'DC_FAST' ? 'DC Fast' : 'AC'}
                    </Badge>
                  </div>
                </div>

                <div className="rounded-md border p-3 space-y-1.5">
                  <p className="font-semibold text-foreground uppercase tracking-wider text-[11px]">
                    Billed To (EV Driver)
                  </p>
                  <p className="font-medium text-sm text-foreground">
                    {invoice.user_name || 'Guest Driver'}
                  </p>
                  <p className="text-muted-foreground">
                    RFID / idTag:{' '}
                    <span className="font-mono text-foreground">{invoice.id_tag}</span>
                  </p>
                  {invoice.user_email && (
                    <p className="text-muted-foreground">{invoice.user_email}</p>
                  )}
                  <div className="pt-1 text-muted-foreground space-y-0.5">
                    <p>
                      Session: {formatDateTime(invoice.started_at)} →{' '}
                      {formatDateTime(invoice.ended_at)}
                    </p>
                    <p>
                      Duration:{' '}
                      <span className="tabular-nums font-medium text-foreground">
                        {formatDuration(invoice.started_at, invoice.ended_at)}
                      </span>
                      {invoice.stop_reason ? ` · Reason: ${invoice.stop_reason}` : ''}
                    </p>
                  </div>
                </div>
              </div>

              {/* Itemized Billing Table */}
              <div className="rounded-lg border overflow-hidden">
                <table className="w-full text-xs">
                  <thead className="bg-muted/50 border-b">
                    <tr>
                      <th className="px-4 py-2.5 text-left font-medium text-muted-foreground">
                        Description
                      </th>
                      <th className="px-4 py-2.5 text-right font-medium text-muted-foreground">
                        Qty / Rate
                      </th>
                      <th className="px-4 py-2.5 text-right font-medium text-muted-foreground">
                        Amount ({invoice.currency || 'INR'})
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    <tr>
                      <td className="px-4 py-3">
                        <p className="font-medium text-foreground">
                          EV Charging Energy Consumption
                        </p>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-muted-foreground">
                          <span>Tariff: {invoice.tariff_name}</span>
                          <span>·</span>
                          <span>ToD Applied:</span>
                          {invoice.is_peak_applied ? (
                            <Badge variant="warning" className="text-[10px] py-0">
                              Peak Hours ({formatINR(invoice.peak_rate_per_kwh)}/kWh)
                            </Badge>
                          ) : (
                            <Badge variant="info" className="text-[10px] py-0">
                              Base Rate ({formatINR(invoice.base_rate_per_kwh)}/kWh)
                            </Badge>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums text-muted-foreground">
                        <div>{formatKwh(invoice.energy_kwh)}</div>
                        <div>@ {formatINR(invoice.applied_rate_per_kwh)}/kWh</div>
                      </td>
                      <td className="px-4 py-3 text-right font-medium tabular-nums">
                        {formatINR(invoice.energy_charges)}
                      </td>
                    </tr>

                    <tr className="bg-muted/20">
                      <td className="px-4 py-2 text-muted-foreground" colSpan={2}>
                        Taxable Value (Energy Charges Subtotal)
                      </td>
                      <td className="px-4 py-2 text-right font-medium tabular-nums">
                        {formatINR(invoice.energy_charges)}
                      </td>
                    </tr>

                    <tr>
                      <td className="px-4 py-2 text-muted-foreground" colSpan={2}>
                        CGST ({invoice.cgst_percent}%) — Central Goods &amp; Services Tax
                      </td>
                      <td className="px-4 py-2 text-right tabular-nums">
                        {formatINR(invoice.cgst_amount)}
                      </td>
                    </tr>

                    <tr>
                      <td className="px-4 py-2 text-muted-foreground" colSpan={2}>
                        SGST ({invoice.sgst_percent}%) — State Goods &amp; Services Tax
                      </td>
                      <td className="px-4 py-2 text-right tabular-nums">
                        {formatINR(invoice.sgst_amount)}
                      </td>
                    </tr>

                    <tr className="bg-muted/40 font-semibold text-sm">
                      <td className="px-4 py-3 text-foreground" colSpan={2}>
                        Total Paid (incl. {invoice.gst_percent}% GST ={' '}
                        {formatINR(invoice.total_gst)})
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums text-primary text-base">
                        {formatINR(invoice.total_paid)}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>

              <p className="text-[11px] text-muted-foreground text-center">
                This is a computer-generated GST tax invoice for EV charging services (HSN/SAC
                998719). Settled via prepaid RFID wallet.
              </p>
            </div>

            <Separator className="no-print" />

            <div className="no-print flex flex-wrap items-center justify-between gap-2 px-6 py-4 bg-muted/20">
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="outline" size="sm" onClick={handleExportCsv}>
                  <FileSpreadsheet className="h-3.5 w-3.5" />
                  Export CSV
                </Button>
                <Button variant="outline" size="sm" onClick={handleExportJson}>
                  <Download className="h-3.5 w-3.5" />
                  Export JSON
                </Button>
              </div>
              <div className="flex items-center gap-2">
                <Button variant="ghost" size="sm" onClick={() => onOpenChange(false)}>
                  Close
                </Button>
                <Button size="sm" onClick={handlePrint}>
                  <Printer className="h-3.5 w-3.5" />
                  Print / Save PDF
                </Button>
              </div>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
