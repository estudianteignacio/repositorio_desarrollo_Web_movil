const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const Pago = require('./models/pago');
const { cargarSecretosDesdeVault } = require('../vaultLoader');

const app = express();
app.use(cors());
app.use(express.json());

const PedidoRef = mongoose.model('PedidoRef', new mongoose.Schema({
  clienteEmail: String,
  total: Number,
  estado: String
}, { collection: 'pedidos' }));

let INTERNAL_SECRET;
let WEBPAY_SECRET;

const getCorrId = (req) => {
  const incoming = req.headers['x-correlation-id'];
  return (incoming && String(incoming).trim()) ? String(incoming).trim() : 'SIN-CORR';
};

app.use((req, res, next) => {
  const corrId = getCorrId(req);
  res.setHeader('x-correlation-id', corrId);

  const secretHeader = req.headers['x-gateway-secret'];
  if (!secretHeader || secretHeader !== INTERNAL_SECRET) {
    console.warn(`[Payments Service - Secretos] [${corrId}] LLAMADA IMPEDIDA (403): Secreto interno inválido o ausente en ${req.method} ${req.originalUrl}`);
    return res.status(403).json({ error: 'Acceso denegado a payments-service: sin credencial interna.', correlationId: corrId });
  }
  if (!WEBPAY_SECRET) {
    console.error(`[Payments Service - Secretos] [${corrId}] LLAMADA IMPEDIDA (500): WEBPAY_SECRET no disponible desde Vault.`);
    return res.status(500).json({ error: 'Secreto de pasarela Webpay no cargado desde Vault.', correlationId: corrId });
  }
  console.log(`[Payments Service - Secretos] [${corrId}] Secretos internos y WEBPAY_SECRET de Vault verificados OK. Facilitando ${req.method} ${req.originalUrl}`);
  next();
});

app.post('/payments/process', async (req, res) => {
  const corrId = getCorrId(req);
  res.setHeader('x-correlation-id', corrId);
  try {
    const { pedidoId, monto, metodoPago } = req.body;
    if (!pedidoId || monto === undefined) {
      return res.status(400).json({ error: 'Datos de pago incompletos.', correlationId: corrId });
    }

    console.log(`[Payments Service - Persistencia MongoDB] [${corrId}] Buscando pedido ${pedidoId} en colección "pedidos" para validar monto...`);
    const pedidoReal = mongoose.Types.ObjectId.isValid(pedidoId)
      ? await PedidoRef.findById(pedidoId)
      : null;

    if (!pedidoReal) {
      console.warn(`[Payments Service - Persistencia MongoDB] [${corrId}] Pedido ${pedidoId} no encontrado en BD.`);
      return res.status(404).json({ error: 'El pedido asociado no existe en el sistema.', correlationId: corrId });
    }

    if (pedidoReal.clienteEmail !== req.headers['x-user-email'] && req.headers['x-user-role'] !== 'ADMIN') {
      return res.status(403).json({ error: '403 Forbidden: El pedido no te pertenece.', correlationId: corrId });
    }

    if (pedidoReal.estado === 'Cancelado') {
      return res.status(409).json({ error: '409 Conflict: El pedido fue cancelado y su stock liberado.', correlationId: corrId });
    }

    if (pedidoReal.estado === 'PAGADO') {
      return res.status(409).json({ error: '409 Conflict: El pedido ya fue pagado.', correlationId: corrId });
    }

    if (Number(monto) !== Number(pedidoReal.total)) {
      console.warn(`[Payments Service] [${corrId}] Manipulación de monto detectada: enviado $${monto} vs BD $${pedidoReal.total}`);
      return res.status(400).json({
        error: '400 Bad Request: Manipulación de monto detectada. El pago no coincide con el total del pedido.',
        montoEnviado: Number(monto),
        totalRealPedido: pedidoReal.total,
        correlationId: corrId
      });
    }

    const transaccionId = 'TBK-' + Date.now();
    const nuevoPago = new Pago({
      pedidoId,
      monto,
      metodoPago: metodoPago || 'Webpay',
      transaccionId,
      estado: 'PAGADO'
    });

    await nuevoPago.save();
    console.log(`[Payments Service - Persistencia MongoDB] [${corrId}] Registro de pago insertado en colección "pagos" (TX: ${transaccionId})`);

    await PedidoRef.findByIdAndUpdate(pedidoId, { estado: 'PAGADO' });
    console.log(`[Payments Service - Persistencia MongoDB] [${corrId}] Pedido ${pedidoId} actualizado a estado "PAGADO" en colección "pedidos"`);

    res.status(201).json({
      mensaje: 'Pago procesado exitosamente mediante pasarela externa',
      pago: nuevoPago,
      correlationId: corrId
    });
  } catch (error) {
    console.error(`[Payments Service] [${corrId}] Error procesando pago:`, error.message);
    res.status(500).json({ error: error.message, correlationId: corrId });
  }
});

app.get('/payments/:pedidoId', async (req, res) => {
  const corrId = getCorrId(req);
  res.setHeader('x-correlation-id', corrId);
  try {
    console.log(`[Payments Service - Persistencia MongoDB] [${corrId}] Consultando pago para pedido ${req.params.pedidoId}...`);
    const pedido = mongoose.Types.ObjectId.isValid(req.params.pedidoId)
      ? await PedidoRef.findById(req.params.pedidoId)
      : null;
    if (!pedido) {
      return res.status(404).json({ error: 'Pedido no encontrado.', correlationId: corrId });
    }
    if (pedido.clienteEmail !== req.headers['x-user-email'] && req.headers['x-user-role'] !== 'ADMIN') {
      console.warn(`[Payments Service] [${corrId}] BLOQUEADO (403): ${req.headers['x-user-email']} intentó leer pago ajeno ${req.params.pedidoId}`);
      return res.status(403).json({ error: '403 Forbidden: El pedido no te pertenece.', correlationId: corrId });
    }

    const pago = await Pago.findOne({ pedidoId: req.params.pedidoId });
    if (!pago) return res.status(404).json({ error: 'Registro de pago no encontrado.', correlationId: corrId });
    res.json(pago);
  } catch (error) {
    res.status(500).json({ error: error.message, correlationId: corrId });
  }
});

async function bootstrap() {
  const secrets = await cargarSecretosDesdeVault();
  INTERNAL_SECRET = secrets.internal_gateway_secret;
  WEBPAY_SECRET = secrets.webpay_secret;

  await mongoose.connect('mongodb://localhost:27017/bdunab2');
  console.log('[Payments Service] Conectado a MongoDB local (bdunab2)');

  app.listen(8004, () => console.log('[Payments Service] Corriendo en puerto 8004 con secretos de Vault'));
}

bootstrap();