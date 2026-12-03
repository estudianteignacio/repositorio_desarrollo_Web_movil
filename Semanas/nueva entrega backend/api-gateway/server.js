const express = require('express');
const cors = require('cors');
const jwt = require('jsonwebtoken');

const app = express();
app.use(cors());
app.use(express.json());

// URLs de los Microservicios Privados y Agregadores
const AUTH_URL = 'http://localhost:8000';
const CLIENTS_URL = 'http://localhost:8001';
const INVENTORY_URL = 'http://localhost:8002';
const ORDERS_URL = 'http://localhost:8003';
const PAYMENTS_URL = 'http://localhost:8004';
const GRAPHQL_URL = 'http://localhost:4000/graphql';

const { cargarSecretosDesdeVault } = require('../vaultLoader');

// Secretos cargados dinámicamente desde HashiCorp Vault al iniciar
let GATEWAY_SECRET_KEY;
let JWT_SECRET;

// Middleware 1: AuthenticationPolicy (401 si falta token o es inválido)
const authenticateJWT = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({
      error: '401 Unauthorized: Token de autenticación no proporcionado.'
    });
  }

  const token = authHeader.split(' ')[1];
  try {
    req.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch (err) {
    return res.status(401).json({
      error: '401 Unauthorized: Token inválido o expirado.'
    });
  }
};

// Middleware 2: AuthorizationPolicy (403 si el rol no coincide)
const authorizeRole = (...rolesPermitidos) => (req, res, next) => {
  if (!req.user || !rolesPermitidos.includes(req.user.rol)) {
    return res.status(403).json({
      error: `403 Forbidden: Se requiere rol ${rolesPermitidos.join(' o ')}. Tu rol actual es ${req.user?.rol || 'NINGUNO'}.`
    });
  }
  next();
};

// Reverse Proxy con inyección de x-gateway-secret
const forwardRequest = async (baseUrl, req, res) => {
  try {
    delete req.headers['x-internal-role'];
    const targetUrl = baseUrl + req.originalUrl.replace('/api/v1', '');

    const response = await fetch(targetUrl, {
      method: req.method,
      headers: {
        'Content-Type': 'application/json',
        'x-gateway-secret': GATEWAY_SECRET_KEY,
        'x-gateway-validated': 'true'
      },
      body: ['GET', 'DELETE'].includes(req.method) ? undefined : JSON.stringify(req.body)
    });

    const contentType = response.headers.get('content-type');
    if (contentType && contentType.includes('application/json')) {
      const data = await response.json();
      res.status(response.status).json(data);
    } else {
      const textData = await response.text();
      res.status(response.status).json({
        error: `El microservicio respondió con estado ${response.status} y formato no JSON`,
        details: textData.substring(0, 150)
      });
    }
  } catch (error) {
    res.status(500).json({
      error: 'Gateway Connection Error: Microservicio privado inaccesible o error de red.',
      details: error.message
    });
  }
};

// Login unificado (Clients + Auth)
app.post('/api/v1/login', async (req, res) => {
  try {
    const clientRes = await fetch(`${CLIENTS_URL}/clients/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-gateway-secret': GATEWAY_SECRET_KEY
      },
      body: JSON.stringify(req.body)
    });
    const usuario = await clientRes.json();
    if (!clientRes.ok) return res.status(clientRes.status).json(usuario);

    const authRes = await fetch(`${AUTH_URL}/auth/token`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-gateway-secret': GATEWAY_SECRET_KEY
      },
      body: JSON.stringify({
        id: usuario._id,
        correo: usuario.correo,
        rol: usuario.rol
      })
    });
    const tokenData = await authRes.json();
    res.json({ usuario: { id: usuario._id, nombre: usuario.nombre, rol: usuario.rol }, ...tokenData });
  } catch (error) {
    res.status(500).json({ error: 'Error en flujo de autenticación', details: error.message });
  }
});

// Enrutamiento y Políticas
app.post('/api/v1/clients/register', (req, res) => forwardRequest(CLIENTS_URL, req, res));
app.post('/api/v1/clients/login', (req, res) => forwardRequest(CLIENTS_URL, req, res));
app.all('/api/v1/clients*', authenticateJWT, (req, res) => forwardRequest(CLIENTS_URL, req, res));

// Bloquea emisión libre de tokens; solo permite /verify
app.post('/api/v1/auth/token', (req, res) => {
  res.status(403).json({ error: '403 Forbidden: Use /api/v1/login para autenticarse.' });
});
app.all('/api/v1/auth*', (req, res) => forwardRequest(AUTH_URL, req, res));

// Products: GET público, escrituras solo ADMIN
app.get('/api/v1/products*', (req, res) => forwardRequest(INVENTORY_URL, req, res));
app.all('/api/v1/products*', authenticateJWT, authorizeRole('ADMIN'), (req, res) => forwardRequest(INVENTORY_URL, req, res));

// Orders y Payments protegidos con JWT
app.all('/api/v1/orders*', authenticateJWT, (req, res) => forwardRequest(ORDERS_URL, req, res));
app.all('/api/v1/payments*', authenticateJWT, (req, res) => forwardRequest(PAYMENTS_URL, req, res));

// GraphQL Gateway
app.all('/api/v1/graphql', (req, res) => forwardRequest(GRAPHQL_URL, req, res));

app.get('/api/v1/secrets', async (req, res) => {
  try {
    const vaultAddr = process.env.VAULT_ADDR || 'http://127.0.0.1:8200';
    const healthRes = await fetch(`${vaultAddr}/v1/sys/health`);
    const vaultStatus = await healthRes.json();

    res.json({
      proveedor: 'HashiCorp Vault KV v2',
      estadoVault: vaultStatus.sealed === false ? 'CONECTADO Y DESSELLADO' : 'SELLADO / INACCESIBLE',
      rutaSecretos: 'secret/data/pasteleria',
      secretosCargados: [
        { referencia: 'webpay-secret-key', consumidor: 'payments-service', activo: Boolean(process.env.WEBPAY_SECRET) },
        { referencia: 'jwt-auth-secret', consumidor: 'api-gateway / auth-service', activo: Boolean(JWT_SECRET) },
        { referencia: 'internal-gateway-secret', consumidor: 'all-microservices', activo: Boolean(GATEWAY_SECRET_KEY) }
      ]
    });
  } catch (error) {
    res.status(503).json({ error: 'No se pudo consultar el estado de HashiCorp Vault', details: error.message });
  }
});

app.get('/health-gateway', (req, res) => {
  res.json({ status: 'API Gateway Unificado Operando con Seguridad Service-to-Service y JWT' });
});

const PORT = 8090;
async function bootstrap() {
  const secrets = await cargarSecretosDesdeVault();
  GATEWAY_SECRET_KEY = secrets.internal_gateway_secret;
  JWT_SECRET = secrets.jwt_secret;

  app.listen(PORT, () => {
    console.log(`API Gateway Unificado con Soporte Total y Vault en http://localhost:${PORT}`);
  });
}

bootstrap();