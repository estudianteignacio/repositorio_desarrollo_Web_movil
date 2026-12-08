const path = require('path');
const grpc = require('@grpc/grpc-js');
const protoLoader = require('@grpc/proto-loader');
const Producto = require('./models/producto');

const PROTO_PATH = path.join(__dirname, 'proto', 'inventory.proto');
const packageDefinition = protoLoader.loadSync(PROTO_PATH, {
  keepCase: true,
  longs: String,
  enums: String,
  defaults: true,
  oneofs: true
});
const inventoryProto = grpc.loadPackageDefinition(packageDefinition).inventory;

const getStock = async (call, callback) => {
  const corrId = call.metadata.get('x-correlation-id')[0] || 'SIN-CORR';
  console.log(`[Inventory gRPC] [${corrId}] GetStock solicitado para productoId=${call.request.productoId}`);
  try {
    const prod = await Producto.findById(call.request.productoId);
    if (!prod) {
      return callback(null, { productoId: call.request.productoId, nombre: 'No encontrado', stockDisponible: 0 });
    }
    callback(null, {
      productoId: String(prod._id),
      nombre: prod.nombre,
      stockDisponible: prod.stock || 0
    });
  } catch (err) {
    callback({ code: grpc.status.INTERNAL, details: err.message });
  }
};

const checkAndReserveStock = async (call, callback) => {
  const corrId = call.metadata.get('x-correlation-id')[0] || 'SIN-CORR';
  console.log(`[Inventory gRPC] [${corrId}] CheckAndReserveStock solicitado para productoId=${call.request.productoId}, cantidad=${call.request.cantidad}`);
  try {
    const { productoId, cantidad } = call.request;
    const prod = await Producto.findOneAndUpdate(
      { _id: productoId, stock: { $gte: cantidad } },
      { $inc: { stock: -cantidad } },
      { new: true }
    );
    if (!prod) {
      const actual = await Producto.findById(productoId);
      return callback(null, {
        disponible: false,
        mensaje: actual
          ? `Stock insuficiente para ${actual.nombre}. Disponible: ${actual.stock}`
          : 'Producto no existe',
        stockRestante: actual ? actual.stock : 0
      });
    }
    callback(null, {
      disponible: true,
      mensaje: 'Stock reservado vía gRPC',
      stockRestante: prod.stock
    });
  } catch (err) {
    callback({ code: grpc.status.INTERNAL, details: err.message });
  }
};

const releaseStock = async (call, callback) => {
  const corrId = call.metadata.get('x-correlation-id')[0] || 'SIN-CORR';
  const { productoId, cantidad } = call.request;
  console.log(`[Inventory gRPC] [${corrId}] ReleaseStock (compensación) para productoId=${productoId}, cantidad=${cantidad}`);
  try {
    if (!cantidad || cantidad <= 0) {
      return callback(null, { disponible: false, mensaje: 'Cantidad inválida para liberar', stockRestante: 0 });
    }
    const prod = await Producto.findOneAndUpdate(
      { _id: productoId },
      { $inc: { stock: cantidad } },
      { new: true }
    );
    if (!prod) {
      return callback(null, { disponible: false, mensaje: 'Producto no existe', stockRestante: 0 });
    }
    callback(null, { disponible: true, mensaje: 'Stock liberado vía gRPC', stockRestante: prod.stock });
  } catch (err) {
    callback({ code: grpc.status.INTERNAL, details: err.message });
  }
};

function startGrpcServer() {
  const server = new grpc.Server();
  server.addService(inventoryProto.InventoryService.service, {
    GetStock: getStock,
    CheckAndReserveStock: checkAndReserveStock,
    ReleaseStock: releaseStock
  });

  server.bindAsync('0.0.0.0:50051', grpc.ServerCredentials.createInsecure(), (err, port) => {
    if (err) return console.error('Error iniciando gRPC:', err);
    console.log(`>>> [Inventory gRPC] Servidor gRPC escuchando en puerto ${port}`);
  });
}

module.exports = startGrpcServer;