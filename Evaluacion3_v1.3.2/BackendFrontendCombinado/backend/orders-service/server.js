const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const Pedido = require('./models/pedidos');
const { reservarStockGrpc, liberarStockGrpc } = require('./grpcClient');
const { cargarSecretosDesdeVault } = require('../vaultLoader');

const app = express();
app.use(cors());
app.use(express.json());

const PORT = 8003;
const MONGO_URI = 'mongodb://localhost:27017/bdunab2';
let GATEWAY_SECRET_KEY = '';

const ProductoRef = mongoose.model('ProductoRef', new mongoose.Schema({
  nombre: String,
  precio: Number
}, { collection: 'productos' }));

const verifyGatewayOrigin = (req, res, next) => {
  const corrId = req.headers['x-correlation-id'] || 'SIN-CORR';
  res.setHeader('x-correlation-id', corrId);
  const secret = req.headers['x-gateway-secret'];
  if (!secret || secret !== GATEWAY_SECRET_KEY) {
    console.warn(`[Orders Service] [${corrId}] BLOQUEADO (403): Acceso directo sin token válido de API Gateway.`);
    return res.status(403).json({ error: '403 Forbidden: Acceso directo denegado. Utilice el API Gateway.' });
  }
  next();
};

app.use(verifyGatewayOrigin);

// Compensación: devuelve al inventario las unidades ya reservadas
async function liberarReservas(reservas, corrId) {
  for (const r of reservas) {
    try {
      const resp = await liberarStockGrpc(r.productoId, r.cantidad, corrId);
      console.log(`[Orders Service] [${corrId}] Compensación gRPC: ${resp.mensaje} (ID: ${r.productoId}, Cant: ${r.cantidad})`);
    } catch (err) {
      console.error(`[Orders Service] [${corrId}] ERROR al liberar stock de ${r.productoId}: ${err.message}`);
    }
  }
}

app.post('/orders', async (req, res) => {
  const corrId = req.headers['x-correlation-id'] || 'SIN-CORR';
  res.setHeader('x-correlation-id', corrId);
  let reservas = [];
  try {
    console.log(`[Orders Service] [${corrId}] Nueva solicitud de creación de orden recibida.`);
    const { productos, metodoPago, direccionEnvio } = req.body;
    if (!productos || !Array.isArray(productos) || productos.length === 0) {
      return res.status(400).json({ error: 'El pedido debe contener al menos un producto.' });
    }

    const itemsNormalizados = [];
    reservas = [];
    for (const item of productos) {
      const idProd = item.productoId || item._id;
      const cantidad = Number(item.cantidad) || 1;
      if (!idProd) {
        return res.status(400).json({ error: 'Cada ítem del pedido debe incluir un productoId válido.' });
      }
      if (!Number.isFinite(cantidad) || cantidad <= 0) {
        return res.status(400).json({ error: `Cantidad inválida para producto ${item.nombre || idProd}.` });
      }

      console.log(`[Orders Service] [${corrId}] Invocando gRPC a Inventory Service para reservar stock (ID: ${idProd}, Cant: ${cantidad})...`);
      const grpcResp = await reservarStockGrpc(idProd, cantidad, corrId);
      if (!grpcResp.disponible) {
        console.warn(`[Orders Service] [${corrId}] gRPC rechazó reserva: ${grpcResp.mensaje}`);
        await liberarReservas(reservas, corrId);
        return res.status(409).json({
          error: `Stock insuficiente para ${item.nombre || idProd}: ${grpcResp.mensaje}`
        });
      }
      console.log(`[Orders Service] [${corrId}] gRPC OK: ${grpcResp.mensaje}`);
      reservas.push({ productoId: idProd, cantidad });

      const prodReal = await ProductoRef.findById(idProd);
      if (!prodReal) {
        await liberarReservas(reservas, corrId);
        return res.status(404).json({ error: `Producto ${idProd} no encontrado en catálogo.` });
      }

      itemsNormalizados.push({
        productoId: idProd,
        nombre: prodReal.nombre,
        detalle: item.detalle || 'Unidad',
        precio: prodReal.precio,
        cantidad
      });
    }

    const totalReal = itemsNormalizados.reduce((s, i) => s + i.precio * i.cantidad, 0);

    const nuevoPedido = new Pedido({
      clienteId: req.headers['x-user-id'],
      clienteEmail: req.headers['x-user-email'],
      productos: itemsNormalizados,
      total: totalReal,
      metodoPago: metodoPago || 'tarjeta',
      direccionEnvio,
      estado: 'Recibido'
    });

    const pedidoGuardado = await nuevoPedido.save();
    console.log(`[Orders Service] [${corrId}] Orden persistida en MongoDB (ID: ${pedidoGuardado._id})`);
    res.status(201).json(pedidoGuardado);
  } catch (error) {
    console.error(`[Orders Service] [${corrId}] Error al crear pedido: ${error.message}`);
    await liberarReservas(reservas, corrId);
    if (error && (error.code === 4 || error.code === 14)) {
      return res.status(503).json({ error: 'Inventario no disponible, intenta nuevamente', correlationId: corrId });
    }
    res.status(error.name === 'ValidationError' ? 400 : 500).json({ error: error.message });
  }
});

