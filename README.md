# RYYCO POS

Sistema de punto de venta para restaurantes: salón con mesas, pedidos de mesa, mostrador, para llevar y domicilio, comandas a cocina por producto, pantalla de cocina, caja con arqueo ciego, pagos mixtos y panel del negocio.

Es un **producto mínimo viable** para validar en un restaurante real antes de integrarlo a RYYCO. La versión anterior, la demo de un solo archivo, sigue disponible en `legacy-demo.html`.

## Cómo se ejecuta

Requisitos: Node.js 20 o más reciente.

```bash
npm install
npm run build          # compila la aplicación web (web/dist)
npm start              # servidor en http://localhost:8787
```

La primera vez que se abre aparece el asistente **«Configura tu restaurante»**. Ahí se crean:

- el restaurante;
- la cuenta del propietario con su PIN.

Después, desde **Empleados**, el propietario crea los cajeros, los meseros y la cocina.

### Carta de ejemplo (asadero de pollo)

Para simular la operación de un restaurante hay una carta de ejemplo de asadero de pollo. Se carga de dos formas:

- marcando la casilla en el asistente de primera configuración;
- con el botón **«Carta de ejemplo»** en Inventarios → Productos y carta.

Incluye:

- 1/4, 1/2 y pollo entero, alitas, pechuga y sándwich de pollo;
- combos personal, pareja, familiar e infantil;
- acompañamientos, bebidas con existencias y postres;
- insumos con recetas: los cuartos de pollo, la papa y las arepas se descuentan solos con cada venta.

Solo agrega lo que falta: no borra ni duplica productos.

### Datos de demostración (opcional)

Crea «Pollo Crocante (demo)» con la carta, las mesas y los empleados de ejemplo:

```bash
DEMO_PIN=4321 OWNER_PIN=1234 npm run seed:demo -w server
```

- Los PIN **no están en el repositorio**. Si no se pasan las variables, el script genera PIN al azar y los muestra una sola vez.
- En la base de datos solo queda la huella cifrada (scrypt con sal por empleado).

### Desarrollo

```bash
npm run dev -w server   # API con recarga automática (puerto 8787)
npm run dev -w web      # interfaz con Vite (puerto 5173, reenvía /api al servidor)
npm test                # 28 pruebas de escenarios contra la API real (tres etapas)
npm run typecheck
```

### Publicar en Hostinger (aplicación Node.js)

El sistema necesita su servidor Node.js. Si Hostinger sirve solo las pantallas, todas las rutas `/api` responden 404 y la pantalla de ingreso muestra «No se pudo completar la acción». En hPanel, crea o edita la aplicación como **Node.js (Express)**:

| Campo | Valor |
|---|---|
| Repositorio y rama | `alexxrealpee/post`, `main` |
| Versión de Node.js | 20 o 22 |
| Comando de instalación | `npm install` |
| Comando de compilación | `npm run build` |
| Archivo de entrada / comando de inicio | `server.js` / `npm start` |
| Variable `POS_DATA_DIR` | una carpeta que no se borre al volver a desplegar (por ejemplo `/home/USUARIO/ryyco-pos-data`) |
| Variable `POS_TRUST_PROXY` | `1` |

Para comprobar que funciona, abre `https://TU-DOMINIO/api/health`: debe responder `{"ok":true,…}`. La primera vez que se abre aparece el asistente para crear el restaurante.

### Variables de entorno

Las variables están en `.env.example`. Configúralas en el panel del hosting o expórtalas antes de `npm start`.

| Variable | Para qué |
|---|---|
| `PORT` | Puerto HTTP (por defecto 8787). |
| `POS_DATA_DIR` | Carpeta de la base JSON, las copias de seguridad y las imágenes. **Debe estar en un disco persistente.** |
| `POS_TZ` | Zona horaria de los reportes (por defecto `America/Bogota`). |
| `POS_TRUST_PROXY` | `1` si hay un proxy delante (Nginx, Hostinger, Render), para registrar la IP real en los bloqueos por intentos. |

