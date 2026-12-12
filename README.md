# CSMS Lab — Multi-CPO EV Charging Station Management System

A full-stack EV Charging Station Management System (CSMS) supporting **OCPP 1.6J**, **OCPP 2.0.1**, and **OCPP 2.1** simultaneously over a single WebSocket gateway, paired with real-time Time-of-Day (ToD) INR (`₹`) billing, GST (18% CGST + SGST) invoicing, prepaid RFID wallets, and a live React operator console.

---

## 1. Architecture & Monorepo Overview

```text
CSMS_LAB/
├── package.json                 # npm workspaces root ("backend", "frontend") + concurrently dev script
├── backend/
│   ├── package.json             # Express + ws + zod + better-sqlite3 (ESM, TypeScript)
│   ├── data/
│   │   └── csms.db              # Auto-created SQLite database (WAL mode, FK ON, zero ORM/Prisma)
│   └── src/
│       ├── server.ts            # HTTP server (port 8080) mounting /api + /ocpp/:chargePointId
│       ├── types.ts             # Shared backend domain types
│       ├── db/
│       │   ├── schema.sql       # 8 tables (cpo_tenants, stations, tariffs, chargers, connectors, ev_users, charging_sessions, ocpp_logs)
│       │   ├── database.ts      # better-sqlite3 init (WAL + foreign_keys=ON)
│       │   ├── seed.ts          # Idempotent demo seed on first boot (when cpo_tenants is empty)
│       │   └── repositories.ts  # Parameterized queries & atomic db.transaction() helpers
│       ├── events/
│       │   └── eventBus.ts      # Typed EventEmitter powering /api/events SSE stream
│       ├── services/
│       │   └── billingService.ts # Incremental ToD billing, 18% GST calculation, atomic wallet deduction & invoice generation
│       ├── ocpp/
│       │   ├── gateway.ts       # WebSocketServer (/ocpp/:chargePointId), subprotocol negotiation & OCPP-J frame router
│       │   ├── registry.ts      # ConnectionRegistry + 15s CALL timeout tracking + ocpp_logs persistence
│       │   └── adapters/
│       │       ├── base.ts      # Unit normalization (Wh/kWh, W/kW, SoC), remote commands & safety auto-stop
│       │       ├── ocpp16.ts    # OCPP 1.6J adapter (BootNotification auto-reg, Start/StopTransaction, MeterValues)
│       │       ├── ocpp201.ts   # OCPP 2.0.1 adapter (TransactionEvent, RequestStart/Stop, CostUpdated)
│       │       └── ocpp21.ts    # OCPP 2.1 adapter (extends 2.0.1 + SEND [6,...] frames & SetDefaultTariff)
│       └── routes/
│           └── api.ts           # zod-validated REST API + SSE /api/events
└── frontend/
    ├── package.json             # React 19 + Vite + TypeScript + Tailwind CSS + shadcn/ui + Recharts
    ├── vite.config.ts           # Port 5173, proxies /api -> http://localhost:8080 & /ocpp -> ws://localhost:8080
    └── src/
        ├── App.tsx              # App shell, CPO tenant filter, theme toggle, SSE provider
        ├── hooks/useSse.ts      # EventSource hook with auto-reconnect
        ├── lib/api.ts           # Typed API client
        ├── components/
        │   ├── Layout.tsx       # Sidebar navigation & top bar
        │   ├── SimulatorBadge.tsx # Quick-copy local & ngrok WS/WSS endpoints modal
        │   └── GstInvoiceModal.tsx # Itemized GST tax invoice (Print / CSV / JSON)
        └── pages/
            ├── OverviewPage.tsx
            ├── StationsPage.tsx
            ├── SessionsPage.tsx
            ├── TariffsUsersPage.tsx
            └── OcppInspectorPage.tsx
```

### Key Design Highlights

