# Guía de instalación

Esta guía es para alguien que **no es programador**. Cada paso dice qué hacer y qué tenés que ver en la pantalla.
Los comandos se copian y se pegan tal cual: en la terminal de Ubuntu se pega con **clic derecho** o **Ctrl + Shift + V**.

Hay tres formas de instalarlo:

1. **[En una PC del negocio](#1-en-una-pc-del-negocio-windows)**: lo más común. El panel se usa en esa PC y en las
   tablets y celulares conectados al Wi-Fi del local.
2. **[Probar la demostración](#2-probar-la-demostración)**: una copia aparte con datos inventados, para conocer el
   sistema sin cargar nada.
3. **[Servidor con dominio y HTTPS](#3-servidor-con-dominio-y-https)**: para entrar desde cualquier lugar (fuera del
   local, otra sucursal), con conexión cifrada.

---

## 1. En una PC del negocio (Windows)

Necesitás Windows 10 (versión 22H2) o Windows 11, 8 GB de RAM (mínimo 4 GB libres), 10 GB de disco e internet.
La PC tiene que quedar prendida mientras el local atiende.

### Paso 1: instalar Ubuntu (WSL)

1. Abrí el menú Inicio, escribí **PowerShell**, hacé clic derecho en **Windows PowerShell** → **Ejecutar como
   administrador**.
2. Pegá este comando y apretá Enter:

   ```powershell
   wsl --install -d Ubuntu
   ```

3. Cuando termine, **reiniciá la PC**.
4. Al volver, se abre sola una ventana negra de **Ubuntu** que pide un nombre de usuario y una contraseña. Elegí
   cualquiera (por ejemplo `local`) y **anotá la contraseña**: Ubuntu la pide a veces. Mientras la escribís no se ven
   las letras; es normal.

Si la ventana no se abre sola, buscá **Ubuntu** en el menú Inicio.

### Paso 2: instalar Docker Desktop

Docker es el programa que hace funcionar el sistema (base de datos, panel y WhatsApp) sin instalar cada cosa por
separado.

1. Descargalo de <https://www.docker.com/products/docker-desktop/> (botón **Download for Windows**) e instalalo con
   las opciones que vienen marcadas.
2. Abrí Docker Desktop. Si pide crear una cuenta, podés tocar **Skip** (no hace falta).
3. Andá a la ruedita ⚙️ (**Settings**):
   - **General** → marcá **Start Docker Desktop when you sign in to your computer**: así el sistema se prende solo
     cada vez que se prende la PC.
   - **Resources** → **WSL integration** → activá **Ubuntu** → **Apply & restart**.

Para comprobarlo, en la ventana de Ubuntu escribí:

```bash
docker compose version
```

Tiene que responder algo como `Docker Compose version v2…`. Si dice `command not found`, revisá el punto
**WSL integration** y cerrá y volvé a abrir Ubuntu.

### Paso 3: descargar el sistema

En Ubuntu:

```bash
cd ~
git clone <dirección de este repositorio> rotiseria-panel
cd rotiseria-panel
```

Reemplazá `<dirección de este repositorio>` por la dirección que aparece en GitHub, en el botón verde **Code**.

> Importante: el sistema tiene que quedar dentro de Ubuntu (la carpeta `~`), **no** en `C:\` ni en el Escritorio de
> Windows. En Windows funciona mucho más lento.

### Paso 4: crear la configuración

```bash
scripts/setup.sh
```

Crea el archivo `.env` con contraseñas al azar para la base de datos, los servicios internos y las copias de
seguridad. No hace falta anotarlas. Tiene que terminar con `Configuración revisada: OK`.

**Guardá una copia del archivo `.env` en un pendrive** (o en un gestor de contraseñas): tiene la clave de las copias
de seguridad y sin ella no se pueden restaurar. Desde Windows está en el Explorador de archivos: **Linux** →
**Ubuntu** → `home` → tu usuario → `rotiseria-panel` (es un archivo oculto: activá **Vista → Mostrar → Elementos
ocultos**).

### Paso 5: instalar

```bash
scripts/update.sh
```

**La primera vez tarda** (entre 10 y 30 minutos según la PC y la conexión): descarga e instala todo. Al terminar
muestra:

- la dirección del panel en esa PC: <http://localhost:3000>;
- la dirección para las tablets y celulares del local, por ejemplo `http://192.168.0.10:3000`;
- el usuario **admin** y su **contraseña provisoria**.

### Paso 6: entrar por primera vez

Abrí <http://localhost:3000> en el navegador de la PC, entrá con `admin` y la contraseña provisoria. El panel pide
elegir una propia (mínimo 8 caracteres; puede ser una frase):

![Primer ingreso: usuario admin, contraseña provisoria y contraseña nueva](img/primer-ingreso.gif)

Si perdiste la contraseña provisoria: `scripts/reset-password.sh admin` da una nueva.

### Paso 7: cargar tu negocio

Como **admin**, en **Configuración**:

1. **Información del negocio:** nombre, dirección, teléfono y tu **logo**.
2. **Horarios de atención**.
3. **Zonas de delivery** con su costo de envío, **Métodos de pago** y **Configuración de pedidos** (pedido mínimo y
   más).
4. **Usuarios del sistema:** creá uno para cada persona que atiende (rol **Atención**) y para la cocina (rol
   **Cocina**). A cada uno le ponés una contraseña provisoria y se la pasás; el panel le pide elegir una propia al
   entrar.

Después, en **Productos**, cargá tu menú con precios, tamaños, extras y fotos. Cómo se usa cada pantalla:
[USO.md](USO.md).

### Paso 8: tablets y celulares del local

Las tablets (por ejemplo la de la cocina) y los celulares conectados **al mismo Wi-Fi** que la PC entran con la
dirección que mostró el paso 5, por ejemplo `http://192.168.0.10:3000`. Para verla de nuevo: `scripts/start.sh`.

- La primera vez, Windows puede preguntar si permite el acceso de **Docker Desktop** a la red: elegí **Redes
  privadas** y **Permitir**.
- Si no abre, revisá que el Wi-Fi de la PC esté como **red privada** (Configuración de Windows → Red e Internet →
  Wi-Fi → tu red → **Privada**).
- Si el router le da otra dirección a la PC (pasa a veces al reiniciarlo), `scripts/start.sh` muestra la nueva. Para
  que no cambie, se puede reservar la dirección en el router (la opción suele llamarse "DHCP estático" o "reserva de
  IP").

> **Seguridad:** dentro del local la conexión **no va cifrada**. Usá un Wi-Fi con contraseña y solo para el personal;
> si el local tiene Wi-Fi para clientes, que sea otro. Si no vas a usar tablets ni celulares, en `.env` poné
> `PANEL_BIND=127.0.0.1` y `PANEL_ALLOW_LAN=false` y ejecutá `scripts/start.sh`: el panel solo se abre en la PC.

### Paso 9: conectar WhatsApp (opcional)

1. **Configuración** → **WhatsApp** → aparece un código QR.
2. En el teléfono del negocio: WhatsApp → **Dispositivos vinculados** → **Vincular un dispositivo** → escaneá el QR.
3. Arriba del panel tiene que decir **WhatsApp conectado**.

> La conexión con WhatsApp es **no oficial**: WhatsApp puede bloquear el número, sobre todo si manda muchos mensajes.
> Probá primero con un número que no sea el principal.

Los avisos automáticos al cliente ("tu pedido salió") vienen apagados. Para usarlos: en `.env` poné
`WHATSAPP_NOTIFICATIONS_ENABLED=true`, ejecutá `scripts/start.sh` y elegí qué avisos mandar en **Configuración** →
**Avisos de WhatsApp**.

### Uso de todos los días

- **El sistema se prende solo** cuando se prende la PC y se inicia sesión en Windows (Docker Desktop arranca solo y
  levanta todo). Conviene que la PC **no se suspenda** mientras el local atiende: Configuración de Windows → Sistema
  → Inicio/apagado y suspensión → **Nunca**.
- **Apagarlo** a mano (los datos quedan guardados): `scripts/stop.sh`. Para volver a prenderlo: `scripts/start.sh`.
  Los dos se ejecutan en Ubuntu, dentro de la carpeta: `cd ~/rotiseria-panel`.
- **Actualizar** a una versión nueva: `git pull && scripts/update.sh`. Hace una copia de seguridad antes y guarda la
  versión anterior por si hay que volver atrás.

> ⚠️ Nunca uses `docker compose down -v`: **borra todos los datos** (pedidos, clientes, productos y la sesión de
> WhatsApp).

### Copias de seguridad

Son **automáticas**: una por día, cifradas, en la carpeta `backups/` del sistema. Si la PC estuvo apagada, la copia
del día se hace apenas se vuelve a prender. Se guardan las últimas 14.

Desde Windows se ven en el Explorador de archivos: **Linux** → **Ubuntu** → `home` → tu usuario → `rotiseria-panel` →
`backups`. **Copialas a otro lugar** (Google Drive, otro pendrive) cada tanto: si se rompe el disco, se pierden también
las copias. Como están cifradas, nadie puede leer los datos de tus clientes sin la clave (que está en tu `.env`).

```bash
scripts/backup.sh                               # hacer una copia ahora
scripts/restore.sh --verify backups/<carpeta>   # comprobar que una copia sirve, sin tocar nada
scripts/restore.sh backups/<carpeta>            # volver a esa copia (pide escribir RESTAURAR)
```

La restauración primero guarda una copia de lo que hay ahora, así que se puede deshacer.

**Pasar el sistema a otra PC:** en la PC nueva hacé los pasos 1 a 3, copiá tu `.env` (el del pendrive) a la carpeta
`rotiseria-panel`, ejecutá `scripts/update.sh`, copiá la carpeta de la última copia a `backups/` y restaurala con
`scripts/restore.sh backups/<carpeta>`.

---

## 2. Probar la demostración

La demostración trae un negocio inventado ("[DEMO] Rotisería Don Pepe") con menú, clientes, unos 600 pedidos de los
últimos dos meses, pedidos en curso y chats de ejemplo. Todo dice `[DEMO]`. **No manda ningún WhatsApp.**

Va en una **carpeta aparte**, así nunca se mezcla con los datos reales. Con los pasos 1 y 2 hechos:

```bash
cd ~
git clone <dirección de este repositorio> rotiseria-demo
cd rotiseria-demo
scripts/setup.sh --demo
scripts/demo.sh
```

Al final muestra las contraseñas provisorias de dos cuentas de prueba, `demo.atencion` y `demo.cocina`, y la del
admin. La demo se abre en <http://localhost:3100> (otra dirección que la instalación real, así pueden estar prendidas
las dos; si la PC anda lenta, apagá la demo con `scripts/stop.sh` desde su carpeta).

Para borrarla cuando termines:

```bash
cd ~/rotiseria-demo
scripts/demo.sh --borrar
cd ~ && rm -rf rotiseria-demo
```

`--borrar` pide escribir `BORRAR` y **se niega** si encuentra productos, pedidos o clientes que no son `[DEMO]`.

---

## 3. Servidor con dominio y HTTPS

Para entrar desde cualquier lugar (celulares fuera del local, varias sucursales), con la conexión cifrada.

Necesitás:

- Un **servidor (VPS)** con Ubuntu 22.04 o 24.04 y 2 GB de RAM o más (por ejemplo DigitalOcean, Hetzner, Contabo,
  Vultr).
- Un **dominio** (por ejemplo `pedidos.mirotiseria.com`) con un registro **A** que apunte a la IP del servidor.
  Se configura en el lugar donde compraste el dominio.
- Los puertos **80 y 443** abiertos en el firewall del proveedor.

En el servidor:

```bash
# 1. Docker (instalador oficial)
curl -fsSL https://get.docker.com | sh

# 2. El sistema
git clone <dirección de este repositorio> rotiseria-panel
cd rotiseria-panel

# 3. Configuración con tu dominio
scripts/setup.sh --production pedidos.mirotiseria.com

# 4. Instalar y prender (construye, prepara la base y saca el certificado HTTPS solo)
scripts/update.sh
```

Al terminar muestra la contraseña provisoria del admin. Entrá a `https://pedidos.mirotiseria.com` con `admin` y esa
contraseña. Desde ahí, igual que en la PC: pasos 7 y 9.

- **Guardá una copia del archivo `.env`** fuera del servidor: tiene la clave de las copias de seguridad.
- El sistema se prende solo si el servidor se reinicia.
- **Actualizar:** `git pull && scripts/update.sh`.

---

## Inteligencia artificial (opcional)

La IA contesta por WhatsApp en los chats que pongas en modo **IA**: responde consultas, arma pedidos con los precios
del sistema (entran como "Nuevo" para que una persona los confirme) y transcribe audios. Ante cualquier duda pasa el
chat a una persona.

1. Sacá una clave de API en tu proveedor: OpenAI, Google Gemini, DeepSeek, Groq u OpenRouter (o un Ollama propio).
2. Completá en `.env`: `AI_ENABLED=true`, `OPENAI_API_KEY` (tu clave), `OPENAI_MODEL` y los precios `AI_PRICE_*`.
   Si no es OpenAI, también `OPENAI_BASE_URL`. La explicación de cada variable y las direcciones de cada proveedor
   están en el archivo `.env.example`.
3. Revisá con `scripts/check-env.sh` y aplicá el cambio con `scripts/start.sh`.
4. Como admin: **Configuración** → **Inteligencia artificial** → **Activar la IA** y elegí el límite de gasto por día.
5. En **Chats**, poné la conversación en **IA**. Si respondés vos desde el panel, la IA se pausa en ese chat.

**Tu clave de API es como una tarjeta de crédito:** no la compartas ni la subas a internet. El archivo `.env` nunca
se sube a GitHub.

---

## Problemas comunes

| Qué pasa | Qué hacer |
|---|---|
| `port is already allocated` | Otro programa usa el puerto 3000. En `.env` cambiá `PANEL_HOST_PORT=3000` por `3001` y, en `PANEL_ORIGIN`, los dos `3000` por `3001`. Después `scripts/start.sh`. |
| `Cannot connect to the Docker daemon` | Docker Desktop no está abierto. Abrilo, esperá a que diga *Engine running* y repetí. |
| `No such file or directory` al ejecutar `scripts/…` | Estás en otra carpeta. Primero `cd ~/rotiseria-panel`. |
| Olvidé la contraseña | `scripts/reset-password.sh admin` (o el usuario que sea) da una provisoria nueva. |
| El panel no abre en la PC | `scripts/start.sh`: prende lo que falte y muestra la dirección. |
| La tablet no abre el panel | Revisá el [paso 8](#paso-8-tablets-y-celulares-del-local): mismo Wi-Fi, red privada y la dirección que muestra `scripts/start.sh`. |
| Arriba dice **Bot sin señal** | `scripts/start.sh`. Si sigue, mirá qué pasa con `docker logs rotiseria-panel-bot-1 --tail 30`. |
| La PC anda lenta | Docker usa memoria. Si la demo está prendida, apagala con `scripts/stop.sh` desde su carpeta. |
| Falla `wsl --install` | Actualizá Windows (Windows Update) y repetí el paso 1. |
