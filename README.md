# Rotiseria Panel

Sistema para manejar una **rotisería, pizzería o casa de comidas**: pedidos, cocina, chats de WhatsApp, productos,
clientes, historial y reportes. Corre en tu propia computadora o en un servidor, con tus datos.

![Panel de pedidos con datos de demostración](guia/img/pedidos.png)

> Las imágenes muestran la **demostración**: todo lo que dice `[DEMO]` es inventado (negocio, clientes, teléfonos y
> pedidos).

## Qué hace

- **Pedidos:** se cargan en segundos (cliente, delivery o retiro, productos con tamaños y extras). El sistema calcula
  los precios y el envío según la zona.
- **Cocina:** tablero para tablet con columnas (Nuevos → En preparación → Listos → En delivery), tiempos y
  botones grandes.
- **Chats de WhatsApp:** los mensajes de los clientes llegan al panel y se responden desde ahí. El número se vincula
  con un QR, como WhatsApp Web.
- **Inteligencia artificial (opcional y apagada por defecto):** responde consultas, toma pedidos con los precios reales
  del sistema y transcribe audios. Ante cualquier duda pasa el chat a una persona. Funciona con OpenAI, Gemini, DeepSeek,
  Groq, OpenRouter u Ollama, con **tu** clave.
- **Productos y clientes:** precios, tamaños, extras, combos, fotos, stock, direcciones y zonas de envío.
- **Historial y reportes:** ventas, productos más vendidos y horarios de más movimiento.
- **Usuarios:** administrador, atención y cocina, cada uno con su contraseña.
- **Copias de seguridad automáticas,** una por día.

| Cargar un pedido | Cocina |
|---|---|
| ![Cargar un pedido nuevo](guia/img/pedidos.gif) | ![Mover un pedido en la cocina](guia/img/cocina.gif) |

## Instalación

La guía paso a paso, pensada para quien **no es programador**, está en **[guia/INSTALACION.md](guia/INSTALACION.md)**.
Cómo se usa cada pantalla: **[guia/USO.md](guia/USO.md)**.

Hay tres formas:

| Forma | Para qué | Comandos |
|---|---|---|
| **PC del negocio** | Usarlo en el local: en la PC y en tablets y celulares del mismo Wi-Fi | `scripts/setup.sh` y `scripts/update.sh` |
| **Servidor con dominio** | Entrar desde cualquier lugar, con HTTPS automático | `scripts/setup.sh --production <dominio>` y `scripts/update.sh` |
| **Demostración** | Conocer el sistema con datos inventados, en una carpeta aparte | `scripts/setup.sh --demo` y `scripts/demo.sh` |

Resumen para quien ya usa Docker:

```bash
git clone <dirección de este repositorio> rotiseria-panel
cd rotiseria-panel
scripts/setup.sh      # crea .env con contraseñas al azar
scripts/update.sh     # construye, prepara la base y prende todo; muestra la dirección y la contraseña del admin
```

Abrí <http://localhost:3000>, entrá con el usuario `admin` y la contraseña provisoria; el panel pide elegir una propia.

## Requisitos

- **Windows 10/11** con WSL 2 y Docker Desktop, o **Linux** con Docker, o **Mac** con Docker Desktop.
- 4 GB de RAM libres como mínimo (8 GB recomendado) y 10 GB de disco.
- Para WhatsApp: un número propio con la app instalada en un teléfono.

## Antes de usarlo con clientes reales

