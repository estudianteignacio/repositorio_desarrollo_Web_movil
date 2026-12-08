// Demo del video (v1.3.2): ejecuta T01–T12 en el orden del guion.
// Uso (desde la carpeta backend):  node tests/demo-T01-T12.js
// Requisitos: Node 18 o superior, `npm run reset-db` recién ejecutado y los 7 servicios levantados.
// No imprime tokens ni contraseñas.

const readline = require('node:readline');

const GW = process.env.GATEWAY_URL || 'http://localhost:8090/api/v1';
const ORDERS_DIRECTO = 'http://localhost:8003/orders';
const GRAPHQL_DIRECTO = 'http://localhost:4000/graphql';
const CUENTAS = {
  A: { correo: 'cliente.a@prueba.cl', pass: 'Prueba123' },
  B: { correo: 'cliente.b@prueba.cl', pass: 'Prueba123' },
  ADMIN: { correo: 'admin@prueba.cl', pass: 'Admin123' }
};
const TORTA = 'Torta Chocolate & Manjar';

const color = (c, t) => `\x1b[${c}m${t}\x1b[0m`;
const verde = (t) => color('32;1', t);
const rojo = (t) => color('31;1', t);
const gris = (t) => color('90', t);
const titulo = (t) => console.log('\n' + color('35;1', `── ${t} ──`));

let ok = 0, fallas = 0;
const tokens = {};
let productoId, pedidoA, totalA, pedidoCancel, totalCancel;

async function llamar(metodo, url, { token, body, headers = {} } = {}) {
  const h = { 'Content-Type': 'application/json', ...headers };
  if (token) h.Authorization = `Bearer ${tokens[token]}`;
  try {
    const res = await fetch(url, { method: metodo, headers: h, body: body ? JSON.stringify(body) : undefined });
    const data = await res.json().catch(() => ({}));
    return { status: res.status, data };
  } catch (e) {
    return { status: 0, data: { error: e.message } };
  }
}

function revisar(id, que, esperado, r, cumple = true, detalle = '') {
  const pasa = r.status === esperado && cumple;
  pasa ? ok++ : fallas++;
  const estado = pasa ? verde(' OK  ') : rojo('FALLA');
  console.log(`[${estado}] ${id.padEnd(4)} ${que}`);
  console.log(gris(`         esperado HTTP ${esperado} · obtenido HTTP ${r.status}${detalle ? ' · ' + detalle : ''}`));
  if (!pasa && r.data && (r.data.error || r.data.errors)) {
    console.log(gris(`         respuesta: ${JSON.stringify(r.data.error || r.data.errors).slice(0, 160)}`));
  }
  return pasa;
}

function pausa(msg) {
  if (process.env.DEMO_SIN_PAUSA) return Promise.resolve();
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((res) => rl.question(color('33;1', `\n>>> ${msg}\n    Presiona Enter para continuar...`), () => { rl.close(); res(); }));
}

async function stockTorta() {
  const r = await llamar('GET', `${GW}/products`);
  const p = Array.isArray(r.data) ? r.data.find((x) => x.nombre === TORTA) : null;
  if (p) productoId = p._id;
  return p ? p.stock : undefined;
}

const pedido = (cantidad, precio) => ({
  productos: [{ productoId, nombre: TORTA, cantidad, precio }],
  metodoPago: 'tarjeta',
  direccionEnvio: 'Av. Prueba 123'
});

