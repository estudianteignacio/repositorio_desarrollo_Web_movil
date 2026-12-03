const express = require('express');
const cors = require('cors');
const crypto = require('crypto');

let cargarSecretosDesdeVault = async () => ({});
try {
  const vaultModule = require('../vaultLoader');
  if (vaultModule && typeof vaultModule.cargarSecretosDesdeVault === 'function') {
    cargarSecretosDesdeVault = vaultModule.cargarSecretosDesdeVault;
  }
} catch (err) {
  console.warn(`[API Gateway] No se pudo importar ../vaultLoader (${err.message}). Se usará entorno/respaldo.`);
}

const app = express();
app.use(cors());
app.use(express.json({ limit: '2mb' }));

// URLs de los Microservicios Privados y Agregadores
const AUTH_URL = process.env.AUTH_URL || 'http://localhost:8000';
const CLIENTS_URL = process.env.CLIENTS_URL || 'http://localhost:8001';
const INVENTORY_URL = process.env.INVENTORY_URL || 'http://localhost:8002';
const ORDERS_URL = process.env.ORDERS_URL || 'http://localhost:8003';
const PAYMENTS_URL = process.env.PAYMENTS_URL || 'http://localhost:8004';
const GRAPHQL_URL = process.env.GRAPHQL_URL || 'http://localhost:4000/graphql';

// Secreto de integración corporativo (Service-to-Service)
let GATEWAY_SECRET_KEY = process.env.INTERNAL_GATEWAY_SECRET || '';

const getOrCreateCorrelationId = (req) => {
  const incoming = req.headers['x-correlation-id'];
  if (incoming && String(incoming).trim().length > 0) {
    return String(incoming).trim();
  }
  const suffix = crypto.randomBytes(2).toString('hex');
  return `CORR-${Date.now()}-${suffix}`;
};

const parseJwtPayloadSafe = (authHeader) => {
  try {
    if (!authHeader || typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) {
      return null;
    }
    const token = authHeader.slice(7).trim();
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    return JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
  } catch (_) {
    return null;
  }
};

const extractUserFromClaims = (sourceObj, fallbackPayload) => {
  const obj = sourceObj && typeof sourceObj === 'object' ? sourceObj : {};
  const fb = fallbackPayload && typeof fallbackPayload === 'object' ? fallbackPayload : {};

  const id = obj.id || obj.userId || obj.sub || fb.id || fb.userId || fb.sub || '';
  const email = obj.email || obj.correo || fb.email || fb.correo || '';
  const role = obj.role || obj.rol || fb.role || fb.rol || 'CLIENTE';

  return {
    id: String(id),
    email: String(email),
    role: String(role).toUpperCase()
  };
};

