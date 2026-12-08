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

const reservarStockGrpc = (productoId, cantidad, corrId) => new Promise((resolve, reject) => {
  const metadata = new grpc.Metadata();
  metadata.set('x-correlation-id', corrId || 'SIN-CORR');
  const deadline = new Date(Date.now() + 3000);
  client.CheckAndReserveStock({ productoId, cantidad }, metadata, { deadline }, (err, response) => {
    if (err) return reject(err);
    resolve(response);
  });
});

const liberarStockGrpc = (productoId, cantidad, corrId) => new Promise((resolve, reject) => {
  const metadata = new grpc.Metadata();
  metadata.set('x-correlation-id', corrId || 'SIN-CORR');
  const deadline = new Date(Date.now() + 3000);
  client.ReleaseStock({ productoId, cantidad }, metadata, { deadline }, (err, response) => {
    if (err) return reject(err);
    resolve(response);
  });
});

module.exports = { reservarStockGrpc, liberarStockGrpc };