## Arquitectura

```
shared/   Tipos y reglas comunes (roles, permisos, estados, semáforo, denominaciones COP)
server/   Node + Express: base JSON, sesiones, permisos, lógica, tiempo real, reportes
web/      React + TypeScript + Vite: interfaz para escritorio, tableta y celular
```

**Toda regla de negocio se valida en el servidor.** La interfaz solo oculta lo que no corresponde; el servidor rechaza la acción aunque alguien llame la API directamente. Algunos ejemplos:

- **Arqueo ciego.** El servidor nunca envía al cajero la base esperada, el efectivo esperado, las diferencias ni los conteos de otros cajeros (`server/src/view.ts`). Al registrar un conteo, el cajero solo recibe «Tu arqueo de caja ha sido registrado correctamente».
- **Bloqueo de cobro.** No se puede cobrar si hay productos de cocina o bar sin enviar. El error es `PENDING_KITCHEN` y lleva el mensaje del documento.
- **Comandas adicionales.** Un producto agregado después del envío va en una línea nueva. La comanda adicional lleva solo lo nuevo y lo ya enviado no se toca.
- **Cancelar algo ya enviado.** Exige el permiso de cancelar y un motivo. Genera una comanda de cancelación que cocina debe marcar «Enterado».
- **Pagos sin duplicar.** Cada cobro lleva una clave única (`idempotencyKey`): un doble clic o un reintento devuelve el mismo pago. Las escrituras son atómicas, así que dos cajeros no pueden cobrar el mismo saldo.
- **Pagos electrónicos.** Débito, crédito, Nequi, Daviplata y transferencia quedan **por verificar**. No se suman al efectivo esperado; un administrador los verifica en «Turnos y arqueos».
- **Correcciones de arqueo.** Solo con el permiso de auditoría de caja y con motivo. Se guarda el valor anterior y queda en la auditoría.

### Seguridad

- **PIN.** Se guardan con scrypt y sal por empleado. Tras 5 intentos fallidos la cuenta se bloquea durante 5 minutos, y el bloqueo crece si se repite. También hay un límite de 25 fallos cada 15 minutos por IP.
- **Sesión.** Va en una cookie `httpOnly` con `SameSite=Strict` que dura 14 horas. En el servidor solo se guarda la huella de la sesión.
- **Protección de cambios.** Toda acción que modifica datos exige la cabecera `X-POS`.
- **Restaurantes.** Cada restaurante está aislado: el restaurante se toma de la sesión, nunca de la URL.
- **Auditoría.** Queda registro de inicios de sesión, intentos fallidos, intentos sin permiso, cobros, anulaciones, reembolsos, aperturas, cierres, correcciones de caja y cambios de carta, empleados y configuración.
- **Imágenes.** Se guardan como archivos aparte, fuera de la base de datos, y solo se sirven a sesiones del mismo restaurante.

### Base de datos JSON

La base es `data/db.json`:

- **Escritura atómica.** El archivo se escribe en uno temporal, se sincroniza (`fsync`) y luego se renombra, para que un corte de luz no deje el archivo a medias.
- **Copias.** Se hace una copia de seguridad cada hora y se conservan las últimas 48. Si el archivo principal está dañado, el sistema arranca desde la copia más reciente.
- **Reversión.** Cada operación se aplica completa o se revierte.
- **Forma.** Las colecciones tienen la misma forma que tendrán en Firestore u otra base de datos, para facilitar la migración.

### Tiempo real

- Cada cambio incrementa la versión del restaurante y el servidor la avisa por **Server-Sent Events** (`/api/stream`).
- Al recibir el aviso, cada dispositivo pide su estado ya filtrado según su cargo.
- Si se pierde la conexión, aparece el aviso «Sin conexión» y el dispositivo se reconecta solo.
- Hay además una consulta de respaldo cada 60 segundos.