- **Multi-Version OCPP Gateway (`ws` on `/ocpp/:chargePointId`)**: Negotiates `Sec-WebSocket-Protocol` strictly in priority order `ocpp2.1` > `ocpp2.0.1` > `ocpp1.6` (missing or unsupported subprotocols are rejected with HTTP `400`).
  - **OCPP 1.6J**: `BootNotification` (including auto-registration for unknown IDs), `Heartbeat`, `StatusNotification`, `Authorize`, `StartTransaction`, `MeterValues` (`Wh`/`kWh`, `W`/`kW`, `SoC`), `StopTransaction`, `RemoteStartTransaction`, `RemoteStopTransaction`.
  - **OCPP 2.0.1**: `BootNotification`, `Heartbeat`, `StatusNotification` (EVSE + connector), `Authorize`, `TransactionEvent` (`Started` / `Updated` / `Ended`), `RequestStartTransaction`, `RequestStopTransaction`, and outbound `CostUpdated` ticks.
  - **OCPP 2.1**: Extends 2.0.1 with unconfirmed `SEND` frames (`[6, messageId, action, payload]`, e.g. `NotifyPeriodicEventStream`) processed without sending a response frame, plus outbound `SetDefaultTariff` push.
- **Single-File SQLite WAL Database (`better-sqlite3`, Zero ORM/Prisma)**: Automatically initializes `backend/data/csms.db` with `PRAGMA journal_mode = WAL` and `PRAGMA foreign_keys = ON`. No migration CLI or external database daemon is required.
- **Real-Time Billing, GST & Safety Auto-Stop**:
  - Incremental delta energy billing in `INR` (`₹`) with Time-of-Day peak pricing (`peak_start_hour`..`peak_end_hour`) and `18%` GST (`9%` CGST + `9%` SGST).
  - Atomic session finalization (`db.transaction`) generates sequential `INV-WB-2026-XXXX` invoice numbers and deducts `total_cost` from `ev_users.wallet_balance`.
  - Automatic safety cutoff: if a live meter tick causes `session.total_cost` to exceed the driver's `wallet_balance`, the CSMS automatically fires `RemoteStopTransaction` / `RequestStopTransaction`.
- **Express + SSE (`:8080`) & React 19 + shadcn/ui (`:5173`)**: Every charger connection, connector state transition, session meter tick, and OCPP IN/OUT JSON frame streams immediately to the UI via Server-Sent Events (`GET /api/events`).

---

## 2. Exact Setup Commands

**Prerequisites:** Node.js `v20+` (verified on Node `v22.16.0`) and `npm`. Zero Prisma, Docker, or manual SQL migration commands are needed.

```bash
# 1. Install all workspace dependencies (root, backend, and frontend)
npm install

# 2. Start both the backend (port 8080) and frontend (port 5173) together
npm run dev
```

