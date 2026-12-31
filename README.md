# Sori

Base móvil para iOS y Android con Expo SDK 58, TypeScript y NativeWind.

## Desarrollo

Requisitos: Node.js 24.3 o superior de la rama 24 LTS, Bun, Xcode 26.4 o superior para iOS y Android SDK 37 para Android.

```bash
bun install
bun ios       # Compilar y abrir en iOS
bun android   # Compilar y abrir en Android
bun dev       # Iniciar Metro para el development client
bun ts        # Verificar TypeScript
```

## Estructura

- `src/app/`: pantallas y navegación con Expo Router.
- `src/api/`: cliente HTTP y un ejemplo de consulta a un servicio web público.
- `src/components/`: proveedores, colores y fuentes Inter.
- `src/lib/`: utilidades, almacenamiento local MMKV, cliente de TanStack Query y estilos.
- `app.json`: configuración de Sori e identificador `com.pm.sori` para ambas plataformas.

## Datos web

La pantalla inicial permite probar una consulta a JSONPlaceholder mediante `ExampleHooks.useExample()`. La consulta solo se realiza al pulsar el botón y no requiere credenciales ni un servidor propio.

El ejemplo se organiza en tres archivos dentro de `src/api/Example/`:

- `Example.Schemas.ts`: esquema Zod y tipo TypeScript.
- `Example.Service.ts`: solicitud HTTP con Ky y validación de la respuesta.
- `Example.Hooks.ts`: consulta con TanStack Query.

Las consultas usan el cliente común definido en `src/lib/qc.ts` y pueden persistirse localmente con MMKV. `src/lib/mmkv` también contiene un adaptador para persistir estado local con Zustand.

## Compilación

`bun prebuild` genera los proyectos nativos. Los scripts `build:dev:*`, `build:prev:*` y `build:prod:*` permiten usar EAS Build local después de configurar los perfiles en `eas.json`.

### Pantalla de arranque

El plugin `expo-splash-screen` en `app.json` define el fondo, la imagen y el ancho del splash nativo de iOS y Android. `android.adaptiveIcon` define el icono predeterminado del lanzador Android. Mientras el splash está visible, Sori prepara las fuentes, la caché de portadas, la WebView de WebPO y la sesión de reproducción. Una vez lista la interfaz, da hasta 2,5 segundos adicionales a la WebView y a la sesión.