## Roles

| Cargo | Puede |
|---|---|
| Propietario | Todo |
| Administrador | Todo menos administrar empleados y la configuración general; autoriza cuentas por cobrar y maneja inventario |
| Cajero | Tomar pedidos, cobrar, operar su caja, crear clientes |
| Mesero | Tomar pedidos de sus mesas y buscar o registrar clientes de esos pedidos |
| Cocina | Pantalla de cocina |

El propietario puede dar o quitar permisos sueltos a cada persona. El mesero queda asignado según quién toma el pedido; si lo abre otro cargo, debe elegir al mesero explícitamente. Nunca se asigna uno por defecto.

## Pruebas

`server/test/scenarios.test.ts` prueba contra la API real, con varios dispositivos a la vez:

| Escenario del documento | Cómo se prueba |
|---|---|
| 1, 2, 6. Mesero y cajero en tiempo real, sin perder datos | Tres dispositivos agregan productos al mismo pedido a la vez; cocina recibe el aviso por SSE |
| 3, 4, 5. Producto después del envío | Bloqueo del cobro, comanda adicional solo con lo nuevo, cancelación con motivo y comanda de cancelación |
| 7, 8, 9. Arqueo ciego y entrega de turno | La respuesta no trae valores; el que recibe no ve cuánto entregaron; el dueño ve esperado y diferencias; una corrección sin permiso se rechaza |
| 10, 11. Pago mixto, débito y crédito | Efectivo + débito con referencia y cambio, crédito distinto de débito, pago electrónico sin verificar |
| 12. Tipos de pedido | Mesa, mostrador, para llevar y domicilio, varios abiertos a la vez; domicilio exige cliente; mesa exige mesero |
| 13. Personalización | Empleados, carta y clientes creados por el dueño; el PIN no viaja ni se guarda en texto plano |
| 14. Plano | Un piso nuevo y una mesa movida se ven desde otro dispositivo |
| 16. Persistencia | Recarga del archivo y copia de seguridad |
| 17. Permisos | Mesero y cajero reciben 403 en reportes, configuración, auditoría y empleados; sin sesión, 401; sin cabecera, 403 |
| 18. Sin pagos duplicados | Doble clic con la misma clave; dos cajeros cobrando el mismo pedido |
| Seguridad | Bloqueo tras 5 PIN incorrectos |
| Panel | Indicadores calculados con los pedidos registrados y exportación CSV |

Además se probó la interfaz con Playwright, en escritorio y celular y en tema claro y oscuro:

- el flujo mesero → cocina → comanda adicional → bloqueo de cobro → pago mixto → calificación;
- la edición del plano vista desde otro celular;
- la entrega de caja entre dos cajeros con conteos distintos;
- el asistente de primera configuración.

## Segunda etapa: venta rápida, cuentas divididas y cartera

### Venta rápida

Es la pantalla inicial del cajero. El flujo es seleccionar productos, cliente opcional, método de pago y **Cobrar**.

- **Un solo envío al servidor** (`POST /api/sales/quick`) hace todo en una operación atómica:
  - crea la venta;
  - envía a cocina lo que corresponde (las bebidas de entrega directa no van a cocina);
  - descuenta el inventario una vez;
  - registra el pago en el turno del cajero.

  Si algo falla, no queda nada a medias.
- **Venta nueva automática.** Después del cobro la pantalla queda lista para la siguiente venta. El comprobante y la calificación quedan disponibles sin interrumpir.
- **Atajos.** `/` busca un producto; `F9` o `Ctrl + Enter` cobra.
- **Pantallas.** En computador se ven productos, cuenta y cobro a la vez. En tableta, la cuenta pasa al panel de cobro. En celular, una barra inferior abre el panel de cobro.

### Cliente

