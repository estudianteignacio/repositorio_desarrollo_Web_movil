const express = require('express');
const { ApolloServer } = require('@apollo/server');
const { expressMiddleware } = require('@apollo/server/express4');
const { GraphQLError } = require('graphql');
const cors = require('cors');

let cargarSecretosDesdeVault = async () => ({});
try {
  const vaultModule = require('../vaultLoader');
  if (vaultModule && typeof vaultModule.cargarSecretosDesdeVault === 'function') {
    cargarSecretosDesdeVault = vaultModule.cargarSecretosDesdeVault;
  }
} catch (_) {
  // Se usará variable de entorno o Vault
}

const AUTH_URL = process.env.AUTH_URL || 'http://127.0.0.1:8000';
const CLIENTS_URL = process.env.CLIENTS_URL || 'http://127.0.0.1:8001';
const INVENTORY_URL = process.env.INVENTORY_URL || 'http://127.0.0.1:8002';
const ORDERS_URL = process.env.ORDERS_URL || 'http://127.0.0.1:8003';
const PAYMENTS_URL = process.env.PAYMENTS_URL || 'http://127.0.0.1:8004';
const PORT = Number(process.env.GRAPHQL_PORT || 4000);

let INTERNAL_SECRET = process.env.INTERNAL_GATEWAY_SECRET || '';

const getCorrId = (req) => {
  const incoming = req && req.headers ? req.headers['x-correlation-id'] : '';
  return (incoming && String(incoming).trim()) ? String(incoming).trim() : 'SIN-CORR';
};

const buildForwardHeaders = (context = {}) => {
  const corrId = context.corrId || 'SIN-CORR';
  const reqHeaders = context.reqHeaders || {};
  const headers = {
    'Content-Type': 'application/json',
    'x-gateway-secret': INTERNAL_SECRET,
    'x-gateway-validated': 'true',
    'x-correlation-id': corrId
  };
  if (reqHeaders['authorization']) headers['authorization'] = reqHeaders['authorization'];
  if (reqHeaders['x-user-id']) headers['x-user-id'] = reqHeaders['x-user-id'];
  if (reqHeaders['x-user-email']) headers['x-user-email'] = reqHeaders['x-user-email'];
  if (reqHeaders['x-user-role']) headers['x-user-role'] = reqHeaders['x-user-role'];
  return headers;
};

const fetchServicio = async (url, context = {}) => {
  let res;
  try {
    res = await fetch(url, { headers: buildForwardHeaders(context) });
  } catch (e) {
    throw new GraphQLError('Servicio no disponible', {
      extensions: { code: 'SERVICE_UNAVAILABLE', url }
    });
  }
  if (!res.ok) {
    throw new GraphQLError(`Servicio respondió ${res.status}`, {
      extensions: { code: 'UPSTREAM_ERROR', status: res.status }
    });
  }
  return res.json();
};

const typeDefs = `#graphql
  type Cliente {
    _id: String
    nombre: String
    apellido: String
    correo: String
    rol: String
  }

  type Producto {
    _id: String
    nombre: String
    precio: Float
    stock: Int
    categoria: String
  }

  type Order {
    _id: String
    clienteEmail: String
    total: Float
    estado: String
  }

  type Payment {
    _id: String
    pedidoId: String
    monto: Float
    estado: String
    transaccionId: String
  }

  type InventoryItem {
    _id: String
    productoId: String
    nombre: String
    cantidadDisponible: Int
  }

  type Query {
    obtenerClientes: [Cliente]
    obtenerProductos: [Producto]
    obtenerOrdenes: [Order]
    obtenerPagoPorPedido(pedidoId: String!): Payment
    verificarInventario(productoId: String!): InventoryItem
  }
`;