Once running:
- **Operator Dashboard**: [http://localhost:5173](http://localhost:5173)
- **Backend REST & SSE API**: [http://localhost:8080/api/health](http://localhost:8080/api/health)
- **Local OCPP WebSocket Endpoint**: `ws://localhost:8080/ocpp/<chargePointId>`
- **SQLite Database**: auto-created and seeded at `backend/data/csms.db` on first boot.

### Useful Workspace Scripts

| Command | Description |
| :--- | :--- |
| `npm run dev` | Runs backend (`tsx watch src/server.ts` on `:8080`) and frontend (`vite` on `:5173`) concurrently |
| `npm run build` | Type-checks backend (`tsc --noEmit`) and builds frontend (`tsc -b && vite build`) |
| `npm --workspace=backend run start` | Starts the backend server without file watching (`PORT` env var supported, default `8080`) |

---

## 3. Seeded Demo Data

On first boot (when `cpo_tenants` is empty), the backend seeds:

- **CPO Tenants**:
  - `WBSEDCL Direct` (`WBSEDCL`, GSTIN `19AAACW1234F1Z5`)
  - `Kolkata Metro EV CPO` (`KMRC`, GSTIN `19AAACK5678G1Z2`)
- **Stations**:
  - `Salt Lake Sector V Hub` (WBSEDCL, Kolkata)
  - `New Town Eco Park Station` (KMRC, Kolkata)
- **Tariffs**:
  - `Standard AC Tariff`: `₹12/kWh` base & peak + `18% GST` (WBSEDCL default)
  - `DC Fast Time-of-Day Tariff`: `₹16/kWh` base, `₹22/kWh` peak (`18:00–22:00`) + `18% GST` (KMRC default)
- **Pre-registered Chargers**:
  - `WB-CP-101` — **OCPP 1.6J** (`AC`, 22 kW, 2× `Type2` connectors)
  - `WB-CP-201` — **OCPP 2.0.1** (`DC_FAST`, 60 kW, EVSE 1 `CCS2` + EVSE 2 `CHAdeMO`)
  - `WB-CP-210` — **OCPP 2.1** (`DC_FAST`, 120 kW, EVSE 1 `CCS2` + EVSE 2 `CCS2`)
- **EV Users / RFID Tags**:
  - `USER_001` (Arjun Chatterjee) — Balance `₹1500.00` (`Active`)
  - `RFID_101` (Priya Sen) — Balance `₹800.00` (`Active`)
  - `BLOCKED_99` (Suspended Account) — Balance `₹0.00` (`Blocked`)

> **Auto-registration:** Connecting any unknown `chargePointId` (e.g. `wss://<tunnel-host>/ocpp/SIM-TEST-01`) and sending `BootNotification` automatically creates the charger under the default CPO and default tariff so you can test right away.

---

## 4. Connect OCPPLab Simulators via `ngrok` (or Cloudflare Tunnel)

Because browser-based simulators like **OCPPLab** run over HTTPS, they require a secure `wss://` WebSocket URL. Expose your local port `8080` directly (you do **not** need to expose Vite on `5173`):

### Option A: `ngrok`

1. Start the CSMS stack locally:
   ```bash
   npm run dev
   ```
2. In a second terminal, expose port `8080`:
   ```bash
   ngrok http 8080
   ```
3. Copy the HTTPS forwarding hostname printed by `ngrok` (for example, `a1b2-203-0-113-10.ngrok-free.app`).

### Option B: Cloudflare Tunnel (Quick Tunnel)

```bash
cloudflared tunnel --url http://localhost:8080
```
Copy the `*.trycloudflare.com` hostname printed in the terminal.

### Connect 3 Simultaneous Simulators in OCPPLab

Open the **Connect Simulator** button in the top-right header of the CSMS UI (`SimulatorBadge`) at any time to copy formatted URLs, or enter these directly in **OCPPLab**:

| Simulator | OCPP Protocol / Subprotocol | WebSocket URL (`wss://` via tunnel, or `ws://localhost:8080` locally) |
| :--- | :--- | :--- |
| **Charger 1 (AC)** | **OCPP 1.6J** (`ocpp1.6`) | `wss://<ngrok-host>/ocpp/WB-CP-101` |
| **Charger 2 (DC Fast)** | **OCPP 2.0.1** (`ocpp2.0.1`) | `wss://<ngrok-host>/ocpp/WB-CP-201` |
| **Charger 3 (DC Fast)** | **OCPP 2.1** (`ocpp2.1`) | `wss://<ngrok-host>/ocpp/WB-CP-210` |
| **Custom Charger** | Any (`1.6` / `2.0.1` / `2.1`) | `wss://<ngrok-host>/ocpp/<CUSTOM_CP_ID>` *(auto-registers on `BootNotification`)* |

> Connect all three tabs/simulators in OCPPLab simultaneously—the gateway tracks each connection independently by `chargePointId` and negotiated protocol version.

---

## 5. 5-Minute End-to-End Test Checklist

Keep the dashboard open at [http://localhost:5173](http://localhost:5173) while driving the connected OCPPLab simulators:

1. **BootNotification & Online Status**
   - Send `BootNotification` (and optionally `Heartbeat`) from `WB-CP-101` (`1.6J`), `WB-CP-201` (`2.0.1`), and `WB-CP-210` (`2.1`).
   - **Verify in UI**: In **Stations & Chargers**, all 3 chargers show a green online heartbeat dot and their `1.6J` / `2.0.1` / `2.1` version badges. In **OCPP Inspector**, verify `IN` `BootNotification` and `OUT` `Accepted` JSON frames.
2. **Connector `Preparing`**
   - On any connected simulator, send `StatusNotification` setting Connector `1` (or EVSE `1`, Connector `1` on 2.0.1/2.1) to `Preparing`.
   - **Verify in UI**: The connector badge in **Stations & Chargers** updates in real time via SSE to `Preparing`.
3. **Blocked RFID Tag Check (`BLOCKED_99`)**
   - Send an `Authorize` call from any simulator with `idTag` / `idToken.idToken` = `BLOCKED_99`.
   - **Verify**: The CSMS responds with `Blocked` (1.6J `idTagInfo.status` / 2.0.1 & 2.1 `idTokenInfo.status`), and **OCPP Inspector** logs both the `IN` request and `OUT` `Blocked` response.
4. **Remote Start (`USER_001`)**
   - In **Stations & Chargers**, click **Remote Start** on `WB-CP-101` (or `WB-CP-201` / `WB-CP-210`), select `USER_001` (`₹1500.00`), and click **Send Remote Start**.
   - Have the simulator accept `RemoteStartTransaction` / `RequestStartTransaction` and emit `StartTransaction` (1.6J) or `TransactionEvent` with `eventType: "Started"` (2.0.1 / 2.1).
   - **Verify in UI**: Connector status flips to `Charging` and a live row appears under **Sessions & Billing → Active Sessions**.
5. **Live MeterValues & `₹` Cost Tick**
   - Send periodic `MeterValues` (1.6J) or `TransactionEvent` (`eventType: "Updated"`) frames with increasing `Energy.Active.Import.Register` (Wh or kWh), `Power.Active.Import`, and `SoC` (on DC fast chargers).
   - **Verify in UI**: **Sessions & Billing → Active Sessions** ticks live kWh, kW, SoC % (or `N/A (AC)` for AC), and `₹` total (energy + 18% GST) without refreshing. On 2.0.1 / 2.1, check **OCPP Inspector** for outbound `CostUpdated` messages sent back to the charger.
   - *(Optional OCPP 2.1 check)*: Send an unconfirmed `SEND` frame `[6, "<msgId>", "NotifyPeriodicEventStream", { ... }]` from `WB-CP-210` and verify it appears in **OCPP Inspector** with no outbound response frame.
6. **OCPP 2.1 `SetDefaultTariff` Push**
   - Go to **Tariffs & EV Users**, locate `DC Fast Time-of-Day Tariff`, and click **Push Tariff (OCPP 2.1)**.
   - **Verify**: `WB-CP-210` receives an outbound `SetDefaultTariff` call; once the simulator replies `Accepted`, **OCPP Inspector** logs both frames and the UI confirms delivery.
7. **Remote Stop, GST Invoice & Wallet Deduction**
   - Click **Remote Stop** on the active session (from **Sessions & Billing** or **Stations & Chargers**).
   - Have the simulator reply `Accepted` and send `StopTransaction` (1.6J) or `TransactionEvent` (`eventType: "Ended"`) (2.0.1 / 2.1).
   - **Verify in UI**:
     - The session moves to **Completed History & Invoices**.
     - Click **View GST Invoice** to inspect the itemized `INV-WB-2026-XXXX` receipt (Energy Charges, ToD Rate Applied, CGST 9% + SGST 9%, Total Paid, and CPO GSTIN) with Print / CSV / JSON export.
     - Go to **Tariffs & EV Users** and confirm `USER_001`'s wallet balance decreased from `₹1500.00` by the exact invoice total.

---

## 6. REST & SSE API Reference

All REST endpoints are mounted under `/api` on port `8080` (and proxied from Vite on `:5173`). Most read endpoints accept `?cpoId=<id>` for multi-CPO tenant filtering.

- **Health & Live Events**:
  - `GET /api/health`
  - `GET /api/events` *(SSE stream with 25s heartbeat; emits `charger_status`, `connector_status`, `session_started`, `session_updated`, `session_ended`, `ocpp_log`)*
  - `GET /api/overview`
- **Tenants, Stations & Chargers**:
  - `GET /api/tenants`, `POST /api/tenants`
  - `GET /api/stations`, `POST /api/stations`
  - `GET /api/chargers`, `POST /api/chargers`, `PATCH /api/chargers/:id/tariff`
  - `POST /api/chargers/:chargePointId/remote-start`
  - `POST /api/chargers/:chargePointId/remote-stop`
- **Sessions & Invoices**:
  - `GET /api/sessions` *(supports `?status=ACTIVE|COMPLETED|FAILED&cpoId=&chargerId=&limit=`)*
  - `GET /api/sessions/:id/invoice`
- **Tariffs, EV Users & OCPP Logs**:
  - `GET /api/tariffs`, `POST /api/tariffs`, `PUT /api/tariffs/:id`, `POST /api/tariffs/:id/push-21`
  - `GET /api/users`, `POST /api/users`, `POST /api/users/:id/topup`, `PATCH /api/users/:id/status`
  - `GET /api/ocpp-logs` *(supports `?chargePointId=&ocppVersion=&direction=&action=&hideHeartbeat=true&cpoId=&limit=`)*