async function main() {
  console.log(color('36;1', `Demo T01–T12 · Pastelería v1.3.2 · gateway ${GW}`));

  titulo('Paso 2 · Servicio interno sin pasar por el gateway');
  revisar('T02', 'GET :8003/orders directo, sin secreto interno', 403, await llamar('GET', ORDERS_DIRECTO));

  titulo('Paso 3 · Gateway sin token');
  revisar('T01', 'GET /orders sin JWT', 401, await llamar('GET', `${GW}/orders`));

  titulo('Paso 4 · Login');
  revisar('T03', 'Login Cliente A con contraseña incorrecta', 401,
    await llamar('POST', `${GW}/login`, { body: { correo: CUENTAS.A.correo, pass: 'Incorrecta999' } }));
  for (const [k, nombre] of [['A', 'Cliente A'], ['B', 'Cliente B'], ['ADMIN', 'Admin']]) {
    const r = await llamar('POST', `${GW}/login`, { body: CUENTAS[k] });
    tokens[k] = r.data.token;
    revisar('T03', `Login ${nombre} con contraseña correcta`, 200, r, Boolean(r.data.token),
      r.data.token ? `token recibido (${r.data.token.slice(0, 8)}…)` : 'sin token');
  }
  if (!tokens.A || !tokens.B || !tokens.ADMIN) {
    console.log(rojo('\nNo se obtuvieron los tokens. Revisa que los servicios estén arriba y que hayas corrido npm run reset-db.'));
    process.exit(1);
  }

  titulo('Paso 5 · Rol');
  revisar('T05', 'Cliente A intenta crear un producto', 403,
    await llamar('POST', `${GW}/products`, { token: 'A', body: { nombre: 'Torta pirata', precio: 1 } }));

  titulo('Paso 6 · Stock inicial');
  const stock0 = await stockTorta();
  console.log(`         Stock de ${TORTA}: ${stock0}`);

  titulo('Paso 7 · Precio manipulado');
  let r = await llamar('POST', `${GW}/orders`, { token: 'A', body: pedido(2, 1) });
  pedidoA = r.data._id; totalA = r.data.total;
  revisar('T06', 'Pedido de 2 tortas enviando precio 1', 201, r, totalA === 37980,
    `total guardado $${totalA} (precio real 2 × $18.990)`);
  const stock1 = await stockTorta();
  console.log(`         Stock después de la reserva gRPC: ${stock1}`);
  await pausa('Paso 8: muestra en las terminales de orders e inventory el mismo CORR-ID de este pedido.');

  titulo('Paso 9 · Sin stock');
  r = await llamar('POST', `${GW}/orders`, { token: 'A', body: pedido(999, 18990) });
  const stock2 = await stockTorta();
  revisar('T08', 'Pedido de 999 tortas', 409, r, stock2 === stock1, `stock antes ${stock1}, después ${stock2}`);

  titulo('Paso 10 · Propiedad de recursos');
  revisar('T04', 'Cliente B lee el pedido de Cliente A', 403, await llamar('GET', `${GW}/orders/${pedidoA}`, { token: 'B' }));
  revisar('T04', 'Cliente B lee el pago de Cliente A', 403, await llamar('GET', `${GW}/payments/${pedidoA}`, { token: 'B' }));

  titulo('Pasos 11-12 · Pagos');
  revisar('T07', 'Pagar con monto $1', 400,
    await llamar('POST', `${GW}/payments/process`, { token: 'A', body: { pedidoId: pedidoA, monto: 1, metodoPago: 'Webpay' } }));
  revisar('T07', `Pagar con el monto correcto ($${totalA})`, 201,
    await llamar('POST', `${GW}/payments/process`, { token: 'A', body: { pedidoId: pedidoA, monto: totalA, metodoPago: 'Webpay' } }));
  revisar('T07', 'Pagar otra vez el mismo pedido', 409,
    await llamar('POST', `${GW}/payments/process`, { token: 'A', body: { pedidoId: pedidoA, monto: totalA, metodoPago: 'Webpay' } }));

  titulo('Paso 13 · Cancelar y devolver stock');
  const s0 = await stockTorta();
  r = await llamar('POST', `${GW}/orders`, { token: 'A', body: pedido(1, 18990) });
  pedidoCancel = r.data._id; totalCancel = r.data.total;
  const s1 = await stockTorta();
  r = await llamar('POST', `${GW}/orders/${pedidoCancel}/cancel`, { token: 'A', body: {} });
  const s2 = await stockTorta();
  revisar('T09', 'Cancelar un pedido no pagado devuelve el stock', 200, r, s2 === s0,
    `stock ${s0} → ${s1} al pedir → ${s2} al cancelar`);
  revisar('T09', 'Pagar el pedido cancelado', 409,
    await llamar('POST', `${GW}/payments/process`, { token: 'A', body: { pedidoId: pedidoCancel, monto: totalCancel, metodoPago: 'Webpay' } }));

  titulo('Paso 14 · Inventory caído');
  await pausa('Detén inventory-service (Ctrl+C en su terminal).');
  revisar('T10', 'Crear pedido con inventory apagado', 503,
    await llamar('POST', `${GW}/orders`, { token: 'A', body: pedido(1, 18990) }));
  await pausa('Vuelve a levantar inventory-service y espera a que diga que está corriendo.');

  titulo('Paso 15 · GraphQL');
  r = await llamar('POST', `${GW}/graphql`, { token: 'A', body: { query: '{ obtenerOrdenes { _id clienteEmail total estado } }' } });
  const ordenes = (r.data.data && r.data.data.obtenerOrdenes) || [];
  revisar('T11', 'obtenerOrdenes como Cliente A: solo sus pedidos', 200, r,
    ordenes.length > 0 && ordenes.every((o) => o.clienteEmail === CUENTAS.A.correo), `${ordenes.length} pedidos, todos de Cliente A`);
  r = await llamar('POST', `${GW}/graphql`, { token: 'A', body: { query: '{ obtenerClientes { nombre correo rol } }' } });
  const code = r.data.errors && r.data.errors[0].extensions && r.data.errors[0].extensions.code;
  revisar('T11', 'obtenerClientes como Cliente A: prohibido', 200, r, code === 'FORBIDDEN', `error GraphQL ${code}`);
  r = await llamar('POST', `${GW}/graphql`, { token: 'ADMIN', body: { query: '{ obtenerClientes { nombre correo rol } }' } });
  const clientes = (r.data.data && r.data.data.obtenerClientes) || [];
  revisar('T11', 'obtenerClientes como Admin: lista sin contraseñas', 200, r, clientes.length > 0, `${clientes.length} clientes`);
  revisar('T11', 'Consulta GraphQL demasiado profunda', 400,
    await llamar('POST', `${GW}/graphql`, { token: 'A', body: { query: '{ a { b { c { d { e { f { g } } } } } } }' } }));

  titulo('Paso 16 · GraphQL directo, sin gateway');
  revisar('T11', 'POST :4000/graphql directo con x-user-role: ADMIN inventado', 403,
    await llamar('POST', GRAPHQL_DIRECTO, { body: { query: '{ obtenerClientes { nombre } }' }, headers: { 'x-user-role': 'ADMIN' } }));

  titulo('Paso 17 · Persistencia');
  await pausa('Reinicia orders-service (Ctrl+C y vuelve a levantarlo) y espera a que conecte a MongoDB.');
  r = await llamar('GET', `${GW}/orders?clienteEmail=${encodeURIComponent(CUENTAS.A.correo)}`, { token: 'A' });
  const sigue = Array.isArray(r.data) && r.data.some((p) => p._id === pedidoA);
  revisar('T12', 'Los pedidos de Cliente A siguen después de reiniciar', 200, r, sigue, sigue ? 'pedido pagado encontrado' : 'pedido no encontrado');

  console.log('\n' + (fallas === 0 ? verde(`RESULTADO: ${ok} OK, 0 FALLAS`) : rojo(`RESULTADO: ${ok} OK, ${fallas} FALLAS`)));
  process.exit(fallas === 0 ? 0 : 1);
}

main();