const resolvers = {
  Query: {
    obtenerClientes: (_, __, context) => {
      const reqHeaders = (context && context.reqHeaders) || {};
      if (reqHeaders['x-user-role'] !== 'ADMIN') {
        throw new GraphQLError('Forbidden', {
          extensions: { code: 'FORBIDDEN' }
        });
      }
      return fetchServicio(`${CLIENTS_URL}/clients`, context);
    },
    obtenerProductos: (_, __, context) => fetchServicio(`${INVENTORY_URL}/products`, context),
    obtenerOrdenes: (_, __, context) => {
      const reqHeaders = (context && context.reqHeaders) || {};
      const role = String(reqHeaders['x-user-role'] || '').toUpperCase();
      const email = String(reqHeaders['x-user-email'] || '').trim();

      let url = `${ORDERS_URL}/orders`;
      if (role !== 'ADMIN' && email) {
        url += `?clienteEmail=${encodeURIComponent(email)}`;
      }
      return fetchServicio(url, context);
    },
    obtenerPagoPorPedido: async (_, { pedidoId }, context) => {
      const corrId = (context && context.corrId) || 'SIN-CORR';
      try {
        const res = await fetch(`${PAYMENTS_URL}/payments/${encodeURIComponent(pedidoId)}`, {
          headers: buildForwardHeaders(context)
        });
        if (!res.ok) return null;
        return await res.json().catch(() => null);
      } catch (error) {
        console.error(`[GraphQL Gateway] [${corrId}] Error consultando pago de pedido ${pedidoId}:`, error.message);
        return null;
      }
    },
    verificarInventario: async (_, { productoId }, context) => {
      const productos = await fetchServicio(`${INVENTORY_URL}/products`, context);
      const prod = productos.find((p) => String(p._id) === String(productoId));
      return {
        _id: prod ? prod._id : 'no_encontrado',
        productoId,
        nombre: prod ? prod.nombre : 'Producto no encontrado',
        cantidadDisponible: prod ? prod.stock : 0
      };
    }
  }
};

async function startServer() {
  try {
    const secrets = await cargarSecretosDesdeVault();
    if (secrets && secrets.internal_gateway_secret) {
      INTERNAL_SECRET = secrets.internal_gateway_secret;
    }
  } catch (_) {
    // Se evaluará si INTERNAL_SECRET quedó disponible
  }

  if (!INTERNAL_SECRET) {
    console.error('[GraphQL Gateway] Error crítico: INTERNAL_GATEWAY_SECRET no está configurado ni en entorno ni en Vault.');
    process.exit(1);
  }

  const app = express();
  const server = new ApolloServer({ typeDefs, resolvers, includeStacktraceInErrorResponses: false });
  await server.start();

  app.use((req, res, next) => {
    const corrId = getCorrId(req);
    res.setHeader('x-correlation-id', corrId);
    if (req.method === 'POST') {
      console.log(`[GraphQL Gateway] [${corrId}] ${req.method} ${req.originalUrl}`);
    }
    next();
  });

  // GraphQL es privado: solo acepta llamadas del API Gateway (que ya validó el JWT
  // y puso x-user-*). Sin esto, una llamada directa a :4000 podría falsificar x-user-role.
  app.use((req, res, next) => {
    const corrId = getCorrId(req);
    if (req.headers['x-gateway-secret'] !== INTERNAL_SECRET) {
      console.warn(`[GraphQL Gateway] [${corrId}] BLOQUEADO (403): acceso directo sin secreto interno`);
      return res.status(403).json({ errors: [{ message: '403 Forbidden: Acceso directo denegado. Utilice el API Gateway.' }], correlationId: corrId });
    }
    next();
  });

  app.use(
    '/graphql',
    cors(),
    express.json(),
    expressMiddleware(server, {
      context: async ({ req }) => ({
        corrId: getCorrId(req),
        reqHeaders: req.headers || {}
      })
    })
  );

  app.listen(PORT, () => {
    console.log(`GraphQL Gateway (Agregador REST) listo en http://localhost:${PORT}/graphql`);
  });
}

startServer();