# Cómo se usa

Recorrido por cada pantalla. Las imágenes son de la [demostración](INSTALACION.md#2-probar-la-demostración): todo lo
que dice `[DEMO]` es inventado.

Quién ve qué:

| Rol | Puede |
|---|---|
| **Administrador** | Todo, incluido conectar WhatsApp, activar la IA y crear usuarios. |
| **Atención** | Todo lo del día a día: pedidos, cocina, chats, productos, clientes, historial, reportes y configuración del negocio. |
| **Cocina** | Solo el tablero de cocina, sin teléfonos ni importes. |

## Pedidos

Es la pantalla principal: los pedidos de hoy y los que siguen en curso, con contadores por estado arriba.

**Cargar un pedido:** **Nuevo pedido** → buscá al cliente (o crealo) → **Delivery** o **Retiro en local** → elegí la
dirección → agregá productos (con tamaño y extras) → **Guardar y confirmar**. Los precios y el envío los calcula el
sistema según el menú y la zona; no se escriben a mano.

![Cargar un pedido nuevo](img/pedidos.gif)

- **Guardar** deja el pedido como "Nuevo" (sin confirmar); **Guardar y confirmar** lo manda directo a la cocina.
- **Ver detalle** muestra todo el pedido, su historial y el botón **Registrar cobro**. El estado de pago va aparte
  del de preparación: un pedido puede estar listo y sin cobrar.
- Los pedidos que arma la IA por WhatsApp llegan con la etiqueta **WhatsApp** y entran como "Nuevo": una persona los
  revisa y los confirma.
- Los filtros (**Activos**, **Delivery**, **Retiro**, **Sin cobrar**…) y el buscador ayudan cuando hay muchos.

## Cocina

Tablero pensado para una tablet: cuatro columnas (Nuevos → En preparación → Listos → En delivery). Cada tarjeta muestra
hace cuánto entró y se pone en rojo si pasa el tiempo estimado.

Para mover un pedido: el **botón grande** de cada tarjeta (por ejemplo **Pasar a preparación**) o arrastrando la
tarjeta desde su encabezado.

![Mover pedidos en la cocina](img/cocina.gif)

El usuario con rol **Cocina** entra directo acá y no ve teléfonos ni importes.

## Chats

Los mensajes de WhatsApp de los clientes llegan acá. Se responde escribiendo abajo y **Enviar**.

![Chats de WhatsApp](img/chats.gif)

- **IA / Humano:** quién contesta ese chat. En **IA**, contesta la inteligencia artificial (si está activada); en
  **Humano**, nadie contesta solo. Si respondés vos, la IA se pausa en ese chat.
- **Necesita atención:** el cliente pidió hablar con una persona o la IA tuvo una duda. Aparece también en la campanita
  de arriba. Cuando lo resolviste: **Marcar como atendida**.
- **Ver cliente** abre su ficha; **Vincular pedido** asocia el chat a un pedido.

## Productos

El menú: precios, tamaños (por ejemplo mediana y grande), extras, combos, fotos y stock.

![Marcar un producto sin stock](img/productos.gif)

- **Editar** → **Disponible**: apagado, el producto se ve como "Sin stock" y no se ofrece (ni en los pedidos ni por
  WhatsApp). Se vuelve a prender igual.
- **Cambiar imagen**: JPG, PNG o WebP de hasta 2 MB. Los productos de la demo traen un dibujo genérico para
  reemplazar por una foto propia.
- **Visible en WhatsApp**: si está apagado, la IA no lo ofrece.
- Cada cambio de precio queda anotado en el **Historial de precios** del producto.

## Clientes

Lista de clientes con su teléfono, direcciones, cantidad de pedidos y total gastado. Al abrir uno se ven sus últimos
pedidos y, si escribió por WhatsApp, el botón **Abrir chat**. Los clientes nuevos que escriben por WhatsApp se suman
solos.

## Historial

Todos los pedidos de cualquier fecha, con filtros, y quién cambió cada estado y cuándo.

## Reportes

Ventas, cantidad de pedidos, ticket promedio, productos más vendidos, ventas por categoría y horarios de más
movimiento. Se elige el período (hoy, 7 días, 30 días, este mes…) y se compara con el período anterior.

![Reportes de los últimos 30 días](img/reportes.png)

## Configuración

- **Información del negocio** (con el logo), **Horarios de atención**, **Zonas de delivery**, **Métodos de pago** y
  **Configuración de pedidos**.
- **WhatsApp:** vincular el número con el QR (solo administrador) y ver los mensajes que no se pudieron enviar.
- **Avisos de WhatsApp:** qué avisos automáticos recibe el cliente y con qué texto.
- **Inteligencia artificial:** activarla y el límite de gasto por día (solo administrador).
- **Usuarios del sistema** (solo administrador): crear, cambiar el rol, desactivar, borrar o poner una contraseña
  provisoria nueva a quien se la olvidó.

Cada usuario cambia su propia contraseña desde el menú de arriba a la derecha.
