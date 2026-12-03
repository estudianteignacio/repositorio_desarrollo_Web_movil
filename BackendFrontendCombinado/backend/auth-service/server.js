const express = require('express');
const cors = require('cors');
const jwt = require('jsonwebtoken');
const { cargarSecretosDesdeVault } = require('../vaultLoader');

const app = express();
app.use(cors());
app.use(express.json());

let JWT_SECRET;
let INTERNAL_SECRET;

app.use((req, res, next) => {
  const secretRecibido = req.headers['x-gateway-secret'];
  if (!secretRecibido || secretRecibido !== INTERNAL_SECRET) {
    console.warn(`[Auth Service - Seguridad] BLOQUEADO (403): Secreto interno inválido o ausente en ${req.method} ${req.originalUrl}`);
    return res.status(403).json({ error: 'Acceso denegado: Se requiere credencial interna válida.' });
  }
  console.log(`[Auth Service - Seguridad] Secreto interno verificado correctamente para ${req.method} ${req.originalUrl}`);
  next();
});

app.post('/auth/token', (req, res) => {
  const { id, correo, rol } = req.body;
  console.log(`[Auth Service] Solicitud de generación de token JWT para usuario: ${correo} (Rol: ${rol || 'CLIENTE'})`);
  if (!id || !correo) {
    return res.status(400).json({ error: 'Datos del usuario requeridos' });
  }

  const token = jwt.sign(
    { sub: id, correo, rol: rol || 'CLIENTE' },
    JWT_SECRET,
    { expiresIn: '2h' }
  );
  console.log(`[Auth Service] Token JWT emitido exitosamente para ${correo}`);
  res.json({ token, expiresIn: 7200 });
});

app.post('/auth/verify', (req, res) => {
  const { token } = req.body;
  console.log('[Auth Service] Validando autenticidad y autorización del token JWT antes del enrutamiento...');
  if (!token) {
    console.warn('Auth Service] Validación fallida: Token no proporcionado.');
    return res.status(400).json({ error: 'Token no proporcionado' });
  }

  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    console.log(`[Auth Service] Autorización APROBADA para ${decoded.correo} (Rol: ${decoded.rol})`);
    res.json({ valid: true, payload: decoded });
  } catch (err) {
    console.warn(`[Auth Service] Autorización DENEGADA: ${err.message}`);
    res.status(401).json({ valid: false, error: 'Token inválido o expirado' });
  }
});

async function bootstrap() {
  const secrets = await cargarSecretosDesdeVault();
  JWT_SECRET = secrets.jwt_secret;
  INTERNAL_SECRET = secrets.internal_gateway_secret;

  app.listen(8000, () => {
    console.log('[Auth Service] Corriendo en puerto 8000 con secretos cargados desde Vault');
  });
}

bootstrap();