# Sistema POS · Mesas y pedidos (demo)

Demo de un sistema de toma de pedidos para restaurante, pensado para probarlo en el local antes de integrarlo a RYYCO.

## Qué hace

- **Plano del local por pisos.** Piso 1 (abajo) con mesas, sillas, caja, cocina, baño, entrada y escalera. Piso 2 (arriba) listo para agregarle mesas.
- **Editar plano.** Se arrastra cada mesa a su lugar real; se cambia número, puestos y forma (redonda, cuadrada, larga). Se puede subir una foto del piso como fondo.
- **Tomar el pedido.** Al tocar una mesa se abre la carta por categorías (Platos, Sopas, Combos, Adicionales, Bebidas) con buscador. Al agregar un plato aparece «¿Y para tomar?» con las bebidas a un toque. Notas por producto y botón «Enviar a cocina».
- **Cobrar.** Método de pago (Efectivo, Nequi, Daviplata, Tarjeta) y quién cobra en caja.
- **Calificar la atención en caja.** Después de pagar, el cliente califica de 1 a 5 estrellas, con etiquetas rápidas y comentario. El panel «Calificaciones» muestra el promedio por cajero y los últimos comentarios.
- **Ajustes.** Meseros, cajeros y carta editables.

## Cómo probarlo

Abrir `index.html` en el navegador (celular, tablet o computador). No necesita instalación ni servidor.

## Limitaciones del demo

- Los datos (plano, pedidos, calificaciones) se guardan solo en el navegador del aparato donde se abre (`localStorage`). Para que varios meseros trabajen desde varios celulares hace falta una base de datos compartida; eso llega con la integración a RYYCO.
- Carta, precios y equipo son de ejemplo.