- Es una sección plegable dentro de la venta rápida. Todo es opcional y existe la opción «Continuar sin datos del cliente».
- **Búsqueda por identificación.** Al escribir la cédula se busca sola. Si el cliente existe se toma; si no, se guarda junto con la venta.
- **Sin duplicados.** El servidor no repite clientes con la misma identificación o el mismo celular.
- **Comprobante con datos del cliente.** Exige tipo y número de identificación; esto se valida en el servidor.
- **Protección de datos.** La base completa de clientes ya no viaja al navegador: se consulta por búsqueda. El mesero solo ve resultados puntuales y los clientes de pedidos abiertos.

### Cambio en efectivo

- Muestra el total en efectivo, el dinero recibido y el cambio, y se actualiza mientras se escribe.
- Tiene botones de $2.000 a $100.000 que suman al dinero recibido, más un botón de valor exacto.
- Si el dinero no alcanza, muestra cuánto falta y no deja cerrar la venta. El servidor también lo rechaza.
- En un pago mixto, el cambio se calcula solo sobre la parte en efectivo.
- A la caja entra el **neto**. «Turnos y arqueos → Movimientos» muestra, por cada cobro, el dinero recibido, el cambio entregado y el neto.

### Dividir cuenta

El botón **«Dividir cuenta»** está en el pedido y tiene tres modos:

1. **Partes iguales.** Los valores se redondean a $100 y la última persona absorbe la diferencia, de modo que la suma da exactamente el total.
2. **Por productos.**
   - Cada producto se asigna a una persona o se comparte entre varias (por ejemplo, media porción cada una).
   - El servidor rechaza productos sin asignar o asignados de más.
3. **Valores personalizados.**
   - Si la suma es menor que la cuenta, el resto aparece como «Sin asignar» y se puede cobrar aparte.
   - Si la suma es mayor, el servidor la rechaza.

Cada persona tiene su tarjeta con:

- valor asignado y productos;
- lo pagado y el saldo;
- los métodos de pago usados;
- su estado: Pendiente, Pago parcial o Pagado.

Arriba se ve el progreso, por ejemplo «3 de 4 personas han pagado», con el total, lo recibido y el saldo. Cada pago se guarda al instante y se sincroniza entre dispositivos.

Reglas de los pagos por persona:

- Cada persona puede pagar con un método distinto, o combinar varios en su parte.
- El servidor impide que una persona pague más que su saldo.
- La clave de cada cobro evita que un pago se registre dos veces.
- Si cambian los productos antes de que alguien pague, la división se rehace.

### Cierre de mesa y cuentas por cobrar

**Liberar mesa** se bloquea mientras haya saldo pendiente, con el mensaje «Esta cuenta tiene un saldo pendiente. Completa los pagos antes de liberar la mesa.».

Un administrador puede autorizar que el saldo quede como cuenta por cobrar:

- **Autorización en el mismo equipo.** Si el cajero no tiene el permiso, el administrador escribe su PIN en el equipo del cajero. Los intentos fallidos se cuentan y pueden bloquear ese PIN.
- **Lo que se registra:** el cliente responsable (con celular o identificación), el valor adeudado, el motivo, quién lo pidió, quién lo autorizó, y la fecha y hora.
- **Estado del pedido:** queda «Cerrado con saldo por cobrar» y la mesa se libera.
- **Caja:** la deuda **no** entra como dinero.
- **Pago posterior:** en «Cuentas por cobrar» se registran abonos con cualquier método. Cada abono entra a la caja del cajero que lo recibe, el día que lo recibe.
- **Historial:** todo queda en la auditoría (`debt.*`).

### Caja, reportes e inventario

- **Panel.** Ahora incluye el **dinero recibido** en el periodo y las **cuentas por cobrar**.
  - Las ventas cuentan los pedidos cerrados, incluidos los que quedaron con saldo autorizado.
  - Los pagos por método se cuentan por la fecha en que se recibieron.
