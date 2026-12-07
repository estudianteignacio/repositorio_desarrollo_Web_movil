# Pastelería Dulce Tentación — Arquitectura de Microservicios y Frontend Integrado (v1.3)

**Evaluación 3 — Desarrollo Web y Móvil (NCR: 8480)**  
**Versión Final:** `v1.3` (carpeta raíz `BackendFrontendConectado`, servicios en `BackendFrontendConectado/backend` y vistas en `BackendFrontendConectado/frontend`)  
**Integrantes:** Francisca Veliz | Ignacio Figueroa Pino  
**Docente:** Ernesto Vivanco Tapia  

---

## 1. Descripción General y Arquitectura

Plataforma web de comercio electrónico para **Pastelería Dulce Tentación**, implementada bajo una arquitectura distribuida de microservicios gobernada por un **API Gateway** único, con gestión dinámica y obligatoria de secretos mediante **HashiCorp Vault**, comunicación síncrona de alto rendimiento mediante **gRPC** para la reserva atómica de inventario, agregación de consultas mediante **GraphQL** y trazabilidad distribuida extremo a extremo mediante encabezados **`X-Correlation-ID`**.

### Estructura de Carpetas del Proyecto

```text
BackendFrontendConectado/
├── backend/
│   ├── api-gateway/           # Gateway HTTP (8090) + scripts/reset-test-data.js
│   ├── auth-service/          # Emisión y verificación JWT (8000)
│   ├── clients-service/       # Gestión de clientes y autenticación (8001)
│   ├── inventory-service/     # Catálogo HTTP (8002) + servidor gRPC (50051)
│   ├── orders-service/        # Gestión de pedidos y cliente gRPC (8003)
│   ├── payments-service/      # Procesamiento y validación de pagos (8004)
│   ├── graphql-gateway/       # Orquestador Apollo GraphQL (4000)
│   ├── tests/                 # Suite de pruebas load-and-security-test.js
│   └── vaultLoader.js         # Cliente compartido para HashiCorp Vault
└── frontend/
    ├── js/api.js              # Interceptor global fetch (manejo de 401/sesión expirada)
    ├── img/                   # Recursos gráficos
    └── *.html                 # Inicio, productos, carrito, login, Usuario, Nosotros, admin
```

### Topología de Servicios y Puertos

| Componente / Servicio | Puerto / Protocolo | Responsabilidad Principal |
| :--- | :---: | :--- |
| **API Gateway** (`backend/api-gateway`) | `8090` (HTTP) | Punto de entrada único, generación/propagación de `X-Correlation-ID`, verificación remota de JWT contra `auth-service`, control de acceso RBAC y proxy reverso. |
| **Auth Service** (`backend/auth-service`) | `8000` (HTTP) | Emisión y verificación criptográfica de tokens JWT usando secreto dinámico desde HashiCorp Vault (`POST /auth/verify`). |
| **Clients Service** (`backend/clients-service`) | `8001` (HTTP) | Registro de usuarios (`CLIENTE`), hash SHA-256 de contraseñas, validación de credenciales, listado para `ADMIN` y actualización restringida de perfiles/direcciones. |
| **Inventory Service** (`backend/inventory-service`) | `8002` (HTTP)<br>`50051` (gRPC) | Catálogo público de productos, filtrado por categoría, CRUD administrativo y servidor gRPC atómico (`findOneAndUpdate`) para reserva/descuento de stock con trazabilidad `x-correlation-id`. |
| **Orders Service** (`backend/orders-service`) | `8003` (HTTP) | Creación de órdenes con cálculo de total real desde MongoDB (`productos`), cliente gRPC con *deadline* (3s) hacia Inventory Service y consulta filtrada por propietario o rol `ADMIN`. |
| **Payments Service** (`backend/payments-service`) | `8004` (HTTP) | Procesamiento simulado de pagos (doble de prueba Webpay `TBK-...`), validación de propiedad (`403`), bloqueo de pagos duplicados (`409` + índice único `pedidoId`) e integridad de montos (`400`). |
| **GraphQL Gateway** (`backend/graphql-gateway`) | `4000` (HTTP) | Orquestación y agregación de consultas combinadas (`obtenerProductos`, `obtenerOrdenes` filtradas por usuario, `obtenerClientes` restringido a `ADMIN`) con propagación explícita de errores upstream. |
| **HashiCorp Vault** | `8200` (HTTP) | Almacenamiento centralizado de secretos en `secret/pasteleria` (KV v2). |
| **MongoDB** | `27017` (TCP) | Persistencia documental local en la base de datos `bdunab2` (`usuarios`, `productos`, `pedidos`, `pagos`). |

---

## 2. Alcance y Dependencias (Reales vs. Simuladas)