app.get('/orders', async (req, res) => {
  const corrId = req.headers['x-correlation-id'] || 'SIN-CORR';
  res.setHeader('x-correlation-id', corrId);
  try {
    const userEmail = req.headers['x-user-email'];
    const userRole = req.headers['x-user-role'];

    if (userRole && userRole !== 'ADMIN') {
      if (!req.query.clienteEmail || req.query.clienteEmail !== userEmail) {
        console.warn(`[Orders Service] [${corrId}] BLOQUEADO (403): ${userEmail} intentó consultar pedidos de ${req.query.clienteEmail || 'TODOS'}`);
        return res.status(403).json({ error: '403 Forbidden: No puedes consultar pedidos de otro usuario.' });
      }
    }

    const filtro = req.query.clienteEmail ? { clienteEmail: req.query.clienteEmail } : {};
    console.log(`[Orders Service] [${corrId}] Consultando pedidos con filtro: ${JSON.stringify(filtro)}`);
    const pedidos = await Pedido.find(filtro).sort({ createdAt: -1 });
    res.json(pedidos);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.get('/orders/:id', async (req, res) => {
  const corrId = req.headers['x-correlation-id'] || 'SIN-CORR';
  res.setHeader('x-correlation-id', corrId);
  try {
    const pedido = await Pedido.findById(req.params.id);
    if (!pedido) return res.status(404).json({ error: 'Pedido no encontrado' });

    const userEmail = req.headers['x-user-email'];
    const userRole = req.headers['x-user-role'];
    if (userRole && userRole !== 'ADMIN' && pedido.clienteEmail !== userEmail) {
      console.warn(`[Orders Service] [${corrId}] BLOQUEADO (403): ${userEmail} intentó leer pedido ajeno ${req.params.id}`);
      return res.status(403).json({ error: '403 Forbidden: No tienes permiso para ver este pedido.' });
    }

    res.json(pedido);
  } catch (error) {
    res.status(400).json({ error: 'ID inválido' });
  }
});

// Cancelación con compensación de stock (pago fallido que el cliente decide no reintentar)
app.post('/orders/:id/cancel', async (req, res) => {
  const corrId = req.headers['x-correlation-id'] || 'SIN-CORR';
  res.setHeader('x-correlation-id', corrId);
  try {
    const pedido = await Pedido.findById(req.params.id);
    if (!pedido) return res.status(404).json({ error: 'Pedido no encontrado', correlationId: corrId });

    const userEmail = req.headers['x-user-email'];
    const userRole = req.headers['x-user-role'];
    if (userRole !== 'ADMIN' && pedido.clienteEmail !== userEmail) {
      console.warn(`[Orders Service] [${corrId}] BLOQUEADO (403): ${userEmail} intentó cancelar pedido ajeno ${req.params.id}`);
      return res.status(403).json({ error: '403 Forbidden: No puedes cancelar este pedido.', correlationId: corrId });
    }

    // Cambio de estado condicional: solo una solicitud puede cancelar (evita liberar stock dos veces)
    const cancelado = await Pedido.findOneAndUpdate(
      { _id: req.params.id, estado: { $nin: ['PAGADO', 'Cancelado', 'Repartiendo', 'Entregado'] } },
      { estado: 'Cancelado' },
      { new: true }
    );
    if (!cancelado) {
      return res.status(409).json({ error: `409 Conflict: El pedido no se puede cancelar (estado ${pedido.estado}).`, correlationId: corrId });
    }

    await liberarReservas(cancelado.productos.map((p) => ({ productoId: String(p.productoId), cantidad: p.cantidad })), corrId);
    console.log(`[Orders Service] [${corrId}] Pedido ${req.params.id} cancelado y stock liberado.`);
    res.json(cancelado);
  } catch (error) {
    res.status(400).json({ error: error.message, correlationId: corrId });
  }
});

app.put('/orders/:id/status', async (req, res) => {
  const corrId = req.headers['x-correlation-id'] || 'SIN-CORR';
  res.setHeader('x-correlation-id', corrId);

  if (req.headers['x-user-role'] !== 'ADMIN') {
    return res.status(403).json({ error: '403 Forbidden: Solo ADMIN puede cambiar el estado.' });
  }

  try {
    const { estado } = req.body;
    const actualizado = await Pedido.findByIdAndUpdate(
      req.params.id,
      { estado },
      { new: true, runValidators: true }
    );
    if (!actualizado) return res.status(404).json({ error: 'Pedido no encontrado' });
    console.log(`[Orders Service] [${corrId}] Pedido ${req.params.id} actualizado a estado: ${estado}`);
    res.json(actualizado);
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

async function startServer() {
  const secrets = await cargarSecretosDesdeVault();
  GATEWAY_SECRET_KEY = secrets.internal_gateway_secret;
  await mongoose.connect(MONGO_URI);
  console.log('[Orders Service - Persistencia MongoDB] Conectado a bdunab2');
  app.listen(PORT, () => {
    console.log(`[Orders Service] Escuchando en http://localhost:${PORT} (Privado)`);
  });
}

startServer();