- **Inventario** (nuevo módulo):
  - Se lleva por unidad de producto y se activa en los productos que se quieran controlar, por ejemplo las bebidas embotelladas.
  - Se descuenta **una sola vez** por producto vendido, al enviarlo o al cobrar en venta rápida, sin importar cuántas personas o pagos cubran la cuenta.
  - Si se cancela algo que cocina no había empezado, vuelve a existencias. Si ya se preparó, queda como pérdida.
  - Al llegar a cero, el producto se marca agotado solo. Hay aviso de pocas existencias.
  - Se pueden registrar entradas, conteos físicos y pérdidas, siempre con motivo y en el historial.

### Pruebas de la segunda etapa (`server/test/stage2.test.ts`)

| Escenario | Resultado |
|---|---|
| 1. Venta rápida sin cliente | Pasa: un solo paso, comanda a cocina, inventario y caja |
| 2. Cliente existente por cédula | Pasa: se recupera y no se duplica |
| 3. Cliente nuevo | Pasa: se crea con la venta; el comprobante con datos exige identificación |
| 4. Cambio en efectivo | Pasa: con $50.000 recibidos el cambio es correcto; si falta dinero se rechaza |
| 5. Partes iguales | Pasa: 120.000 / 4 da 30.000 cada uno; 124.000 / 3 da 41.300, 41.300 y 41.400 |
| 6. Por productos | Pasa, con un producto compartido; rechaza productos sin asignar o asignados de más |
| 7. Valores personalizados | Pasa: saldo sin asignar visible; rechaza una suma mayor que la cuenta |
| 8. Pagos de distintas personas | Pasa: débito, efectivo con crédito, Nequi y transferencia, desde dos cajas |
| 9. Efectivo y tarjeta en un mismo pago | Pasa: el cambio sale solo de la parte en efectivo |
| 10. Bloqueo de cierre con saldo | Pasa, con el mensaje exacto |
| 11. Cuenta por cobrar autorizada | Pasa: PIN del administrador, no suma a caja, abonos posteriores |
| 12. Caja e inventario | Pasa: una sola afectación por producto, devolución, agotado automático |
| 13. Sincronización | Pasa: otro dispositivo recibe el aviso al instante |
| 14. Sin duplicados | Pasa: doble clic en venta rápida y en pago por persona |
| 15. Modo claro y oscuro | Revisado en el navegador (escritorio, tableta y celular) |

## Tercera etapa: organización operativa, comprobante y recetas

Toma como referencia el bosquejo de la asesora, que define la organización y el flujo de trabajo, no el diseño gráfico. Se aplica el sistema visual de los paneles RYYCO: blanco, negro y grises, acento azul y el logotipo oficial. Las variantes del logo para tema claro, tema oscuro y el gorro solo están en `web/public/`.

### Navegación

- **Ocho módulos:** Ventas, Mesas, Cocina, Caja, Inventarios, Clientes, Reportes y Configuración. Cada usuario ve solo los autorizados.
- **Secciones dentro de cada módulo:**
  - Ventas: Venta rápida y Pedidos.
  - Caja: Mi caja, Turnos y arqueos, y Cuentas por cobrar.
  - Inventarios: Existencias e insumos, y Productos y carta.
  - Configuración: Restaurante y Empleados.
- **Barra superior:** restaurante y sucursal, fecha y hora, conexión, estado del turno de caja, botón **Nueva venta** (F2) y usuario con su cargo.
- **Teclado:**
  - `Alt + número` cambia de módulo y `Alt + B` contrae el menú.
  - En ventas: `/` busca, `Enter` agrega el primer resultado, `F4` suspende, `F9` cobra y `F2` inicia una venta nueva.

### Ventas

- **Catálogo.**
  - Búsqueda instantánea: primero aparece lo que empieza por el texto buscado.
  - Filtros por categoría, vista en cuadrícula o compacta, botón «+» de adición rápida, y opciones y adicionales.
  - Los productos agotados se distinguen claramente, ya sea por existencias propias o por falta de insumos de la receta.
