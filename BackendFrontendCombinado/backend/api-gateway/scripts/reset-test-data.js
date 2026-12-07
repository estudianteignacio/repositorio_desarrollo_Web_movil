const { MongoClient } = require('mongodb');
const crypto = require('crypto');

const MONGO_URI = process.env.MONGO_URI || 'mongodb://localhost:27017';
const DB_NAME = 'bdunab2';

const hash = (p) => crypto.createHash('sha256').update(p).digest('hex');

const USUARIOS_INICIALES = [
  {
    nombre: 'Admin',
    correo: 'admin@prueba.cl',
    pass: hash('Admin123'),
    rol: 'ADMIN',
    direcciones: []
  },
  {
    nombre: 'Cliente A',
    correo: 'cliente.a@prueba.cl',
    pass: hash('Prueba123'),
    rol: 'CLIENTE',
    direcciones: []
  },
  {
    nombre: 'Cliente B',
    correo: 'cliente.b@prueba.cl',
    pass: hash('Prueba123'),
    rol: 'CLIENTE',
    direcciones: []
  }
];

const PRODUCTOS_INICIALES = [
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
];

async function reset() {
  const client = new MongoClient(MONGO_URI);
  try {
    await client.connect();
    const db = client.db(DB_NAME);

    await db.collection('pedidos').deleteMany({});
    await db.collection('pagos').deleteMany({});
    await db.collection('usuarios').deleteMany({});
    await db.collection('productos').deleteMany({});

    await db.collection('usuarios').insertMany(USUARIOS_INICIALES);
    const insertedProducts = await db.collection('productos').insertMany(PRODUCTOS_INICIALES);

    console.log(
      `[Reset] Base restaurada: ${USUARIOS_INICIALES.length} usuarios, ${insertedProducts.insertedCount} productos, 0 pedidos, 0 pagos`
    );
  } catch (err) {
    console.error('[Reset] Error al restaurar base de datos:', err.message);
    process.exitCode = 1;
  } finally {
    await client.close();
  }
}

reset();