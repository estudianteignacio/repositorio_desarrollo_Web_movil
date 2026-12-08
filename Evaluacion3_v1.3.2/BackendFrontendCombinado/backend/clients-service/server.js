const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const crypto = require('crypto');
const Usuario = require('./models/usuario');
const { cargarSecretosDesdeVault } = require('../vaultLoader');

const app = express();
app.use(cors());
app.use(express.json());

const PORT = 8001;
const MONGO_URI = 'mongodb://localhost:27017/bdunab2';
let GATEWAY_SECRET_KEY = '';

const verifyGatewayOrigin = (req, res, next) => {
  const corrId = req.headers['x-correlation-id'] || 'SIN-CORR';
  const secret = req.headers['x-gateway-secret'];
  if (!secret || secret !== GATEWAY_SECRET_KEY) {
    console.warn(`[Clients Service] [${corrId}] BLOQUEADO (403): Acceso directo sin token válido de API Gateway.`);
    return res.status(403).json({ error: '403 Forbidden: Acceso directo denegado. Utilice el API Gateway.' });
  }
  next();
};

app.use(verifyGatewayOrigin);

function hashPassword(password) {
  return crypto.createHash('sha256').update(password).digest('hex');
}

app.post('/clients/register', async (req, res) => {
  const corrId = req.headers['x-correlation-id'] || 'SIN-CORR';
  try {
    const { nombre, apellido, correo, telefono, pass, direccion } = req.body;
    if (!nombre || !correo || !pass) {
      return res.status(400).json({ error: 'Nombre, correo y contraseña son obligatorios.' });
    }

    const existe = await Usuario.findOne({ correo });
    if (existe) {
      return res.status(409).json({ error: 'El correo ya está registrado.' });
    }

    const nuevoUsuario = new Usuario({
      nombre,
      apellido: apellido || '',
      correo,
      telefono: telefono || '',
      pass: hashPassword(pass),
      rol: 'CLIENTE',
      direcciones: direccion
        ? [{ titulo: 'Principal', detalle: direccion, esPrincipal: true }]
        : []
    });

    const guardado = await nuevoUsuario.save();
    console.log(`[Clients Service] [${corrId}] Cliente creado en MongoDB: ${correo}`);
    res.status(201).json({
      mensaje: 'Usuario registrado exitosamente',
      usuario: {
        id: guardado._id,
        nombre: guardado.nombre,
        apellido: guardado.apellido,
        correo: guardado.correo,
        telefono: guardado.telefono,
        rol: guardado.rol,
        direcciones: guardado.direcciones
      }
    });
  } catch (error) {
    console.error(`[Clients Service] [${corrId}] Error en registro: ${error.message}`);
    res.status(500).json({ error: error.message });
  }
});

app.post('/clients/login', async (req, res) => {
  const corrId = req.headers['x-correlation-id'] || 'SIN-CORR';
  try {
    const { correo, pass } = req.body;
    const usuario = await Usuario.findOne({ correo });
    if (!usuario || usuario.pass !== hashPassword(pass)) {
      console.warn(`[Clients Service] [${corrId}] Credenciales inválidas para ${correo}`);
      return res.status(401).json({ error: 'Credenciales inválidas.' });
    }

    console.log(`[Clients Service] [${corrId}] Credenciales verificadas para ${correo}`);
    res.json({
      usuario: {
        id: usuario._id,
        nombre: usuario.nombre,
        apellido: usuario.apellido,
        correo: usuario.correo,
        telefono: usuario.telefono,
        rol: usuario.rol,
        direcciones: usuario.direcciones
      }
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Listado de clientes: solo ADMIN (lo usa la query GraphQL obtenerClientes)
app.get('/clients', async (req, res) => {
  const corrId = req.headers['x-correlation-id'] || 'SIN-CORR';
  if (req.headers['x-user-role'] !== 'ADMIN') {
    console.warn(`[Clients Service] [${corrId}] BLOQUEADO (403): listado de clientes sin rol ADMIN`);
    return res.status(403).json({ error: '403 Forbidden: Solo ADMIN puede listar clientes.' });
  }
  try {
    const clientes = await Usuario.find().select('-pass').sort({ createdAt: -1 });
    console.log(`[Clients Service] [${corrId}] Listado de clientes entregado a ADMIN (${clientes.length} registros)`);
    res.json(clientes);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.get('/clients/:id', async (req, res) => {
  const corrId = req.headers['x-correlation-id'] || 'SIN-CORR';
  try {
    const userId = req.headers['x-user-id'];
    const userRole = req.headers['x-user-role'];
    if (userRole && userRole !== 'ADMIN' && String(userId) !== String(req.params.id)) {
      console.warn(`[Clients Service] [${corrId}] BLOQUEADO (403): Usuario ${userId} intentó consultar perfil ajeno ${req.params.id}`);
      return res.status(403).json({ error: '403 Forbidden: No puedes consultar datos de otro cliente.' });
    }

    const cliente = await Usuario.findById(req.params.id).select('-pass');
    if (!cliente) return res.status(404).json({ error: 'Cliente no encontrado' });
    res.json(cliente);
  } catch (error) {
    res.status(400).json({ error: 'ID inválido' });
  }
});

app.put('/clients/:id', async (req, res) => {
  const corrId = req.headers['x-correlation-id'] || 'SIN-CORR';
  try {
    const userId = req.headers['x-user-id'];
    const userRole = req.headers['x-user-role'];
    if (userRole && userRole !== 'ADMIN' && String(userId) !== String(req.params.id)) {
      console.warn(`[Clients Service] [${corrId}] BLOQUEADO (403): Usuario ${userId} intentó modificar perfil ajeno ${req.params.id}`);
      return res.status(403).json({ error: '403 Forbidden: No puedes modificar datos de otro cliente.' });
    }

    const permitidos = ['nombre', 'apellido', 'telefono', 'direcciones'];
    const cambios = {};
    for (const campo of permitidos) {
      if (req.body[campo] !== undefined) cambios[campo] = req.body[campo];
    }
    if (req.body.pass) cambios.pass = hashPassword(req.body.pass);

    const clienteActualizado = await Usuario.findByIdAndUpdate(
      req.params.id,
      cambios,
      { new: true, runValidators: true }
    ).select('-pass');
    if (!clienteActualizado) {
      return res.status(404).json({ error: 'Cliente no encontrado' });
    }
    console.log(`[Clients Service] [${corrId}] Usuario actualizado en BD (ID: ${req.params.id})`);
    res.json(clienteActualizado);
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

async function startServer() {
  const secrets = await cargarSecretosDesdeVault();
  GATEWAY_SECRET_KEY = secrets.internal_gateway_secret;
  await mongoose.connect(MONGO_URI);
  console.log('[Clients Service - Persistencia MongoDB] Conectado a bdunab2');
  app.listen(PORT, () => {
    console.log(`[Clients Service] Escuchando en http://localhost:${PORT} (Privado)`);
  });
}

startServer();