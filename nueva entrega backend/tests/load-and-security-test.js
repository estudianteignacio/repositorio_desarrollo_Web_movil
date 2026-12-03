const assert = require('node:assert');

const GATEWAY = 'http://localhost:8090/api/v1';

async function ejecutarPruebas() {
  console.log('1. Prueba funcional: Catálogo público (200)...');
  const resPub = await fetch(`${GATEWAY}/products`);
  assert.strictEqual(resPub.status, 200);

  console.log('2. Prueba seguridad: Órdenes sin token (401)...');
  const res401 = await fetch(`${GATEWAY}/orders`);
  assert.strictEqual(res401.status, 401);

  console.log('3. Prueba seguridad: Acceso directo a orders-service sin secreto (403)...');
  const res403Direct = await fetch('http://localhost:8003/orders');
  assert.strictEqual(res403Direct.status, 403);

  console.log('4. Prueba de carga: 100 peticiones concurrentes a GET /products...');
  const inicio = Date.now();
  const peticiones = Array.from({ length: 100 }, () => fetch(`${GATEWAY}/products`));
  const resultados = await Promise.all(peticiones);
  const duracion = Date.now() - inicio;

  const exitosas = resultados.filter(r => r.status === 200).length;
  console.log(`   -> Completadas: ${exitosas}/100 en ${duracion} ms (${(100 / (duracion / 1000)).toFixed(1)} req/s)`);
  assert.strictEqual(exitosas, 100);

  console.log('✅ TODAS LAS PRUEBAS FUNCIONALES, DE SEGURIDAD Y DE CARGA PASARON.');
}

ejecutarPruebas().catch(err => {
  console.error('❌ Falló una prueba:', err);
  process.exit(1);
});