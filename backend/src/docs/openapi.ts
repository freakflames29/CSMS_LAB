export const openApiSpec = {
  openapi: '3.0.3',
  info: {
    title: 'WBSEDCL CSMS & OCPI 2.2.1 API',
    version: '1.0.0',
    description:
      'Multi-tenant EV Charging Station Management System (OCPP 1.6J / 2.0.1 / 2.1 WebSocket gateway at `/ocpp/:chargePointId`), OCPI 2.2.1 CPO Roaming APIs (`/ocpi/*`), and CSMS Admin & Real-Time SSE APIs (`/api/*`).',
  },
  servers: [
    { url: 'http://localhost:8080', description: 'Local CSMS Backend' },
  ],
  tags: [
    { name: 'OCPI 2.2.1 Discovery', description: 'OCPI version & module endpoint negotiation' },
    { name: 'OCPI 2.2.1 Locations', description: 'Stations, EVSEs, and connectors exposed as OCPI Locations' },
    { name: 'OCPI 2.2.1 Tariffs', description: 'Pricing & ToD tariffs exposed in OCPI 2.2.1 format' },
    { name: 'OCPI 2.2.1 Sessions & CDRs', description: 'Live charging sessions and finalized Charge Detail Records' },
    { name: 'OCPI 2.2.1 Tokens', description: 'RFID / eMSP token sync and real-time authorization' },
    { name: 'OCPI 2.2.1 Commands', description: 'Remote START_SESSION and STOP_SESSION commands dispatched over OCPP' },
    { name: 'CSMS Overview & Live', description: 'Health, SSE stream, and analytics KPIs' },
    { name: 'CSMS Fleet & Control', description: 'Tenants, stations, chargers, and OCPP remote commands' },
    { name: 'CSMS Billing & Logs', description: 'Sessions, GST invoices, tariffs, EV users, and OCPP wire logs' },
  ],
  components: {
    schemas: {
      OcpiEnvelope: {
        type: 'object',
        properties: {
          data: { type: 'object', nullable: true },
          status_code: { type: 'integer', example: 1000 },
          status_message: { type: 'string', example: 'Success' },
          timestamp: { type: 'string', format: 'date-time' },
        },
      },
      OcpiStartSessionRequest: {
        type: 'object',
        required: ['token', 'location_id'],
        properties: {
          response_url: { type: 'string', format: 'uri', example: 'https://emsp.example.com/ocpi/commands/callback' },
          token: {
            type: 'object',
            required: ['uid'],
            properties: {
              uid: { type: 'string', example: 'TAG-001' },
              type: { type: 'string', example: 'RFID' },
              contract_id: { type: 'string', example: 'TAG-001' },
            },
          },
          location_id: { type: 'string', example: '1' },
          evse_uid: { type: 'string', example: 'SD1' },
          connector_id: { type: 'string', example: '1' },
        },
      },
      OcpiStopSessionRequest: {
        type: 'object',
        required: ['session_id'],
        properties: {
          response_url: { type: 'string', format: 'uri' },
          session_id: { type: 'string', example: '1' },
        },
      },
      OcpiPutTokenRequest: {
        type: 'object',
        properties: {
          uid: { type: 'string', example: 'TAG-001' },
          valid: { type: 'boolean', example: true },
          issuer: { type: 'string', example: 'WBSEDCL eMSP' },
        },
      },
      RemoteStartRequest: {
        type: 'object',
        required: ['idTag'],
        properties: {
          connectorNumber: { type: 'integer', example: 1 },
          evseId: { type: 'integer', example: 1 },
          idTag: { type: 'string', example: 'TAG-001' },
        },
      },
      RemoteStopRequest: {
        type: 'object',
        properties: {
          sessionId: { type: 'integer', example: 1 },
          externalTxId: { type: 'string', example: '100001' },
        },
      },
      CreateTenantRequest: {
        type: 'object',
        required: ['name', 'code', 'gstin'],
        properties: {
          name: { type: 'string', example: 'WBSEDCL Direct' },
          code: { type: 'string', example: 'WBSEDCL' },
          gstin: { type: 'string', example: '19AAACW1234F1Z5' },
          contact_email: { type: 'string', format: 'email', example: 'ops@wbsedcl.in' },
        },
      },
      CreateStationRequest: {
        type: 'object',
        required: ['cpo_id', 'name', 'address'],
        properties: {
          cpo_id: { type: 'integer', example: 1 },
          name: { type: 'string', example: 'Sector V Charging Hub' },
          address: { type: 'string', example: 'Block EP & GP, Salt Lake' },
          city: { type: 'string', example: 'Kolkata' },
          state: { type: 'string', example: 'West Bengal' },
          latitude: { type: 'number', example: 22.5726 },
          longitude: { type: 'number', example: 88.4339 },
        },
      },
      CreateTariffRequest: {
        type: 'object',
        required: ['cpo_id', 'name', 'base_rate_per_kwh', 'peak_rate_per_kwh'],
        properties: {
          cpo_id: { type: 'integer', example: 1 },
          name: { type: 'string', example: 'DC Fast ToD Tariff' },
          currency: { type: 'string', example: 'INR' },
          base_rate_per_kwh: { type: 'number', example: 16 },
          peak_rate_per_kwh: { type: 'number', example: 22 },
          peak_start_hour: { type: 'integer', example: 18 },
          peak_end_hour: { type: 'integer', example: 22 },
          gst_percent: { type: 'number', example: 18 },
          is_default: { type: 'boolean', example: true },
        },
      },
      CreateUserRequest: {
        type: 'object',
        required: ['id_tag', 'name'],
        properties: {
          id_tag: { type: 'string', example: 'TAG-001' },
          name: { type: 'string', example: 'Driver One' },
          email: { type: 'string', format: 'email' },
          phone: { type: 'string' },
          wallet_balance: { type: 'number', example: 1000 },
        },
      },
    },
  },
  paths: {
    // ── OCPI 2.2.1 ───────────────────────────────────────────────────────
    '/ocpi/versions': {
      get: {
        tags: ['OCPI 2.2.1 Discovery'],
        summary: 'List supported OCPI versions',
        responses: { '200': { description: 'OCPI versions list' } },
      },
    },
    '/ocpi/2.2.1': {
      get: {
        tags: ['OCPI 2.2.1 Discovery'],
        summary: 'Get OCPI 2.2.1 module endpoints',
        responses: { '200': { description: 'OCPI 2.2.1 endpoint directory' } },
      },
    },
    '/ocpi/2.2.1/locations': {
      get: {
        tags: ['OCPI 2.2.1 Locations'],
        summary: 'List all OCPI Locations (Stations, EVSEs, Connectors)',
        responses: { '200': { description: 'Array of OCPI Location objects' } },
      },
    },
    '/ocpi/2.2.1/locations/{locationId}': {
      get: {
        tags: ['OCPI 2.2.1 Locations'],
        summary: 'Get a single OCPI Location',
        parameters: [
          { name: 'locationId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': { description: 'OCPI Location object' },
          '404': { description: 'Unknown location (OCPI status 2003)' },
        },
      },
    },
    '/ocpi/2.2.1/locations/{locationId}/{evseUid}': {
      get: {
        tags: ['OCPI 2.2.1 Locations'],
        summary: 'Get a single OCPI EVSE by ChargePoint ID',
        parameters: [
          { name: 'locationId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'evseUid', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': { description: 'OCPI EVSE object' },
          '404': { description: 'Unknown EVSE' },
        },
      },
    },
    '/ocpi/2.2.1/tariffs': {
      get: {
        tags: ['OCPI 2.2.1 Tariffs'],
        summary: 'List all OCPI Tariffs',
        responses: { '200': { description: 'Array of OCPI Tariff objects' } },
      },
    },
    '/ocpi/2.2.1/sessions': {
      get: {
        tags: ['OCPI 2.2.1 Sessions & CDRs'],
        summary: 'List active and historical OCPI Sessions',
        responses: { '200': { description: 'Array of OCPI Session objects' } },
      },
    },
    '/ocpi/2.2.1/cdrs': {
      get: {
        tags: ['OCPI 2.2.1 Sessions & CDRs'],
        summary: 'List finalized Charge Detail Records (CDRs)',
        responses: { '200': { description: 'Array of OCPI CDR objects' } },
      },
    },
    '/ocpi/2.2.1/tokens': {
      get: {
        tags: ['OCPI 2.2.1 Tokens'],
        summary: 'List RFID / eMSP Tokens',
        responses: { '200': { description: 'Array of OCPI Token objects' } },
      },
    },
    '/ocpi/2.2.1/tokens/{countryCode}/{partyId}/{tokenUid}': {
      put: {
        tags: ['OCPI 2.2.1 Tokens'],
        summary: 'Create or update an OCPI Token',
        parameters: [
          { name: 'countryCode', in: 'path', required: true, schema: { type: 'string', default: 'IN' } },
          { name: 'partyId', in: 'path', required: true, schema: { type: 'string', default: 'EMP' } },
          { name: 'tokenUid', in: 'path', required: true, schema: { type: 'string' } },
        ],
        requestBody: {
          required: false,
          content: {
            'application/json': { schema: { $ref: '#/components/schemas/OcpiPutTokenRequest' } },
          },
        },
        responses: { '200': { description: 'Created/updated OCPI Token' } },
      },
    },
    '/ocpi/2.2.1/tokens/{tokenUid}/authorize': {
      post: {
        tags: ['OCPI 2.2.1 Tokens'],
        summary: 'Real-time Token authorization check',
        parameters: [
          { name: 'tokenUid', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: 'OCPI AuthorizationInfo (ALLOWED / BLOCKED)' } },
      },
    },
    '/ocpi/2.2.1/commands/START_SESSION': {
      post: {
        tags: ['OCPI 2.2.1 Commands'],
        summary: 'Dispatch START_SESSION via OCPP RemoteStartTransaction / RequestStartTransaction',
        requestBody: {
          required: true,
          content: {
            'application/json': { schema: { $ref: '#/components/schemas/OcpiStartSessionRequest' } },
          },
        },
        responses: { '200': { description: 'OCPI CommandResponse (ACCEPTED / REJECTED / UNKNOWN_LOCATION)' } },
      },
    },
    '/ocpi/2.2.1/commands/STOP_SESSION': {
      post: {
        tags: ['OCPI 2.2.1 Commands'],
        summary: 'Dispatch STOP_SESSION via OCPP RemoteStopTransaction / RequestStopTransaction',
        requestBody: {
          required: true,
          content: {
            'application/json': { schema: { $ref: '#/components/schemas/OcpiStopSessionRequest' } },
          },
        },
        responses: { '200': { description: 'OCPI CommandResponse (ACCEPTED / UNKNOWN_SESSION / REJECTED)' } },
      },
    },

    // ── CSMS Admin & Telemetry REST APIs ─────────────────────────────────
    '/api/health': {
      get: {
        tags: ['CSMS Overview & Live'],
        summary: 'Backend health & active WebSocket count',
        responses: { '200': { description: 'Server status JSON' } },
      },
    },
    '/api/events': {
      get: {
        tags: ['CSMS Overview & Live'],
        summary: 'Server-Sent Events (SSE) live stream',
        parameters: [{ name: 'cpoId', in: 'query', schema: { type: 'integer' } }],
        responses: { '200': { description: 'text/event-stream live updates' } },
      },
    },
    '/api/overview': {
      get: {
        tags: ['CSMS Overview & Live'],
        summary: 'Overview KPIs, station breakdown, connector status, active sessions',
        parameters: [{ name: 'cpoId', in: 'query', schema: { type: 'integer' } }],
        responses: { '200': { description: 'OverviewResponse JSON' } },
      },
    },
    '/api/tenants': {
      get: {
        tags: ['CSMS Fleet & Control'],
        summary: 'List CPO tenants',
        responses: { '200': { description: 'Array of CpoTenant' } },
      },
      post: {
        tags: ['CSMS Fleet & Control'],
        summary: 'Create a CPO tenant',
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/CreateTenantRequest' } } },
        },
        responses: { '201': { description: 'Created CpoTenant' } },
      },
    },
    '/api/stations': {
      get: {
        tags: ['CSMS Fleet & Control'],
        summary: 'List stations',
        parameters: [{ name: 'cpoId', in: 'query', schema: { type: 'integer' } }],
        responses: { '200': { description: 'Array of StationWithDetails' } },
      },
      post: {
        tags: ['CSMS Fleet & Control'],
        summary: 'Create a station',
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/CreateStationRequest' } } },
        },
        responses: { '201': { description: 'Created StationWithDetails' } },
      },
    },
    '/api/chargers': {
      get: {
        tags: ['CSMS Fleet & Control'],
        summary: 'List chargers and connectors',
        parameters: [{ name: 'cpoId', in: 'query', schema: { type: 'integer' } }],
        responses: { '200': { description: 'Array of ChargerWithDetails' } },
      },
    },
    '/api/chargers/{chargePointId}/remote-start': {
      post: {
        tags: ['CSMS Fleet & Control'],
        summary: 'Send OCPP RemoteStartTransaction (1.6) / RequestStartTransaction (2.0.1/2.1)',
        parameters: [{ name: 'chargePointId', in: 'path', required: true, schema: { type: 'string' } }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/RemoteStartRequest' } } },
        },
        responses: { '200': { description: 'Charger command acknowledgment' } },
      },
    },
    '/api/chargers/{chargePointId}/remote-stop': {
      post: {
        tags: ['CSMS Fleet & Control'],
        summary: 'Send OCPP RemoteStopTransaction (1.6) / RequestStopTransaction (2.0.1/2.1)',
        parameters: [{ name: 'chargePointId', in: 'path', required: true, schema: { type: 'string' } }],
        requestBody: {
          required: false,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/RemoteStopRequest' } } },
        },
        responses: { '200': { description: 'Charger command acknowledgment' } },
      },
    },
    '/api/sessions': {
      get: {
        tags: ['CSMS Billing & Logs'],
        summary: 'List charging sessions',
        parameters: [
          { name: 'status', in: 'query', schema: { type: 'string', enum: ['ACTIVE', 'COMPLETED', 'FAILED'] } },
          { name: 'cpoId', in: 'query', schema: { type: 'integer' } },
        ],
        responses: { '200': { description: 'Array of ChargingSessionWithDetails' } },
      },
    },
    '/api/sessions/{id}/invoice': {
      get: {
        tags: ['CSMS Billing & Logs'],
        summary: 'Get itemized GST invoice (CGST 9% + SGST 9%) for a completed session',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer' } }],
        responses: { '200': { description: 'GstInvoice JSON' } },
      },
    },
    '/api/tariffs': {
      get: {
        tags: ['CSMS Billing & Logs'],
        summary: 'List tariffs',
        parameters: [{ name: 'cpoId', in: 'query', schema: { type: 'integer' } }],
        responses: { '200': { description: 'Array of TariffWithCpo' } },
      },
      post: {
        tags: ['CSMS Billing & Logs'],
        summary: 'Create a tariff',
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/CreateTariffRequest' } } },
        },
        responses: { '201': { description: 'Created TariffWithCpo' } },
      },
    },
    '/api/tariffs/{id}/push-21': {
      post: {
        tags: ['CSMS Billing & Logs'],
        summary: 'Push SetDefaultTariff to connected OCPP 2.1 chargers on this tariff',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer' } }],
        responses: { '200': { description: 'Push status per charger' } },
      },
    },
    '/api/users': {
      get: {
        tags: ['CSMS Billing & Logs'],
        summary: 'List EV users / RFID tags',
        responses: { '200': { description: 'Array of EvUser' } },
      },
      post: {
        tags: ['CSMS Billing & Logs'],
        summary: 'Create EV user / RFID tag',
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/CreateUserRequest' } } },
        },
        responses: { '201': { description: 'Created EvUser' } },
      },
    },
    '/api/ocpp-logs': {
      get: {
        tags: ['CSMS Billing & Logs'],
        summary: 'Query persisted OCPP wire frames',
        parameters: [
          { name: 'chargePointId', in: 'query', schema: { type: 'string' } },
          { name: 'ocppVersion', in: 'query', schema: { type: 'string', enum: ['1.6', '2.0.1', '2.1'] } },
          { name: 'direction', in: 'query', schema: { type: 'string', enum: ['IN', 'OUT'] } },
          { name: 'hideHeartbeat', in: 'query', schema: { type: 'boolean' } },
          { name: 'limit', in: 'query', schema: { type: 'integer', default: 200 } },
        ],
        responses: { '200': { description: 'Array of OcppLog' } },
      },
    },
  },
} as const;