- **Pedido activo.**
  - Cantidades editables y observación por producto.
  - Cada producto indica su destino: cocina, bar o entrega directa.
  - Muestra subtotal, descuento, impuesto (incluido o adicional, según la configuración) y total.
- **Descuentos.**
  - Por porcentaje o por valor, con motivo obligatorio.
  - Quien no tiene el permiso «Aplicar descuentos» necesita el PIN de un administrador en el mismo equipo.
  - Quedan en la auditoría y en el panel.
- **Venta en espera.**
  - «Suspender» guarda la venta en curso en el servidor y cualquier caja puede recuperarla. Si dos cajas intentan recuperarla al tiempo, solo una lo logra.
  - «Nueva venta» con productos en la cuenta la deja en espera automáticamente, para que no se pierda.
- **Dividir o pagar por partes.** La cuenta pasa a ser un pedido con su comanda, sin duplicarse aunque se repita el clic, y se usan la división y los pagos parciales ya existentes.
- **Resumen del día.** Ventas, pedidos y satisfacción aparecen solo para quien tiene permiso de reportes. Al cajero no se le muestran, para no romper el arqueo ciego.

### Comprobante

- **Panel lateral desplegable** que se abre al cobrar. Se puede desactivar y no quita espacio de trabajo: se cierra con `Esc` o al seguir vendiendo.
- **Vista previa, impresión y PDF.** La impresión es térmica de 80 mm desde el navegador, y el PDF digital también mide 80 mm.
- **Reimpresión con trazabilidad.** Cada impresión o descarga queda registrada con usuario, equipo y hora. Las copias llevan «COPIA N.º X» y quedan en la auditoría (`receipt.*`).
- **Identificación.** Incluye restaurante, sucursal, NIT, dirección, número de pedido y código de transacción.
- **Diferencia fiscal.** El comprobante dice «COMPROBANTE INTERNO DE VENTA — No es factura electrónica de venta».
- **QR con función.** Abre `/v/<código>`, una página pública que confirma que la venta existe (número, fecha, total y estado) sin mostrar datos del cliente ni del personal.

### Inventario por recetas e insumos

- **Insumos** con unidad de medida (unidades, gramos, kilos, mililitros o litros), existencias, alerta de mínimo y costo. Se registran entradas, conteos físicos y pérdidas, siempre con motivo.
- **Recetas.** Cada producto define cuánto consume de cada insumo por unidad vendida. La pantalla muestra para cuántas unidades alcanzan los insumos y el costo de la receta (con su porcentaje sobre el precio).
- **Descuento automático.** Al vender se descuentan los insumos **una sola vez**, sin importar cuántas personas o pagos cubran la cuenta.
- **Cancelaciones.** Si se cancela algo que cocina no había empezado, los insumos vuelven; si ya se preparó, se registran como pérdida.
- **Sin insumos suficientes,** el producto no se puede vender.

### Sucursales

- El propietario crea sucursales desde Configuración.
- Cada sucursal es un espacio aislado, con su propia caja, inventario, pedidos, clientes y empleados.
- Al crearse copia la carta, las recetas y la configuración, con existencias en cero.
- El propietario entra con su mismo PIN, y en el ingreso se elige el restaurante y la sucursal.

### Pruebas de la tercera etapa (`server/test/stage3.test.ts`, 7 pruebas)

| Prueba | Resultado |
|---|---|
| Recetas: una sola afectación por producto, bloqueo sin insumos, devolución al cancelar | Pasa |
| Descuentos: permiso o PIN de administrador, motivo, auditoría, total correcto | Pasa |
| Impuesto incluido (30.000 contiene 2.222) y adicional (30.000 + 8 % = 32.400) | Pasa |
| Comprobante: verificación por QR sin datos personales y reimpresión con trazabilidad | Pasa |
| Ventas en espera: recuperar desde otra caja, solo una vez | Pasa |
| Carrito a pedido, pago parcial y mixto, y cierre de caja con cuadre | Pasa |
| Sucursales: creación por el dueño, aislamiento y misma carta | Pasa |

