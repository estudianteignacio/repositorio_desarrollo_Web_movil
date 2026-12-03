const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const Pago = require('./models/pago');

const app = express();
app.use(cors());
app.use(express.json());

mongoose.connect('mongodb://localhost:27017/bdunab2')
  .then(() => console.log('>>> [Payments Service] Conectado a MongoDB local'))
  .catch(err => console.error(err));

const PedidoRef = mongoose.model('PedidoRef', new mongoose.Schema({
  total: Number,
  estado: String
}, { collection: 'pedidos' }));

const INTERNAL_SECRET = process.env.INTERNAL_GATEWAY_SECRET || "sk_live_unab_gateway_secure_token_2026";

app.use((req, res, next) => {
  if (req.headers['x-gateway-secret'] !== INTERNAL_SECRET) {
    return res.status(403).json({ error: "Acceso denegado a payments-service: sin credencial interna." });
  }
  next();
});

app.post('/payments/process', async (req, res) => {
  try {
    const { pedidoId, monto, metodoPago } = req.body;
    if (!pedidoId || monto === undefined) {
      return res.status(400).json({ error: "Datos de pago incompletos." });
    }

    const pedidoReal = mongoose.Types.ObjectId.isValid(pedidoId)
      ? await PedidoRef.findById(pedidoId)
      : null;

    if (!pedidoReal) {
      return res.status(404).json({ error: "El pedido asociado no existe en el sistema." });
    }

    if (Number(monto) !== Number(pedidoReal.total)) {
      return res.status(400).json({
        error: "400 Bad Request: Manipulación de monto detectada. El pago no coincide con el total del pedido.",
        montoEnviado: Number(monto),
        totalRealPedido: pedidoReal.total
      });
    }

    const transaccionId = "TBK-" + Date.now();
    const nuevoPago = new Pago({
      pedidoId,
      monto,
      metodoPago: metodoPago || 'Webpay',
      transaccionId,
      estado: 'PAGADO'
    });

    await nuevoPago.save();
    await PedidoRef.findByIdAndUpdate(pedidoId, { estado: 'PAGADO' });

    res.status(201).json({
      mensaje: "Pago procesado exitosamente mediante pasarela externa",
      pago: nuevoPago
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.get('/payments/:pedidoId', async (req, res) => {
  try {
    const pago = await Pago.findOne({ pedidoId: req.params.pedidoId });
    if (!pago) return res.status(404).json({ error: "Registro de pago no encontrado." });
    res.json(pago);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.listen(8004, () => console.log('Payments Service corriendo en puerto 8004'));