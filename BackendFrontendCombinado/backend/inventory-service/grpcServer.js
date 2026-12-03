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
  try {
    const { productoId, cantidad } = call.request;
    const prod = await Producto.findById(productoId);
    if (!prod) {
      return callback(null, { disponible: false, mensaje: 'Producto no existe', stockRestante: 0 });
    }
    if ((prod.stock || 0) < cantidad) {
      return callback(null, {
        disponible: false,
        mensaje: `Stock insuficiente para ${prod.nombre}. Disponible: ${prod.stock}`,
        stockRestante: prod.stock || 0
      });
    }
    prod.stock -= cantidad;
    await prod.save();
    callback(null, {
      disponible: true,
      mensaje: 'Stock reservado correctamente vía gRPC',
      stockRestante: prod.stock
    });
  } catch (err) {
    callback({ code: grpc.status.INTERNAL, details: err.message });
  }
};

function startGrpcServer() {
  const server = new grpc.Server();
  server.addService(inventoryProto.InventoryService.service, {
    GetStock: getStock,
    CheckAndReserveStock: checkAndReserveStock
  });

  server.bindAsync('0.0.0.0:50051', grpc.ServerCredentials.createInsecure(), (err, port) => {
    if (err) return console.error('Error iniciando gRPC:', err);
    console.log(`>>> [Inventory gRPC] Servidor gRPC escuchando en puerto ${port}`);
  });
}

module.exports = startGrpcServer;