En total hay **28 pruebas automáticas** (12 + 9 + 7). Además se recorrieron en el navegador:

- venta rápida con nota, descuento con PIN, pago en efectivo, comprobante, impresión y PDF;
- suspender y recuperar en otra caja (tableta), y nueva venta con F2;
- vista compacta, verificación del QR, insumos y recetas en tema oscuro, y celular;
- los flujos de las etapas anteriores: mesas, cocina, cuenta dividida, cuentas por cobrar, entrega de caja y plano.

## Limitaciones conocidas (antes de producción)

1. **Base JSON.** Sirve para validar con un restaurante y algunos dispositivos. Todo vive en un solo proceso, que debe ser uno solo: no se pueden levantar varias copias del servidor. Para varios restaurantes o mucho volumen hay que migrar a una base de datos (ver abajo).
2. **Sin trabajo sin internet.** Si se cae la conexión, la interfaz lo avisa pero no guarda pedidos para enviarlos después.
3. **Pagos electrónicos manuales.** No hay integración con datáfonos, Nequi ni bancos: se registran a mano y quedan por verificar.
4. **No es factura electrónica.** El comprobante es de pago; la facturación DIAN no está incluida.
5. **Sin impresora de comandas.** El comprobante se imprime desde el navegador; no hay impresión directa a impresoras térmicas de cocina.
6. **Sincronización con RYYCO preparada, no conectada.** Productos y clientes tienen el campo `ryycoId`, pero no hay credenciales ni conexión configuradas. No se simula ninguna sincronización.
7. **Hosting.** Necesita Node.js y un disco persistente: Hostinger con Node.js, un VPS o Render con disco. Un hosting solo de archivos estáticos no sirve.
8. **Recetas por producto.** Las opciones y adiciones no consumen insumos propios; por ejemplo, «Alitas x12» descuenta lo mismo que la receta base. Tampoco hay compras a proveedores ni costo promedio ponderado.
9. **Identificación sin verificar.** Se valida el formato, pero no se consulta la DIAN ni la Registraduría.
10. **Comprobante con datos del cliente.** No es factura electrónica; queda listo para conectarse a un proveedor de facturación.
11. **Sucursales.** Cada sucursal es un espacio aislado. Todavía no hay reportes consolidados de todas las sucursales ni gestión central de empleados entre ellas.
12. **Impresión.** La impresión térmica se hace desde el navegador (papel de 80 mm). No hay controlador directo para impresoras de cocina ni apertura automática del cajón monedero.
13. **QR de verificación.** Solo funciona si el servidor tiene una dirección pública (dominio con HTTPS).
14. **Descuentos sin tope.** No hay un máximo configurable por cargo; el control es el permiso, el PIN y la auditoría.

## Migración a una base de datos estructurada

1. Implementar `load`, `mutate` y `restaurant` de `server/src/store.ts` sobre Firestore o PostgreSQL, usando transacciones en `mutate`.
2. Llevar cada colección de `RestaurantData` a su propia colección o tabla, con `restaurantId`.
3. Cambiar el aviso de tiempo real por los listeners de Firestore o por `LISTEN/NOTIFY`.
4. Migrar con un script que lea `data/db.json`.

Las rutas, la lógica y la interfaz no cambian.

## Pasos pendientes para conectar con RYYCO

1. Definir el endpoint y las credenciales de la API de RYYCO, guardadas en variables de entorno y nunca en el repositorio.
2. Importar la carta de RYYCO, vinculando por `ryycoId` para no duplicar productos.
3. Enviar a RYYCO los pedidos de domicilio y recibir sus actualizaciones de estado.
