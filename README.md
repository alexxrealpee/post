# Sistema POS · Mesas y pedidos (demo)

Demo de un sistema de toma de pedidos para restaurante, pensado para probarlo en el local antes de integrarlo a RYYCO. Viene cargado con un restaurante de pollo de ejemplo, **«Pollo Crocante»** (nombre ficticio).

## Ingreso de demo

Cada usuario entra con su PIN y queda a cargo de la caja: lo que cobre y las calificaciones que reciba quedan a su nombre.

| Usuario | PIN  |
|---------|------|
| Alex    | 4321 |
| Angie   | 4321 |
| Diego   | 4321 |

Los usuarios y PIN se cambian en **Ajustes → Equipo**.

## Qué hace

- **Plano del local por pisos.** Piso 1 (abajo) con mesas, sillas, caja, cocina, baño, entrada y escalera. Piso 2 (arriba) listo para agregarle mesas.
- **Editar plano.** Se arrastra cada mesa a su lugar real; se cambia número, puestos y forma (redonda, cuadrada, larga). Se puede subir una foto del piso como fondo.
- **Carta con imágenes.** Pollo, Combos, Adicionales, Bebidas y Postres, cada producto con su ilustración. En **Ajustes → Carta** se le pone la foto real a cada producto y se agregan o quitan productos.
- **Tomar el pedido.** Al tocar una mesa se abre la carta con buscador. Al agregar comida aparece «¿Y para tomar?» con las bebidas a un toque. Notas por producto y botón «Enviar a cocina».
- **Cobrar.** Método de pago (Efectivo, Nequi, Daviplata, Tarjeta); cobra el usuario que ingresó.
- **Calificar la atención en caja.** Después de pagar, el cliente califica de 1 a 5 estrellas, con etiquetas rápidas y comentario. «Calificaciones» muestra promedio, cobros y ventas por usuario de caja.

## Cómo probarlo

Abrir `index.html` en el navegador (celular, tablet o computador). No necesita instalación ni servidor.

## Limitaciones del demo

- El PIN es solo para el demo: está dentro de la página y no protege datos reales.
- Los datos (plano, pedidos, calificaciones, fotos) se guardan solo en el navegador del aparato donde se abre (`localStorage`). Para que varios usuarios trabajen desde varios aparatos hace falta una base de datos compartida; eso llega con la integración a RYYCO.
- Carta, precios, ilustraciones y equipo son de ejemplo.