* **Componentes Reales:** Frontend responsivo (`HTML/CSS/JS` con interceptor `frontend/js/api.js`), 7 microservicios en Node.js, base de datos local MongoDB (`bdunab2`), gestor de secretos HashiCorp Vault (KV v2), comunicación gRPC real (`50051`) y agregación GraphQL (`4000`).
* **Doble de Prueba (Simulador):** La pasarela de pago en `payments-service` opera como un simulador controlado que valida propiedad del pedido, estado previo, monto real contra MongoDB y genera códigos de transacción ficticios con prefijo `TBK-...` (no conecta con Transbank productivo).
* **Analítica:** No aplica como motor independiente; las métricas operativas del cliente se consolidan mediante GraphQL sobre los servicios transaccionales.

---

## 3. Requisitos Previos

* **Node.js** v18 o superior y `npm`.
* **MongoDB Community Server** ejecutándose localmente en `mongodb://localhost:27017` (opcional: MongoDB Compass para inspección visual).
* **HashiCorp Vault** CLI instalado y disponible en el `PATH`.

---

## 4. Configuración del Entorno (Gestión Obligatoria de Secretos)

> **Importante:** Este proyecto **no contiene secretos ni tokens hardcodeados en el código fuente** (ni valores de respaldo por defecto). Todos los microservicios exigen `VAULT_TOKEN` (y `INTERNAL_GATEWAY_SECRET` en `graphql-gateway`) y abortan su arranque con `process.exit(1)` si HashiCorp Vault no está disponible o faltan secretos en `secret/pasteleria`.

### Paso 1: Iniciar MongoDB y HashiCorp Vault

1. Asegúrese de que el servicio de **MongoDB** esté activo en `mongodb://localhost:27017`.
2. En una terminal, inicie **HashiCorp Vault** en modo desarrollo local (usando un token de prueba local de su elección):

```bash
vault server -dev -dev-root-token-id="TOKEN_DESARROLLO_LOCAL"
```

3. En otra terminal, configure las variables de entorno y cargue los secretos en la ruta `secret/pasteleria`:

```bash
export VAULT_ADDR="http://127.0.0.1:8200"
export VAULT_TOKEN="TOKEN_DESARROLLO_LOCAL"

vault kv put secret/pasteleria \
  internal_gateway_secret="SECRETO_INTERNO_GATEWAY_DEMO" \
  jwt_secret="SECRETO_FIRMA_JWT_DEMO" \
  webpay_secret="SECRETO_SIMULADOR_WEBPAY_DEMO"
```

*(En PowerShell de Windows, utilice `$env:VAULT_ADDR="http://127.0.0.1:8200"` y `$env:VAULT_TOKEN="TOKEN_DESARROLLO_LOCAL"`).*

### Paso 2: Instalación de Dependencias

Sitúese en `BackendFrontendConectado/backend` e instale las dependencias de cada microservicio (incluyendo `api-gateway`, donde reside `scripts/reset-test-data.js` con `"mongodb": "^6.0.0"`):

```bash
cd BackendFrontendConectado/backend

for dir in auth-service clients-service inventory-service orders-service payments-service graphql-gateway api-gateway; do
  (cd "$dir" && npm install)
done
```

---

## 5. Orden de Arranque Reproducible

En cada terminal donde inicie un microservicio dentro de `BackendFrontendConectado/backend`, exporte previamente `VAULT_ADDR` y `VAULT_TOKEN` (y `INTERNAL_GATEWAY_SECRET` en el caso de `graphql-gateway` si desea proveerlo también por entorno) y ejecute `node server.js` respetando el siguiente orden:

1. **Auth Service (`8000`):**
   ```bash
   cd BackendFrontendConectado/backend/auth-service && node server.js
   ```
2. **Clients Service (`8001`):**
   ```bash
   cd BackendFrontendConectado/backend/clients-service && node server.js
   ```
3. **Inventory Service (`8002` HTTP / `50051` gRPC):**
   ```bash
   cd BackendFrontendConectado/backend/inventory-service && node server.js
   ```
4. **Orders Service (`8003`):**
   ```bash
   cd BackendFrontendConectado/backend/orders-service && node server.js
   ```
5. **Payments Service (`8004`):**
   ```bash
   cd BackendFrontendConectado/backend/payments-service && node server.js
   ```
6. **GraphQL Gateway (`4000`):**
   ```bash
   cd BackendFrontendConectado/backend/graphql-gateway && node server.js
   ```
7. **API Gateway (`8090`):**
   ```bash
   cd BackendFrontendConectado/backend/api-gateway && node server.js
   ```
8. **Frontend Estático (`BackendFrontendConectado/frontend`):**
   Servir la carpeta `BackendFrontendConectado/frontend` (por ejemplo, con VS Code Live Server en `http://127.0.0.1:5500` o `npx http-server BackendFrontendConectado/frontend -p 5500`) apuntando todas las peticiones API a `http://localhost:8090/api/v1`.

---

## 6. Cuentas de Prueba y Restauración de Datos (Reset)

### Restauración del Estado Inicial (`bdunab2`) y Creación de Cuentas

