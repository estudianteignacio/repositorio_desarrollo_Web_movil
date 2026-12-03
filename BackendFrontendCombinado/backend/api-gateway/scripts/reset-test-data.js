const { MongoClient } = require('mongodb');

const MONGO_URI = process.env.MONGO_URI || 'mongodb://localhost:27017';
const DB_NAME = 'bdunab2';

async function restaurarEstadoInicial() {
  const client = new MongoClient(MONGO_URI);
  try {
    await client.connect();
    const db = client.db(DB_NAME);

    // 1. Limpiar pedidos y pagos de prueba para repetir RUN01 / RUN02
    await db.collection('pedidos').deleteMany({ clienteEmail: /prueba@gmail\.com$/i });
    await db.collection('pagos').deleteMany({ transaccionId: /^TBK-/ });

    // 2. Restaurar stock inicial conocido en productos de prueba
    await db.collection('productos').updateMany(
      { stock: { $lt: 20 } },
      { $set: { stock: 25 } }
    );

    console.log(`[Reset BD] Estado inicial restaurado en ${MONGO_URI}/${DB_NAME}.`);
  } catch (err) {
    console.error('[Reset BD] Error al restaurar estado inicial:', err.message);
    process.exitCode = 1;
  } finally {
    await client.close();
  }
}

restaurarEstadoInicial();