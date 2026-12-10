# Sistema POS · Mesas y pedidos (demo)

Demo de un sistema de toma de pedidos para restaurante, pensado para probarlo en el local antes de integrarlo a RYYCO. Viene cargado con un restaurante de pollo de ejemplo, **«Pollo Crocante»** (nombre ficticio).

## Dueño del restaurante

Arriba de la pantalla de ingreso está **Dueño del restaurante** (PIN de demo **1234**). El dueño no maneja caja: configura el negocio desde su **Panel del dueño**:

- **Resumen:** ventas de hoy, mesas con pedido, calificación del día y estado de la caja.
- **Cajeros:** crea el perfil de cada cajero con su PIN, le cambia el PIN o lo quita. También los meseros.
- **Caja:** la base con la que debe arrancar la caja (al abrir, el cajero cuenta billetes y monedas y el sistema le dice si coincide) y los métodos de pago que se aceptan.
- **Carta, Pisos y plano del salón**, y **Restaurante** (nombre, PIN del dueño, borrar datos del demo).
- Solo el dueño ve calificaciones, ajustes y la edición del plano; los cajeros atienden, cobran y abren o cierran caja.

## Ingreso de demo

Cada usuario entra con su PIN y queda a cargo de la caja: lo que cobre y las calificaciones que reciba quedan a su nombre.

| Usuario | PIN  |
|---------|------|
| Alex    | 4321 |
| Angie   | 4321 |
| Diego   | 4321 |

Los cajeros y sus PIN los crea y cambia el dueño en **Panel del dueño → Cajeros**.

## Apertura, cierre y entrega de caja

- **Billetes y monedas.** Todo el efectivo se cuenta por denominación en pesos colombianos: billetes de $ 100.000, 50.000, 20.000, 10.000, 5.000, 2.000 y 1.000, y monedas de $ 1.000, 500, 200, 100 y 50. Se toca + / − o se escribe la cantidad, y el total se suma solo.
- **Abrir caja.** Al entrar, si la caja está cerrada, se abre contando los billetes y monedas de la base. Solo quien abrió la caja puede cobrar; los demás pueden tomar pedidos.
- **Cerrar caja.** Desde el botón «Caja»: muestra la base, las ventas por método de pago (Efectivo, Nequi, Daviplata, Tarjeta), el total y el efectivo que debe haber. Se cuentan los billetes y monedas de la caja y el sistema dice si cuadra, sobra o falta.
- **Entregar el turno.** Al cerrar se elige a quién se entrega la caja y qué billetes y monedas se le dejan (por ejemplo, Alex le entrega 4 billetes de $ 10.000, 3 de $ 5.000 y 10 monedas de $ 500 a Angie). Cuando Angie entra, ya le aparecen cargados; los cuenta, corrige si algo no coincide y abre su caja con esa base.
- **Horario de ingreso.** Cada ingreso y salida queda registrado con la hora y el tiempo en turno.
- En «Caja» se ven la caja abierta, los últimos cierres y entregas, y el horario de ingreso.

## Qué hace

- **Plano del local por pisos.** Arranca con un piso (mesas, sillas, caja, cocina, baño, entrada y escalera) y se agregan todos los pisos que se quiera desde «Editar plano» (+ Piso) o en **Ajustes → Pisos**, donde también se renombran (por ejemplo «Terraza»). Para quitar un piso: en «Editar plano», botón **Quitar este piso** (pide confirmación), o en Ajustes → Pisos con **Quitar**. No deja quitar el último piso ni uno con un pedido abierto.
- **Editar plano.** Se arrastra cada mesa a su lugar real; se cambia número, puestos y forma (redonda, cuadrada, larga). Se puede subir una foto del piso como fondo.
- **Carta con imágenes.** Pollo, Combos, Adicionales, Bebidas y Postres, cada producto con su ilustración. En **Ajustes → Carta** se le pone la foto real a cada producto y se agregan o quitan productos.
- **Pedido en caja.** Al tocar la caja en el plano se toma un pedido directo en caja (para llevar o del mostrador), con la misma carta y el mismo cobro.
- **Tomar el pedido.** Al tocar una mesa se abre la carta con buscador. Al agregar comida aparece «¿Y para tomar?» con las bebidas a un toque. Notas por producto y botón «Enviar a cocina».
- **Cobrar.** Método de pago (Efectivo, Nequi, Daviplata, Tarjeta); cobra el usuario que ingresó.
- **Calificar la atención en caja.** Después de pagar, el cliente califica de 1 a 5 estrellas, con etiquetas rápidas y comentario. «Calificaciones» muestra promedio, cobros y ventas por usuario de caja.

## En el celular

- Las mesas salen en tarjetas grandes (Lista) o en el plano ajustado a la pantalla (Plano).
- Barra de abajo: Mesas, Pedido caja, Turno y Más (calificaciones, ajustes, editar plano, salir).
- En el pedido, la carta ocupa la pantalla; «Ver pedido» muestra lo que lleva la mesa, con Enviar a cocina y Cobrar siempre a mano.

## Cómo probarlo

Abrir `index.html` en el navegador (celular, tablet o computador). No necesita instalación ni servidor.

## Limitaciones del demo

- El PIN es solo para el demo: está dentro de la página y no protege datos reales.
- Los datos (plano, pedidos, calificaciones, fotos) se guardan solo en el navegador del aparato donde se abre (`localStorage`). Para que varios usuarios trabajen desde varios aparatos hace falta una base de datos compartida; eso llega con la integración a RYYCO.
- Carta, precios, ilustraciones y equipo son de ejemplo.