Como el endpoint público de registro (`POST /api/v1/clients/register`) crea usuarios únicamente con rol `CLIENTE` por seguridad, el script de restauración inicializa automáticamente las colecciones de prueba en `bdunab2`, restablece el stock del catálogo y crea tanto las cuentas `CLIENTE` como la cuenta `ADMIN`:

```bash
cd BackendFrontendConectado/backend
node api-gateway/scripts/reset-test-data.js
```

### Cuentas de Prueba Provisionadas por el Script de Reset

| Rol | Correo Electrónico | Contraseña | Permisos Validados |
| :--- | :--- | :--- | :--- |
| **CLIENTE** | `cliente.a@prueba.cl` | `Prueba123` | Navegación de catálogo, carrito aislado, compra end-to-end, consulta de pedidos propios y reintento de pago sin duplicar orden. Bloqueado (`403`) en rutas `ADMIN` y recursos ajenos. |
| **CLIENTE B** | `cliente.b@prueba.cl` | `Prueba123` | Cuenta secundaria para pruebas de aislamiento horizontal (verificación `403 Forbidden` al intentar leer/pagar pedidos o perfiles de `cliente.a@prueba.cl`). |
| **ADMIN** | `admin@prueba.cl` | `Admin123` | Acceso total a gestión de productos (`admin.html`: crear, editar, eliminar stock), consulta global de usuarios/órdenes y cambio de estado de pedidos (`PUT /orders/:id/status`). |

---

## 7. Ejecución de Pruebas Automatizadas y Verificación

### 7.1 Suite Automatizada (`BackendFrontendConectado/backend/tests/load-and-security-test.js`)

Con todos los microservicios iniciados y la base restaurada, ejecute la suite automatizada desde `BackendFrontendConectado/backend`:

```bash
cd BackendFrontendConectado/backend
node tests/load-and-security-test.js
```

La suite automatizada verifica:
1. **Prueba de carga concurrente:** `100` peticiones simultáneas a `GET /api/v1/products` (`200 OK` y propagación de `X-Correlation-Id`).
2. **Bloqueo sin autenticación:** Acceso a rutas protegidas sin token JWT (`401 Unauthorized`).
3. **Bloqueo de bypass interno:** Acceso directo a microservicios internos sin `x-gateway-secret` (`403 Forbidden`).
4. **Control de acceso RBAC:** Intento de operación `ADMIN` con token de `CLIENTE` (`403 Forbidden`).

### 7.2 Casos de Verificación Manual (`RUN03` y Seguridad End-to-End)

Los siguientes escenarios de remediación y resiliencia se verifican de forma manual o vía cliente HTTP (`curl` / Postman / navegador):

* **Catálogo público (`F01` — Manual/Automatizado):** `GET http://localhost:8090/api/v1/products` devuelve `200 OK` con cabecera `X-Correlation-Id`.
* **Compra End-to-End + gRPC atómico (`F04` — Manual):** Confirmar compra en `carrito.html` crea orden (`201`) calculando precios desde MongoDB, descuenta stock atómicamente vía gRPC (`50051`), procesa pago (`201` con código `TBK-...`) y marca el pedido como `PAGADO` en `bdunab2`.
* **Reintento de pago sin duplicar pedido (`RUN03` — Manual):** Si `payments-service` falla durante el checkout en `carrito.html`, el ID queda en `sessionStorage.getItem('pedidoPendiente')` y el segundo clic reintenta solo `POST /api/v1/payments/process` sin crear una segunda orden.
* **Bloqueo de pagos duplicados y pedidos ajenos (`RUN03` — Manual):** Intentar pagar dos veces un pedido `PAGADO` devuelve `409 Conflict` (respaldado por índice único en `pedidoId`); intentar pagar o consultar (`GET /payments/:pedidoId`) un pedido de otro usuario devuelve `403 Forbidden`.
* **Integridad de monto y catálogo (`F06` / `RUN03` — Manual):** Enviar `monto` alterado en `POST /api/v1/payments/process` devuelve `400 Bad Request`; alterar `precio` o `clienteEmail` en el body de `POST /api/v1/orders` es ignorado porque `orders-service` lee precios desde MongoDB y usa las cabeceras firmadas del Gateway.
* **Escalada de privilegios y RBAC (`F06` / `RUN03` — Manual):** Enviar `"rol": "ADMIN"` en `PUT /api/v1/clients/:id` es ignorado; invocar `PUT /api/v1/orders/:id/status` o la query GraphQL `obtenerClientes` con token `CLIENTE` devuelve `403 Forbidden`.
* **Expiración de sesión en Frontend (`RUN03` — Manual):** Ante una respuesta `401` desde el Gateway, `frontend/js/api.js` limpia `localStorage`, alerta al usuario y redirige automáticamente a `login.html`.
* **Fallo controlado, timeout gRPC y degradación GraphQL (`F07` / `RUN03` — Manual):** Detener `inventory-service` devuelve `503` tras *deadline* gRPC de 3s; detener `orders-service` durante consulta combinada en `Usuario.html` muestra el aviso de resumen parcial no disponible sin romper la vista.