const verifyTokenWithAuthService = async (authHeader, corrId) => {
  if (!authHeader || typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) {
    return { valid: false, status: 401, error: '401 Unauthorized: Token Bearer requerido.' };
  }

  const token = authHeader.slice(7).trim();
  const payload = parseJwtPayloadSafe(authHeader);

  if (payload && payload.exp && Date.now() >= payload.exp * 1000) {
    return { valid: false, status: 401, error: '401 Unauthorized: Token expirado.' };
  }

  try {
    const resp = await fetch(`${AUTH_URL}/auth/verify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-gateway-secret': GATEWAY_SECRET_KEY,
        'x-gateway-validated': 'true',
        'x-correlation-id': corrId
      },
      body: JSON.stringify({ token })
    });

    if (resp.status === 404) {
      const fallbackUser = extractUserFromClaims({}, payload);
      if (!fallbackUser.email && !fallbackUser.id) {
        return { valid: false, status: 401, error: '401 Unauthorized: Token inválido.' };
      }
      return { valid: true, user: fallbackUser };
    }

    if (!resp.ok) {
      return { valid: false, status: 401, error: '401 Unauthorized: Token rechazado por Auth Service.' };
    }

    const data = await resp.json().catch(() => ({}));
    if (data && data.valid === false) {
      return { valid: false, status: 401, error: data.error || '401 Unauthorized: Token inválido o expirado.' };
    }

    const claimsSource = data.payload || data.user || data.usuario || data;
    const verifiedUser = extractUserFromClaims(claimsSource, payload);

    return {
      valid: true,
      user: verifiedUser
    };
  } catch (err) {
    return { valid: false, status: 503, error: '503 Service Unavailable: Auth Service no disponible.' };
  }
};

const requireAuth = async (req, res, next) => {
  const corrId = getOrCreateCorrelationId(req);
  res.setHeader('x-correlation-id', corrId);

  const check = await verifyTokenWithAuthService(req.headers['authorization'], corrId);
  if (!check.valid) {
    return res.status(check.status).json({ error: check.error, correlationId: corrId });
  }

  req.verifiedUser = check.user;
  return next();
};

const requireAdmin = (req, res, next) => {
  const corrId = getOrCreateCorrelationId(req);
  res.setHeader('x-correlation-id', corrId);

  const role = req.verifiedUser && req.verifiedUser.role
    ? String(req.verifiedUser.role).toUpperCase()
    : '';

  if (role !== 'ADMIN') {
    return res.status(403).json({
      error: '403 Forbidden: Se requiere rol ADMIN.',
      correlationId: corrId
    });
  }

  return next();
};

const buildForwardHeaders = (req, corrId) => {
  const forwardHeaders = {
    'Content-Type': 'application/json',
    'x-gateway-secret': GATEWAY_SECRET_KEY,
    'x-gateway-validated': 'true',
    'x-correlation-id': corrId
  };

  if (req.headers['authorization']) {
    forwardHeaders['authorization'] = req.headers['authorization'];
  }

  if (req.verifiedUser) {
    if (req.verifiedUser.id) forwardHeaders['x-user-id'] = String(req.verifiedUser.id);
    if (req.verifiedUser.email) forwardHeaders['x-user-email'] = String(req.verifiedUser.email);
    if (req.verifiedUser.role) forwardHeaders['x-user-role'] = String(req.verifiedUser.role);
  }

  return forwardHeaders;
};

const sendUpstreamFetch = async (targetUrl, req, forwardHeaders) => {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 8000);

  try {
    const hasBody = !['GET', 'DELETE', 'HEAD'].includes(req.method.toUpperCase());
    return await fetch(targetUrl, {
      method: req.method,
      headers: forwardHeaders,
      body: hasBody ? JSON.stringify(req.body ?? {}) : undefined,
      signal: controller.signal
    });
  } finally {
    clearTimeout(timeoutId);
  }
};

const sanitizeIncomingHeaders = (req) => {
  delete req.headers['x-internal-role'];
  delete req.headers['x-gateway-validated'];
  delete req.headers['x-gateway-secret'];
};

const parseAndRespondUpstream = async (response, res, corrId) => {
  const contentType = response.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    const data = await response.json().catch(() => ({}));
    return res.status(response.status).json(data);
  }

  const textData = await response.text().catch(() => '');
  return res.status(response.status).json({
    error: `El microservicio respondió con estado ${response.status} y formato no JSON`,
    details: textData.slice(0, 200),
    correlationId: corrId
  });
};

const handleUpstreamError = (error, res, corrId) => {
  const isTimeout = error && error.name === 'AbortError';
  return res.status(isTimeout ? 504 : 502).json({
    error: isTimeout
      ? 'Gateway Timeout: El microservicio privado tardó más de lo permitido en responder.'
      : 'Gateway Connection Error: Microservicio privado inaccesible o error de red.',
    details: error && error.message ? error.message : 'Error desconocido',
    correlationId: corrId
  });
};

const forwardRequest = async (baseUrl, req, res) => {
  const corrId = getOrCreateCorrelationId(req);
  res.setHeader('x-correlation-id', corrId);

  try {
    sanitizeIncomingHeaders(req);

    const rawUrl = req._gatewayTargetUrl || req.originalUrl || '/';
    const pathAndQuery = rawUrl.replace(/^\/api\/v1/, '');
    const targetUrl = baseUrl.endsWith('/graphql') && pathAndQuery.startsWith('/graphql')
      ? `${baseUrl}${pathAndQuery.slice('/graphql'.length)}`
      : `${baseUrl}${pathAndQuery}`;

    const forwardHeaders = buildForwardHeaders(req, corrId);
    const response = await sendUpstreamFetch(targetUrl, req, forwardHeaders);
    return await parseAndRespondUpstream(response, res, corrId);
  } catch (error) {
    return handleUpstreamError(error, res, corrId);
  }
};

// 1. Auth Service / Clients Service: Login en /api/v1/login
app.post('/api/v1/login', async (req, res) => {
  const corrId = getOrCreateCorrelationId(req);
  res.setHeader('x-correlation-id', corrId);

  try {
    sanitizeIncomingHeaders(req);

    const queryIndex = req.originalUrl.indexOf('?');
    const query = queryIndex >= 0 ? req.originalUrl.slice(queryIndex) : '';
    const forwardHeaders = buildForwardHeaders(req, corrId);

    const targets = [
      `${AUTH_URL}/login${query}`,
      `${AUTH_URL}/auth/login${query}`,
      `${CLIENTS_URL}/clients/login${query}`,
      `${CLIENTS_URL}/login${query}`
    ];

    let lastResponse = null;
    let lastError = null;

    for (const url of targets) {
      try {
        const resp = await sendUpstreamFetch(url, req, forwardHeaders);
        lastResponse = resp;
        if (resp.status !== 404) {
          break;
        }
      } catch (err) {
        lastError = err;
      }
    }

    if (!lastResponse && lastError) {
      return handleUpstreamError(lastError, res, corrId);
    }

    if (lastResponse.status === 404) {
      return res.status(404).json({
        error: '404 Not Found: Ningún microservicio expuso una ruta de login compatible.',
        rutasProbadas: targets,
        correlationId: corrId
      });
    }

    const contentType = lastResponse.headers.get('content-type') || '';
    if (lastResponse.ok && contentType.includes('application/json')) {
      const loginData = await lastResponse.json().catch(() => ({}));
      const userObj = loginData.usuario || loginData.user || loginData.cliente;

      if (!loginData.token && userObj) {
        try {
          const tokenResp = await fetch(`${AUTH_URL}/auth/token`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-gateway-secret': GATEWAY_SECRET_KEY,
              'x-gateway-validated': 'true',
              'x-correlation-id': corrId
            },
            body: JSON.stringify({
              id: userObj.id || userObj._id,
              correo: userObj.correo || userObj.email,
              rol: userObj.rol || userObj.role || 'CLIENTE'
            })
          });

          if (tokenResp.ok) {
            const tokenData = await tokenResp.json().catch(() => ({}));
            return res.status(lastResponse.status).json({
              ...loginData,
              token: tokenData.token || tokenData.accessToken,
              expiresIn: tokenData.expiresIn,
              usuario: userObj
            });
          } else {
            const errText = await tokenResp.text().catch(() => '');
            console.warn(`[API Gateway] Auth Service respondió ${tokenResp.status} en /auth/token: ${errText}`);
          }
        } catch (tokenErr) {
          console.warn(`[API Gateway] No se pudo obtener JWT desde Auth Service: ${tokenErr.message}`);
        }
      }

      return res.status(lastResponse.status).json(loginData);
    }

    return await parseAndRespondUpstream(lastResponse, res, corrId);
  } catch (error) {
    return handleUpstreamError(error, res, corrId);
  }
});

// Rutas /api/v1/auth y subrutas
app.all('/api/v1/auth', (req, res) => forwardRequest(AUTH_URL, req, res));
app.use('/api/v1/auth', (req, res) => {
  req._gatewayTargetUrl = `/auth${req.url}`;
  return forwardRequest(AUTH_URL, req, res);
});

// 2. Clients Service
app.all('/api/v1/clients/register', (req, res) => forwardRequest(CLIENTS_URL, req, res));
app.all('/api/v1/clients/login', (req, res) => forwardRequest(CLIENTS_URL, req, res));
app.all('/api/v1/clients', requireAuth, (req, res) => forwardRequest(CLIENTS_URL, req, res));
app.use('/api/v1/clients', requireAuth, (req, res) => {
  req._gatewayTargetUrl = `/clients${req.url}`;
  return forwardRequest(CLIENTS_URL, req, res);
});

// 3. Inventory Service (GET público; escritura requiere ADMIN)
app.get('/api/v1/products', (req, res) => forwardRequest(INVENTORY_URL, req, res));
app.use('/api/v1/products', (req, res, next) => {
  if (req.method === 'GET' || req.method === 'HEAD') {
    req._gatewayTargetUrl = `/products${req.url}`;
    return forwardRequest(INVENTORY_URL, req, res);
  }
  return requireAuth(req, res, () => requireAdmin(req, res, () => {
    req._gatewayTargetUrl = `/products${req.url}`;
    return forwardRequest(INVENTORY_URL, req, res);
  }));
});

// 4. Orders Service (requiere autenticación)
app.all('/api/v1/orders', requireAuth, (req, res) => forwardRequest(ORDERS_URL, req, res));
app.use('/api/v1/orders', requireAuth, (req, res) => {
  req._gatewayTargetUrl = `/orders${req.url}`;
  return forwardRequest(ORDERS_URL, req, res);
});

// 5. Payments Service (requiere autenticación)
app.all('/api/v1/payments', requireAuth, (req, res) => forwardRequest(PAYMENTS_URL, req, res));
app.use('/api/v1/payments', requireAuth, (req, res) => {
  req._gatewayTargetUrl = `/payments${req.url}`;
  return forwardRequest(PAYMENTS_URL, req, res);
});

// 6. GraphQL Gateway
app.all('/api/v1/graphql', requireAuth, (req, res) => {
  const corrId = getOrCreateCorrelationId(req);
  res.setHeader('x-correlation-id', corrId);

  const queryStr = req.body && typeof req.body.query === 'string' ? req.body.query : '';
  const braceDepth = queryStr.split('{').length - 1;

  if (queryStr.length > 2500 || braceDepth > 6) {
    return res.status(400).json({
      errors: [{ message: '400 Bad Request: La consulta GraphQL excede el límite permitido.' }],
      correlationId: corrId
    });
  }

  return forwardRequest(GRAPHQL_URL, req, res);
});

// Auditoría de secretos (Solo ADMIN)
app.get('/api/v1/secrets', requireAuth, requireAdmin, (req, res) => {
  const corrId = getOrCreateCorrelationId(req);
  res.setHeader('x-correlation-id', corrId);

  return res.json([
    {
      referencia: 'webpay-secret-key',
      emisor: 'Transbank Test',
      consumidor: 'payments-service',
      finalidad: 'Autorización de pagos seguros',
      ubicacionSegura: 'Vault / Environment',
      activo: true
    },
    {
      referencia: 'jwt-auth-secret',
      emisor: 'HashiCorp Vault',
      consumidor: 'auth-service',
      finalidad: 'Firma y validación de tokens JWT',
      ubicacionSegura: 'Vault KV Store',
      activo: true
    },
    {
      referencia: 'internal-gateway-secret',
      emisor: 'Vault Security',
      consumidor: 'all-microservices',
      finalidad: 'Validación Service-to-Service',
      ubicacionSegura: 'Vault KV Store / Environment',
      activo: true
    }
  ]);
});

// Healthcheck del Gateway
app.get('/health-gateway', (req, res) => {
  const corrId = getOrCreateCorrelationId(req);
  res.setHeader('x-correlation-id', corrId);

  return res.json({
    status: 'API Gateway Unificado Operando con Seguridad Service-to-Service',
    vaultLoaded: Boolean(GATEWAY_SECRET_KEY),
    correlationId: corrId
  });
});

const PORT = Number(process.env.PORT || 8090);

async function startGateway() {
  try {
    const secrets = await cargarSecretosDesdeVault();
    if (secrets && secrets.internal_gateway_secret) {
      GATEWAY_SECRET_KEY = secrets.internal_gateway_secret;
    }
  } catch (err) {
    console.warn(`[API Gateway] Advertencia al cargar secretos desde Vault: ${err.message}`);
  }

  if (!GATEWAY_SECRET_KEY) {
    if (process.env.NODE_ENV === 'production') {
      console.error('[API Gateway] ERROR: internal_gateway_secret no disponible en producción.');
      process.exit(1);
    }
    GATEWAY_SECRET_KEY = 'dev-gateway-secret-local';
    console.warn('[API Gateway] Usando clave de respaldo local para desarrollo.');
  }

  app.listen(PORT, () => {
    console.log(`API Gateway Unificado con Soporte Total en http://localhost:${PORT}`);
  });
}

startGateway();