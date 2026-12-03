const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const Producto = require('./models/producto');
const { cargarSecretosDesdeVault } = require('../vaultLoader');

const app = express();
app.use(cors());
app.use(express.json());

let INTERNAL_SECRET_KEY;

app.use((req, res, next) => {
  const secretHeader = req.headers['x-gateway-secret'];
  if (!secretHeader || secretHeader !== INTERNAL_SECRET_KEY) {
    console.warn(`[Inventory Service - Secretos] LLAMADA IMPEDIDA (403): Secreto interno inválido o ausente en ${req.method} ${req.originalUrl}`);
    return res.status(403).json({ error: 'Acceso Denegado: Se requiere credencial de integración válida. Prohibido acceso directo.' });
  }
  console.log(`[Inventory Service - Secretos] Secreto verificado OK. Facilitando llamada ${req.method} ${req.originalUrl}`);
  next();
});

app.get('/products', async (req, res) => {
  try {
    const { categoria } = req.query;
    let query = { activo: true };
    if (categoria && categoria !== 'todas') query.categoria = categoria;
    console.log(`[Inventory Service - Persistencia MongoDB] Consultando colección "productos" con filtro: ${JSON.stringify(query)}`);
    const productos = await Producto.find(query);
    console.log(`[Inventory Service - Persistencia MongoDB] Se obtuvieron ${productos.length} productos desde BD.`);
    res.json(productos);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.post('/products', async (req, res) => {
  try {
    const nuevo = new Producto(req.body);
    await nuevo.save();
    console.log(`[Inventory Service - Persistencia MongoDB] Producto creado en BD: ${nuevo.nombre} (ID: ${nuevo._id})`);
    res.status(201).json(nuevo);
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

app.put('/products/:id', async (req, res) => {
  try {
    const productoActualizado = await Producto.findByIdAndUpdate(
      req.params.id,
      req.body,
      { new: true, runValidators: true }
    );
    if (!productoActualizado) {
      return res.status(404).json({ error: 'Producto no encontrado' });
    }
    console.log(`[Inventory Service - Persistencia MongoDB] Producto actualizado en BD (ID: ${req.params.id})`);
    res.json(productoActualizado);
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

app.delete('/products/:id', async (req, res) => {
  try {
    const productoEliminado = await Producto.findByIdAndDelete(req.params.id);
    if (!productoEliminado) {
      return res.status(404).json({ error: 'Recurso no encontrado para eliminar' });
    }
    console.log(`[Inventory Service - Persistencia MongoDB] Producto eliminado de BD (ID: ${req.params.id})`);
    res.json({
      mensaje: 'Recurso eliminado correctamente',
      id: req.params.id
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

async function inicializarCatalogoBase() {
  const count = await Producto.countDocuments();
  if (count === 0) {
    console.log('[Inventory Service - Persistencia MongoDB] Colección vacía. Insertando catálogo inicial de Pastelería Dulce Tentación...');
    await Producto.insertMany([
      {
        nombre: 'Torta Chocolate & Manjar',
        categoria: 'frias',
        etiqueta: 'Torta Fría',
        precio: 18990,
        stock: 20,
        porciones: '15 porciones',
        iconoRendimiento: 'fa-users',
        descripcionCorta: 'Esponjoso bizcocho de cacao relleno con manjar casero y cobertura de ganache.',
        descripcionLarga: 'Esponjoso bizcocho de cacao relleno con capas de manjar artesanal y bañado en deliciosa cobertura de ganache 70% cacao. Ideal para cumpleaños.',
        imagen: 'img/torta_chocolate.jpg',
        activo: true
      },
      {
        nombre: 'Cheesecake Frutos Rojos',
        categoria: 'cheesecakes',
        etiqueta: 'Cheesecake',
        precio: 14500,
        stock: 15,
        porciones: '10 porciones',
        iconoRendimiento: 'fa-users',
        descripcionCorta: 'Cremosa base de queso crema suave con mermelada artesanal de frambuesa y mora.',
        descripcionLarga: 'Clásico cheesecake estilo New York preparado con queso crema horneado y una generosa capa superior de coulis casero de frutos rojos.',
        imagen: 'img/cheesecaked.jpg',
        activo: true
      },
      {
        nombre: 'Torta Temática Infantil',
        categoria: 'personalizadas',
        etiqueta: 'Personalizada',
        precio: 28000,
        stock: 10,
        porciones: '20 porciones',
        iconoRendimiento: 'fa-users',
        descripcionCorta: 'Diseños a elección en fondant o buttercream para celebraciones especiales.',
        descripcionLarga: 'Personalizamos la torta del personaje favorito de tu hij@. Sabores de bizcocho a elección: Vainilla, Chocolate o Red Velvet.',
        imagen: 'img/torta_infantil.jpg',
        activo: true
      },
      {
        nombre: 'Box Brownies Surtidos',
        categoria: 'mas',
        etiqueta: 'Brownies',
        precio: 9990,
        stock: 25,
        porciones: '6 Unidades',
        iconoRendimiento: 'fa-box',
        descripcionCorta: 'Caja de 6 unidades melosas con toppings de nuez, Oreo y Nutella.',
        descripcionLarga: 'Exquisitos brownies de chocolate intenso con centro meloso. Incluye toppings variados: 2 de Nutella, 2 con Nueces y 2 con Galleta Oreo.',
        imagen: 'img/brownies.jpg',
        activo: true
      }
    ]);
    console.log('[Inventory Service - Persistencia MongoDB] Catálogo inicial insertado correctamente.');
  }
}

const startGrpcServer = require('./grpcServer');

async function bootstrap() {
  const secrets = await cargarSecretosDesdeVault();
  INTERNAL_SECRET_KEY = secrets.internal_gateway_secret;

  await mongoose.connect('mongodb://localhost:27017/bdunab2');
  console.log('[Inventory Service] Conectado a MongoDB local (bdunab2)');
  await inicializarCatalogoBase();

  startGrpcServer();
  app.listen(8002, () => console.log('[Inventory Service] Corriendo en puerto 8002 con secretos de Vault'));
}

bootstrap();