1. Guarda el nuevo diseño de arranque como un PNG cuadrado con transparencia y el logo centrado. Configura `image`, `backgroundColor` e `imageWidth` en el plugin. Sori usa actualmente `adaptive-icon-gray.png` como imagen de arranque.
2. Aplica la configuración con `bun run prebuild --no-install` y recompila con `bun ios` o `bun android`.
3. Comprueba un arranque en frío en una compilación de distribución. El cliente de desarrollo y Expo Go pueden presentar diferencias. [Documentación de Expo SDK 58](https://docs.expo.dev/versions/v58.0.0/sdk/splash-screen/)

En el cliente de desarrollo, `bun dev` activa la preparación anticipada por defecto.
Para comparar contra la preparación al tocar Play, usa
`EXPO_PUBLIC_SORI_PROFILE_STARTUP=0 bun dev`. El diario registra el primer
frame de JavaScript para la interfaz, el retraso del primer toque en Reproducidos
recientemente y la demora máxima del hilo de JavaScript antes y después de leer
el cuerpo del script del reproductor. Se pueden cruzar con `splash_hidden` y
`queue_native/started` para comparar el arranque de la interfaz con el del audio.

Sori guarda en SQLite los detalles consultados de álbumes y artistas de Últimos
lanzamientos, Reproducidos recientemente y Biblioteca, que incluye Añadidos
recientemente. Últimos lanzamientos también guarda los detalles que ya consulta
para sus tarjetas. Se conservan hasta 256 detalles y se actualizan en segundo
plano cuando quedan desactualizados. La caché de metadatos funciona
independientemente de las descargas de audio.

## Diagnósticos automáticos en Supabase

Sori usa una sesión anónima de Supabase para identificar cada instalación sin pedir
cuenta, correo ni código. El ID aparece en Diagnósticos después del primer envío
y también se puede consultar en la tabla. Una reinstalación o la pérdida de la
sesión anónima puede generar otro ID.

### Configurar el proyecto

1. Crea un proyecto en [Supabase](https://supabase.com/dashboard). En
   **Authentication → Sign In / Providers**, activa **Allow anonymous sign-ins**.
2. Con la CLI de Supabase instalada, ejecuta desde la raíz del repositorio:

   ```sh
   supabase login
   supabase link --project-ref TU_PROJECT_REF
   supabase db push --remote
   supabase functions deploy diagnostics-ingest --use-api
   ```

   La migración crea las tablas privadas, activa `pg_cron` y programa el borrado.
   La función valida el JWT con Supabase Auth y usa las credenciales de servidor
   que Supabase le proporciona. En un proyecto compartido, revisa las migraciones
   pendientes antes de ejecutar `db push`.
3. Copia `.env.example` a `.env.local`. Usa el **Project URL** para
   `EXPO_PUBLIC_SUPABASE_URL` y la **Publishable key** (`sb_publishable_…`) de
   **Settings → API Keys** para `EXPO_PUBLIC_SUPABASE_KEY`.
4. Reinicia Metro para probar o genera un nuevo archivo de Xcode para TestFlight
   con esas variables disponibles al empaquetar JavaScript. El envío se activa en
   las compilaciones con las dos variables. Para comprobarlo, abre Sori, marca un
   problema en Diagnósticos y mantén la app activa. El incidente puede tardar
   unos minutos en aparecer.

### Retención y consulta

Sori inicia el envío al entrar en primer plano y registra los tiempos, las
confirmaciones y los reintentos como eventos `diagnostics_sync`. Envía los
incidentes con referencias al diario y un extracto breve, y actualiza un resumen
por sesión. El diario, los resúmenes y las incidencias se envían en gzip.
Los eventos completos se guardan en bloques del diario por sesión y secuencia.
Supabase devuelve la última secuencia confirmada y Sori conserva ese dato entre
reinicios. Los eventos no confirmados se vuelven a intentar cuando abras la app
con conexión. Cuando
un comando queda bloqueado por una interrupción, incluye referencias a su inicio
y a la notificación de iOS disponibles, aunque sean anteriores a la ventana.
El diario que respalda el reintento conserva
hasta siete días o 12 MiB, lo que ocurra primero. El registro está siempre activo.
Al abrir Sori con una nueva versión o compilación, se borran el diario local y las
exportaciones en caché de las versiones anteriores. **Eliminar registros** borra
el diario de esa instalación. Las copias
recibidas en Supabase siguen el borrado diario de registros de más de 14 días,
programado a las 04:25 UTC.

El servidor acepta hasta 5 MiB por instalación por día UTC, sin tope compartido.
Para el diario cuentan los bytes gzip de los tramos nuevos aceptados. Para los
resúmenes e incidencias comprimidos cuentan los bytes gzip de cada registro nuevo
o revisado que se guarda. Los clientes anteriores siguen contabilizando sus
reportes por tamaño JSON. Todos los formatos comparten el presupuesto diario.
El servidor limita por separado cada bloque gzip y su contenido descomprimido a
192 KiB. Aplicar la migración actualizada y desplegar `diagnostics-ingest` antes
de distribuir el cliente que envía reportes comprimidos.
El trabajo de limpieza emite una advertencia en los registros de Postgres si la tabla,
el diario y sus índices suman 100 MB. Consulta el tamaño en
`public.sori_diagnostics_storage` y el resultado de la tarea en **Integrations → Cron**.

### Consultar el diario completo

El diario puede incluir títulos de canciones y términos de búsqueda. Sus bloques
y su índice son privados. En el editor SQL puedes ver el último evento confirmado,
el retraso respecto del resumen y los huecos ya detectados en el diario local.
Los números de secuencia comienzan de nuevo con cada sesión.

```sql
select session_id, app_version, build_version, last_event_at, last_received_at,
       confirmed_through, reported_through, sequences_after_cursor,
       missing_sequences, dropped_events
from public.sori_diagnostic_journal_sessions
where installation_id = 'ID_DE_INSTALACION'
order by coalesce(last_event_at, reported_at) desc;
```

`sequences_after_cursor` compara el último resumen recibido con el último bloque.
Si el teléfono aún no sincroniza un resumen nuevo, el servidor solo conoce el
tramo que ya recibió. `missing_sequences` identifica huecos observados y
`dropped_events` cuenta los eventos descartados que reportó la captura local.
Un build anterior solo habrá enviado el resumen y las ventanas de incidencias.
Una compilación nueva puede recuperar los eventos que todavía queden en el diario
local cuando se abra con conexión.

Para recuperar una sesión como JSON por líneas con la CLI vinculada, sustituye
los dos identificadores y conserva el orden por secuencia:

```sh
supabase db query --remote --read-only --output-format json \
  "select encode(gzip, 'base64') as gzip from public.sori_diagnostic_journal_chunks where installation_id = 'ID_DE_INSTALACION' and session_id = 'ID_DE_SESION' order by first_sequence" \
  | bun -e 'const {rows} = await Bun.stdin.json(); for (const row of rows) for (const event of JSON.parse(new TextDecoder().decode(Bun.gunzipSync(Buffer.from(row.gzip, "base64")))).events) console.log(JSON.stringify(event))'
```

### Consultar incidencias

Para revisar un fallo, consulta **SQL Editor** o conecta el
[MCP de Supabase](https://supabase.com/docs/guides/getting-started/mcp) con
`project_ref` y `read_only=true`. Pide por versión, build, instalación o rango
horario. Por ejemplo, para listar los incidentes recibidos completos del build 4:

```sql
select installation_id, session_id, occurred_at, payload -> 'incident' as incident
from public.sori_diagnostics
where app_version = '0.1.2' and build_version = '4'
  and kind = 'incident' and payload ->> 'part' = '0'
order by occurred_at desc
limit 50;
```

Para recuperar el contexto de una incidencia comprimida, usa los rangos
inclusivos `[primeraSecuencia, últimaSecuencia]` de `payload->'contextRanges'`.
Lee el diario de la misma instalación y sesión y selecciona los eventos cuyas
secuencias estén dentro de esos rangos. El registro completo está en
`encode(record_gzip, 'base64')`. Al descomprimirlo, `payload.keyEvents` contiene
los eventos esenciales para consultar la incidencia si faltan bloques del diario.

Para recuperar los eventos de un incidente antiguo dividido, consulta las partes
con la misma instalación, sesión, `revision`,
`payload->'incident'->>'firstSequence'` y `payload->>'contextId'` de la parte 0.
Ordénalas por `(payload->>'part')::int`. La parte 0 se confirma al final.

El diario completo conserva también los intentos que terminan bien. Para
investigar estos flujos dentro de una sesión, usa los siguientes campos:

| Flujo | Campos y eventos |
| --- | --- |
| Error de JavaScript | `fingerprint` y `framePositions` agrupan errores de la misma compilación. En errores no capturados, `occurrenceId`, `positionMs` e `intent` dan el contexto del reproductor. |
| Preparación de audio | `audioAttemptId` vincula la resolución en la cola con el productor SABR nativo. `jobId` y `transferId` identifican el trabajo y la transferencia. Los eventos de cierre incluyen el resultado, la etapa y el tiempo. |
| Catálogo | `catalogRequestId` vincula la respuesta HTTP con la lectura del cuerpo. `catalogSessionId` vincula las solicitudes de configuración con el resultado de esa sesión. `catalogOperationId` vincula el inicio y el resultado de la operación de la app. Las operaciones simultáneas pueden compartir sesión. |
| Portadas | `artworkAttemptId` vincula las etapas de caché, los reintentos y el resultado al mostrar la alternativa remota. Los errores de inicialización señalan la etapa de almacenamiento o de carga de la biblioteca. |