- **WhatsApp:** la conexión usa [Baileys](https://github.com/WhiskeySockets/Baileys), una integración **no oficial**.
  WhatsApp puede bloquear números que la usan, sobre todo si mandan muchos mensajes. Probá primero con un número que no
  sea el principal del negocio.
- **Avisos automáticos** ("tu pedido salió"): apagados por defecto. Se encienden en `.env`
  (`WHATSAPP_NOTIFICATIONS_ENABLED=true`) y se eligen en Configuración → Avisos de WhatsApp.
- **IA:** cada respuesta cuesta dinero según tu proveedor. El panel tiene un límite diario de gasto.
- **Red del local:** en la PC del negocio, las tablets y celulares entran por el Wi-Fi sin cifrar. Usá un Wi-Fi con
  contraseña solo para el personal, o dejá el panel solo en la PC (`PANEL_BIND=127.0.0.1` y
  `PANEL_ALLOW_LAN=false` en `.env`).
- **Copias de seguridad:** se guardan cifradas en la carpeta `backups/` de la misma computadora. Copiala a otro lugar
  (pendrive, Google Drive) con regularidad, y guardá el archivo `.env` (tiene la clave) en un pendrive.

## Seguridad

- Las contraseñas se guardan con argon2id (no se pueden leer). La primera del administrador es provisoria, se genera
  al azar y el panel obliga a cambiarla. No hay contraseñas fijas en el código.
- Cada pantalla y cada acción del servidor revisan el rol del usuario. El intento de adivinar contraseñas se frena
  después de varios errores.
- La base de datos y Redis nunca se publican. En un servidor solo se abren los puertos 80 y 443 (HTTPS automático con
  Let's Encrypt); en una PC, solo el puerto del panel.
- Contra ataques desde otros sitios web, cada acción revisa de dónde viene el pedido (encabezado `Origin`). En la red
  del local solo se acepta la dirección IP privada de la PC, nunca un nombre.
- La IA nunca decide precios: los calcula el sistema. No puede ejecutar consultas libres en la base de datos.
- Si encontrás un problema de seguridad, avisá en privado al dueño del repositorio, no en un issue público.

## Comandos útiles

Se ejecutan en la carpeta del sistema (en Windows, desde Ubuntu): `cd ~/rotiseria-panel`.

| Para… | Comando |
|---|---|
| Crear la configuración (`.env`) | `scripts/setup.sh` |
| Instalar o actualizar (después de `git pull`) | `scripts/update.sh` |
| Prender / apagar (los datos quedan) | `scripts/start.sh` / `scripts/stop.sh` |
| Revisar la configuración | `scripts/check-env.sh` |
| Contraseña olvidada | `scripts/reset-password.sh <usuario>` |
| Copia de seguridad ahora | `scripts/backup.sh` |
| Probar una copia sin tocar nada | `scripts/restore.sh --verify backups/<carpeta>` |
| Restaurar una copia | `scripts/restore.sh backups/<carpeta>` |
| Demostración (carpeta aparte) | `scripts/setup.sh --demo`, `scripts/demo.sh` y `scripts/demo.sh --borrar` |

> ⚠️ Nunca uses `docker compose down -v`: **borra todos los datos** (pedidos, clientes, productos y la sesión de
> WhatsApp).

## Cómo está hecho

Cuatro servicios en Docker Compose, más las copias de seguridad:

- `postgres` (PostgreSQL 16): todos los datos. El esquema se cambia solo con migraciones SQL versionadas (`db/`).
- `redis` (Redis 7, Redis Streams): cola de mensajes salientes de WhatsApp.
- `bot` (Node 22 + Baileys): WhatsApp, avisos e IA.
- `panel` (Next.js 16, React 19, Tailwind CSS 4): pantallas y API.
- `backup`: una copia diaria de la base y de las imágenes. En un servidor se suma `caddy` (HTTPS).

Archivos de Compose: `compose.yml` (base) más `compose.local.yml` (PC del negocio), `compose.prod.yml` (servidor) o
`compose.dev.yml` (desarrollo, con recarga en caliente). Los scripts eligen el que corresponde según `.env`.

Para modificar el código: `scripts/setup.sh --dev` y `scripts/start.sh` (panel en <http://localhost:3000>).
Pruebas:

```bash
scripts/smoke-test.sh --services   # configuración y servicios
db/tests/test-migrations.sh        # migraciones y permisos de la base
scripts/test-panel.sh              # pruebas del panel
scripts/test-bot.sh                # pruebas del bot (WhatsApp simulado)
scripts/smoke-panel.sh             # prueba completa del panel (versión de producción)
scripts/smoke-bot.sh               # bot real: QR, cola y reinicios (necesita internet)
```
