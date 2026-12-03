const express = require('express');
const { ApolloServer } = require('@apollo/server');
const { expressMiddleware } = require('@apollo/server/express4');
const cors = require('cors');

const INTERNAL_SECRET = process.env.INTERNAL_GATEWAY_SECRET || "sk_live_unab_gateway_secure_token_2026";
const headersInternos = {
  'Content-Type': 'application/json',
  'x-gateway-secret': INTERNAL_SECRET
};

const fetchServicio = async (url) => {
  try {
    const res = await fetch(url, { headers: headersInternos });
    if (!res.ok) return [];
    return await res.json();
  } catch (error) {
    console.error(`Error consultando ${url}:`, error.message);
    return [];
  }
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
    obtenerClientes: () => fetchServicio('http://localhost:8001/clients'),
    obtenerProductos: () => fetchServicio('http://localhost:8002/products'),
    obtenerOrdenes: () => fetchServicio('http://localhost:8003/orders'),
    obtenerPagoPorPedido: async (_, { pedidoId }) => {
      try {
        const res = await fetch(`http://localhost:8004/payments/${pedidoId}`, { headers: headersInternos });
        if (!res.ok) return null;
        return await res.json();
      } catch {
        return null;
      }
    },
    verificarInventario: async (_, { productoId }) => {
      const productos = await fetchServicio('http://localhost:8002/products');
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
  const app = express();
  const server = new ApolloServer({ typeDefs, resolvers });
  await server.start();

  app.use('/graphql', cors(), express.json(), expressMiddleware(server));

  app.listen(4000, () => {
    console.log('GraphQL Gateway (Agregador REST) listo en http://localhost:4000/graphql');
  });
}

startServer();