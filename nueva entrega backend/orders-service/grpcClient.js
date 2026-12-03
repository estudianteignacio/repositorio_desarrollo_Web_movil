const path = require('path');
const grpc = require('@grpc/grpc-js');
const protoLoader = require('@grpc/proto-loader');

const PROTO_PATH = path.join(__dirname, 'proto', 'inventory.proto');
const packageDefinition = protoLoader.loadSync(PROTO_PATH, {
  keepCase: true,
  longs: String,
  enums: String,
  defaults: true,
  oneofs: true
});
const inventoryProto = grpc.loadPackageDefinition(packageDefinition).inventory;

const client = new inventoryProto.InventoryService(
  'localhost:50051',
  grpc.credentials.createInsecure()
);

const reservarStockGrpc = (productoId, cantidad) => {
  return new Promise((resolve, reject) => {
    client.CheckAndReserveStock({ productoId, cantidad }, (err, response) => {
      if (err) return reject(err);
      resolve(response);
    });
  });
};

module.exports = { reservarStockGrpc };