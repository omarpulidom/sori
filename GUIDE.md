# Wimbi — Guía funcional y técnica para desarrollar una aplicación musical

**Fecha del análisis:** 17 de diciembre de 2026  
**Aplicación de referencia:** Wimbi (nombre histórico TunaMusic)  
**Compilación estudiada:** Android 1.1.9, versionCode 12, `com.wimbi.music`  
**Tecnología:** Expo SDK 54, React Native 0.81.5, Hermes v96  
**Objetivo:** utilizar las capacidades identificadas y su arquitectura como referencia para desarrollar y mejorar una aplicación musical propia.

Esta guía amplía [ANALYSIS.md](ANALYSIS.md). Recoge las funcionalidades identificadas en el APK y explica su implementación, con especificaciones y decisiones propuestas para un producto nuevo. Las pantallas y funciones se han reconstruido mediante análisis estático del código descompilado. Por tanto, la disponibilidad en una instalación real, las respuestas de los proveedores y la experiencia visual en ejecución siguen pendientes de verificación.

**Convenciones de evidencia:** `JS:L12345` indica una línea física de [hermes/decompiled.js](hermes/decompiled.js). `ASM:#12345` indica una función de [hermes/disassembled.hasm](hermes/disassembled.hasm). Las propuestas de desarrollo se identifican como tales. Las funciones y nombres de módulos citados proceden del bundle, no de un repositorio de código fuente original.

## Índice

- [Parte I: Inventario funcional](#parte-i-inventario-funcional-de-la-aplicaci%C3%B3n)
  - [Mapa de pantallas y características](#2-mapa-de-pantallas-y-caracter%C3%ADsticas)
- [Parte II: Arquitectura y guía técnica](#parte-ii-arquitectura-funcionamiento-interno-y-gu%C3%ADa-t%C3%A9cnica-para-una-nueva-aplicaci%C3%B3n)
  - [Catálogo y búsqueda](#4-cat%C3%A1logo-musical-y-b%C3%BAsqueda)
  - [Recomendaciones](#5-personalizaci%C3%B3n-recomendaciones-y-descubrimiento)
  - [Importación de playlists](#6-importaci%C3%B3n-y-resoluci%C3%B3n-de-playlists)
  - [Reproducción](#7-reproducci%C3%B3n-y-streaming)
  - [Audio local y offline](#8-audio-local-descargas-autorizadas-y-offline)
  - [Letras](#9-letras-sincronizadas)
  - [Biblioteca y datos](#10-biblioteca-datos-y-persistencia)
  - [Copias de seguridad](#11-copias-de-seguridad-y-portabilidad)
  - [Estadísticas](#12-estad%C3%ADsticas-de-escucha)
  - [Navegación y temas](#13-arquitectura-visual-navegaci%C3%B3n-y-temas)
  - [Red y fiabilidad](#14-red-fiabilidad-rendimiento-y-seguridad-de-datos)
  - [Arquitectura local y servicios externos](#15-arquitectura-local-y-servicios-externos)
  - [Estructura del proyecto](#16-estructura-sugerida-del-proyecto-nuevo)
  - [Hoja de ruta](#17-hoja-de-ruta-de-desarrollo)
  - [Mejoras](#18-mejoras-sobre-la-aplicaci%C3%B3n-analizada)
  - [Evaluación del resultado](#19-evaluaci%C3%B3n-del-resultado)

---

# Parte I. Inventario funcional de la aplicación

## 1. Visión general del producto

Wimbi reúne descubrimiento de música, reproducción de vídeos musicales, personalización y una biblioteca local. La experiencia se basa en una biblioteca y un perfil locales. El catálogo de reproducción remoto proviene de YouTube y YouTube Music. Las listas de otros servicios se incorporan mediante referencias y coincidencias de canciones.

La experiencia tiene una navegación principal de inicio, búsqueda, biblioteca y perfil, acompañada de pantallas secundarias para reproductor, cola, artistas, álbumes, letras, temas y descubrimiento.

## 2. Mapa de pantallas y características

El siguiente inventario cubre las familias de funciones identificadas, incluidos los módulos condicionales que comparte el bundle con otras plataformas o configuraciones.

### 2.1 Inicio y descubrimiento

| Capacidad | Comportamiento identificado | Evidencia |
|---|---|---|
| Inicio musical | Carriles de contenido musical, selecciones y navegación hacia canciones, álbumes, listas y artistas. | JS:L340072 (`getHomeShelves`), L915756–915881 |
| Modos de inicio | Navegación entre modos y descubrimiento de contenido musical y audiovisual. | JS:L918647 (`HomeModeTabs`), L937807, L941350 |
| Para ti | Feed personalizado según los gustos del usuario. | JS:L911774 (`loadForYou`), L909509 |
| Selección de artistas favoritos | Búsqueda y guardado de artistas desde una tarjeta de calibración de gustos. | JS:L929596 (`CalibrationCard`), L929643, L929888–929933 |
| Progreso de personalización | Barra de progreso, invitación a elegir más artistas y desbloqueo del feed. | JS:L896956, L897277–897405 |
| Canciones recomendadas | Música relacionada con artistas y canciones ya guardados o escuchados. | JS:L909520–909679 |
| Artistas sugeridos | Candidatos relacionados con los artistas y canciones que conoce la biblioteca. | JS:L909210–909340 |
| Mixes diarios | Mezclas generadas a partir de gustos, canciones recientes y artistas. | JS:L910147–910400 |
| Radios personalizadas | Estaciones sugeridas, radio de canción y de artista. | JS:L340681, L910400, L996698, L933069 |
| Playlists recomendadas | Listas relacionadas con los gustos y con candidatos musicales obtenidos del catálogo. | JS:L909681–910012 |
| Lanzamientos | Nuevas publicaciones y lanzamientos de artistas. | JS:L342103, L343645, L345844 |
| Géneros y estados de ánimo | Explorar géneros, tiles de moods y playlists/canciones por género. | JS:L338538, L341882, L342407, L917510, L919207 |
| Explorar por vídeo o canal | Vistas de descubrimiento específicas para categorías audiovisuales y canales. | JS:L941350, L1044742, L1047030 |

### 2.2 Buscador y catálogo

| Capacidad | Comportamiento identificado | Evidencia |
|---|---|---|
| Búsqueda musical | Buscar canciones, artistas, álbumes, listas y vídeos. | JS:L333475, L337094, L338554, L342423 |
| Búsqueda de YouTube | Modo de búsqueda de vídeos musicales y resultados de canales. | JS:L334099, L334687 |
| Resultados agrupados | Categorías de contenido en una búsqueda general. | JS:L338554–339488, L932734–932739 |
| Sugerencias de escritura | Peticiones de autocompletado con temporizador. | JS:L932213–932335, L339633, L339831 |
| Historial de consultas | Guardar búsquedas recientes y borrarlas desde ajustes. | JS:L931033, L936969, L978054–978102 |
| Continuación de resultados | Carga adicional de resultados de YouTube. | JS:L933252 (`loadMoreYouTube`) |
| Acciones desde resultados | Abrir contenido, iniciar reproducción o radio. | JS:L931100, L933069, L933266 |
| Recuperación ante problemas | Cancelación de búsquedas antiguas, resultados parciales y reintentos de interfaz. | JS:L932692–932795, L949527–950184, L955334 |
| Diagnóstico de búsqueda | Clasificación de errores, registro de resultados y opción técnica de compartir diagnóstico. | JS:L953453, L953706, L953793, L954079, L954158 |
| Página de artista | Detalle, canciones, álbumes, lanzamientos, relacionados y radio. | JS:L996338, L998687, L999722, L996698, L343645 |
| Página de álbum | Metadatos y lista de pistas del álbum. | JS:L1000240 |
| Página de playlist | Listas propias y externas. | JS:L988300 |

### 2.3 Reproductor y gestión de cola

| Capacidad | Comportamiento identificado | Evidencia |
|---|---|---|
| Reproducción remota | Reproduce mediante un iframe de YouTube dentro de WebView. | JS:L717856, L723116, L724491–724511 |
| Minirreproductor | Reproductor persistente mientras se navega por la app. | JS:L801757, L897423 |
| Reproductor ampliado | Pantalla de reproducción con portada, controles y acciones. | JS:L955702 |
| Superficies del reproductor | Control del foco, marco del minirreproductor y superficie ampliada. El modo visual se fija en vídeo en esta compilación. | JS:L728243–728385, L955979–956023 |
| Pantalla completa | Estado de vídeo en pantalla completa gestionado por el store y el iframe. | JS:L728252, L728282–728316, L724505 |
| Enlaces desde reproducción | Abrir en YouTube y navegar al detalle del artista o álbum de la pista actual. | JS:L957174, L957348, L957441 |
| Controles de transporte | Reproducir, pausar, anterior, siguiente y posición. | JS:L701075, L701148, L702483, L702950 |
| Duración y progreso | Estado compartido de posición y duración. | JS:L701148–701158 |
| Cola de reproducción | Añadir canciones, ver cola, eliminar pistas, reordenar y limpiar. | JS:L701384, L701612, L701706, L704544, L1020342 |
| Reproducir a continuación | Insertar pista en la posición siguiente. | JS:L701505 |
| Shuffle | Orden aleatorio y tratamiento de elementos fijados. | JS:L697223, L702964 |
| Repetición | Modos de repetir lista, pista o desactivar. | JS:L698597, L703039, L703064, L957568–957577 |
| Autoplay | Continuación automática al terminar la cola si se habilita la preferencia. | JS:L737477, L737575, L978003 |
| Contexto de reproducción | Conservación del origen de la canción y de la cola. | JS:L697745, L699269, L958679 |
| Estado restaurable | Recuperación de snapshot del reproductor. | JS:L704485, L708372 |
| Acciones por canción | Menú compartido para acciones de pista y compartir enlace. | JS:L887080, L889921–890028 |
| Reconexión | Advertencias y recuperación de las reproducciones interrumpidas por la red. | JS:L720898, L730762–730817 |
| Salida de audio | Gestión de cambios de salida y desconexión de audio. | [WimbiAudioRouteModule.java](decompiled/sources/com/wimbi/music/audio/WimbiAudioRouteModule.java):L34–58 |
| Calidad y transiciones | Código de selección/peticiones de calidad, estados de buffering y coordinación de transiciones. | JS:L721610–721625, L723033, L729034–729051 |
| Segundo plano | Implementación de gestión del estado de la app y sesión de audio en el bundle. Su funcionamiento y permisos dependerán de la plataforma y del origen audiovisual. | JS:L724502–724510, L729836–730293 |

### 2.4 Letras y experiencia musical

| Capacidad | Comportamiento identificado | Evidencia |
|---|---|---|
| Letras | Vista dedicada y panel integrado en el reproductor. | JS:L892403, L1001206 |
| Letras sincronizadas | Obtención de letra con marcas de tiempo y seguimiento de la posición. | JS:L330156, L330272–330510, L1001472–1001646 |
| Navegación temporal | Comunicación de la letra con la función de seek del reproductor. | JS:L1001294, L1002066–1002127 |
| Ajuste de sincronización | Offset por canción persistido localmente. | JS:L895784, L1001352–1001361 |

### 2.5 Biblioteca musical

| Capacidad | Comportamiento identificado | Evidencia |
|---|---|---|
| Biblioteca local | Pantalla que centraliza las colecciones y actividad. | JS:L959236 |
| Me gusta | Marcar canciones favoritas y recuperarlas de la colección persistida. | JS:L703408, L286531–286534 |
| Artistas guardados | Guardar artistas y recuperar sus referencias. También son señal de personalización. | JS:L704311, L929643 |
| Álbumes guardados | Colección local de álbumes. | JS:L704391, L286547 |
| Playlists externas guardadas | Guardar referencias a listas y recuperar su portada. | JS:L703866, L703964, L704471 |
| Listas propias | Crear y editar listas de canciones. | JS:L975098, L988300 |
| Añadir canciones | Pantalla de búsqueda y selección destinada a añadir canciones a una lista. | JS:L988896–988926, L1049204 |
| Edición de lista | Nombre, descripción, portada, quitar canciones y eliminar lista. | JS:L890930, L988896–988926 |
| Reordenar contenido | Componentes de arrastre y reordenación de listas. | JS:L970081–970911, L701706 |
| Portadas | Selección de portada guardada; arte generado, collage o placeholder. | JS:L882193, L882713, L883342, L974694–974865 |
| Búsqueda en biblioteca | Barra y manejo de búsqueda dentro de la biblioteca. | JS:L961300 |
| Historial de escucha | Consultar historial, eliminarlo y guardarlo como playlist. | JS:L962272, L993817, L993925 |
| Compartir canciones | Construcción de enlace y payload para compartir. | JS:L889921–890028 |
| Copias de seguridad | Exportación de biblioteca completa o listas a JSON y restauración. | JS:L309930, L310245, L995089, L1032092 |
| Archivos importados | Modelo de activos de audio, reconciliación y pantalla de archivos. La entrada de audio se encuentra deshabilitada en Android. | JS:L713551, L713963, L713997, L976706 |

### 2.6 Importación de playlists de otras aplicaciones

La aplicación ofrece seis fuentes externas, además de su formato propio de backup.

| Origen | Característica |
|---|---|
| Spotify | Importación mediante enlace, lectura de metadatos y resolución de coincidencias musicales. |
| YouTube / YouTube Music | Importación por enlace o ID de playlist con referencias de vídeo. |
| Deezer | Importación por enlace de playlist, incluso enlaces de redirección. |
| Musi | Importación por enlace o código de playlist; procesamiento de datos de la lista. |
| Demus | Importación desde datos exportados. |
| Youtify | Importación desde datos exportados. |
| Archivo de lista | Parser JSON y CSV y código para leer archivos comprimidos compatibles con el importador. |

Incluye selección del origen, lectura de la lista, preparación de pistas, seguimiento de importación y resolución de coincidencias pendientes o fallidas. Se identifican estructuras de lotes y búsqueda concurrente limitada.

**Evidencia:** JS:L975307–975371, L1050319 (`ImportPlaylistScreen`), L1055868 (`resolveTracks`), L1056601–1057537 (`prepareImportTracks`, `parsePlaylistFile`), L1057619.

### 2.7 Perfil, estadísticas y preferencias

| Capacidad | Comportamiento identificado | Evidencia |
|---|---|---|
| Perfil local | Nombre e imagen de perfil almacenados en el dispositivo. | JS:L981550, L981865, L983888, L985656 |
| Estadísticas | Total de reproducciones, actividad reciente, minutos escuchados, racha de días y tops de artistas y canciones. | JS:L981991, L986361–986823 |
| Idioma | Selección de idioma o uso del idioma del dispositivo. | JS:L979101–979215, L263974 |
| Pantalla de inicio | Preferencia sobre pantalla inicial. | JS:L977985, L980423 |
| Autoplay | Preferencia de reproducción al finalizar cola. | JS:L978003–978010 |
| Duración visible | Preferencia de mostrar la duración de pistas. | JS:L978021, L982094 |
| Gestión de datos | Borrado de búsquedas, copia y recuperación de biblioteca. | JS:L978028–978102 |
| Ayuda | Centro de ayuda, artículos y contacto. | JS:L978119, L1034123, L1034654 |
| Información legal | Pantalla de documentos legales, licencias y versión. | JS:L978133, L1034958, L1035228 |

### 2.8 Personalización visual

| Capacidad | Comportamiento identificado | Evidencia |
|---|---|---|
| Temas predefinidos | Galería con paquetes visuales y categorías. | JS:L1021689, L1023609 |
| Colores y apariencia | Selección de paleta, acentos, fondos y estilos. | JS:L273320, L1035605, L1036108–1036166 |
| Materiales y efectos | Variantes visuales, materiales texturizados y shaders. | JS:L278216, L278353, L278927, L299707 |
| Personalización por pantalla | Cambios globales y overrides de configuración por pantalla. | JS:L273281–273383, L275758, L276035 |
| Temas propios guardados | Guardar tema actual, aplicar, eliminar y restaurar valores. | JS:L273494–273595 |
| Fotos y portadas propias | Selección y gestión de imágenes de perfil, portadas y fotos de temas. | JS:L974747, L983888, L281351 |
| Adaptación visual | Layouts de inicio según tamaño de pantalla y navegación adaptativa. | JS:L915756–915881 |
| Accesibilidad | Propiedades de roles, texto escalable y áreas seguras en componentes. | JS:L982754, L978628, L1020299 |

El inventario de temas contiene categorías de temas personalizados, oscuros, claros, deportivos, tiernos, festivos y de lujo (JS:L1023609).

### 2.9 Capacidades presentes para otras configuraciones

| Capacidad | Situación en el artefacto |
|---|---|
| Audio local | El importador Android devuelve `unsupported`; existe un cliente de audio nativo condicionado a iOS. |
| Siri y CarPlay | Código de búsqueda Siri, navegación, cola y acciones CarPlay; configuración iOS presente. No se verificó un binario iOS. |
| Descargas musicales completas | Existen métodos de descarga en dependencias, sin una ruta activa de descarga musical identificada en Android. |

**Evidencia:** JS:L299707–299713, L713551–713555, L713963–713997, L712790–712870, L729438–730293, L1073822, L1076222.

---

# Parte II. Arquitectura, funcionamiento interno y guía técnica para una nueva aplicación

## 3. Stack tecnológico y arquitectura de referencia

### 3.1 Stack identificado en Wimbi

| Componente | Tecnología |
|---|---|
| Aplicación móvil | Expo SDK 54 y React Native 0.81.5 |
| Motor JS | Hermes v96 |
| Empaquetado | Metro |
| Navegación | React Navigation |
| Estado | Zustand 4.5.7 |
| Persistencia | AsyncStorage 2.2.0 sobre SQLite de Android |
| Catálogo | `youtubei.js` 16.0.1 |
| Reproducción | `react-native-webview` 13.15.0 |
| Red | fetch, OkHttp nativo, NetInfo |
| UI | Reanimated, Gesture Handler, Skia, Screens, Safe Area Context, sliders |
| Archivos | Expo FileSystem, DocumentPicker y módulo nativo de guardado |
| Letras | LRCLIB y código de consulta de letras del catálogo |
| Extensiones Android | WimbiDocumentSaver, WimbiAudioRoute, BoundedOkHttpClientFactory |

Referencias: [MainApplication.java](decompiled/sources/com/wimbi/music/MainApplication.java):L45–77, L116–125; [BuildConfig.java](decompiled/sources/com/wimbi/music/BuildConfig.java):L5–13; [app.config](decompiled/resources/assets/app.config):L1; JS:L1035463–1035573.

### 3.2 Arquitectura observada

```mermaid
flowchart TD
    UI[Inicio / búsqueda / biblioteca / perfil] --> Catalog[Servicios de catálogo]
    Catalog --> YT[YouTube y YouTube Music]
    UI --> Rec[Algoritmos locales de recomendación]
    Rec --> Catalog
    UI --> Import[Importadores]
    Import --> Match[Resolución de pistas]
    Match --> Catalog
    UI --> Player[Store y coordinador de reproducción]
    Player --> WV[WebView e iframe de YouTube]
    WV --> Player
    UI --> Library[Store de biblioteca y preferencias]
    Rec --> Library
    Player --> Library
    Import --> Library
    Library --> DB[AsyncStorage / SQLite]
    Library --> Backup[Exportación JSON]
    UI --> Theme[Estado de temas y apariencia]
    Theme --> DB
    UI --> Lyrics[Servicio de letras]
    Lyrics --> LRC[LRCLIB]
```

En la compilación Android, `RUNTIME_MODE=local-only`, `AUTH_ENABLED=false`, `CUSTOM_PERSONALIZATION_ENABLED=true` y `MATERIAL_SHADERS_ENABLED=true` (JS:L299707–299713). La arquitectura puede funcionar sin un servidor propio para biblioteca, preferencias y recomendaciones. Las consultas de catálogo necesitan conexión a los servicios externos.

## 4. Catálogo musical y búsqueda

### 4.1 Cómo lo hace Wimbi

`InnertubeService` inicializa un cliente `youtubei.js` y una sesión adicional de YouTube. Configura caché de sesión, localización y funciones de red. Los métodos musicales llaman al catálogo de canciones, álbumes, artistas y listas. Para vídeos se emplea el cliente específico de búsqueda.

`SearchScreen` limpia el texto, muestra sugerencias y cancela las solicitudes anteriores. `runCatalogSearch` coordina un adaptador API y un adaptador web basado en páginas públicas de búsqueda, con resultados parciales y un retraso alternativo predeterminado de 3 s. Los resultados se normalizan por tipo y se mantienen en caché. La interfaz verifica la identidad de cada búsqueda antes de mostrar resultados para evitar que una respuesta antigua sustituya a otra más reciente.

- `createInnertube` / `getYouTubeSearchInnertube`: JS:L331601–331776.
- `searchSongs`, `searchAll`, `searchAlbums`, `searchArtists`: JS:L337094, L338554, L342423, L342585.
- `runCatalogSearch` y adaptadores: JS:L949527–950381.
- `parsePublicSearchHtml` y `searchPublicCatalog`: JS:L951437, L951949–952631.
- Interfaz y cancelación: JS:L932637–932795.

Se identifican `getHomeShelves`, `getGenrePage`, `getGenreTracks`, `getGenrePlaylists`, `getArtistFresh` y `getArtistReleases` para construir las distintas secciones de descubrimiento (JS:L338538, L340072, L341882, L342407, L343645, L345844).

### 4.2 Diseño propuesto para desarrollar el catálogo

Crear una interfaz interna de proveedor de catálogo que entregue tipos de dominio uniformes. El componente de búsqueda no debería depender de las estructuras JSON del proveedor.

```ts
interface CatalogProvider {
  search(input: SearchQuery, signal?: AbortSignal): Promise<SearchPage>;
  getTrack(ref: ProviderRef): Promise<Track>;
  getArtist(ref: ProviderRef): Promise<Artist>;
  getAlbum(ref: ProviderRef): Promise<Album>;
  getPlaylist(ref: ProviderRef, cursor?: string): Promise<PlaylistPage>;
  getRelated(ref: ProviderRef): Promise<Track[]>;
  getArtistTopTracks(ref: ProviderRef): Promise<Track[]>;
}
```

Esto es una interfaz conceptual de la aplicación nueva. Cada implementación expondrá las operaciones realmente permitidas por su proveedor, con capacidades opcionales si alguna operación carece de acceso documentado.

Estados de búsqueda propuestos: vacío, escribiendo, cargando, parcial, completado, sin resultados, offline y error. Usar cancelación, deduplicación de consultas simultáneas, paginación y caché con vencimiento. Mantener por separado las peticiones interactivas y la precarga de fondo.

**Fuentes utilizables para una nueva aplicación:**

- YouTube Data API para búsqueda de vídeos y listas cuando sean necesarias esas capacidades y sea compatible con las políticas. [Búsqueda](https://developers.google.com/youtube/data/reference/rest/v3/search/list) y [playlistItems.list](https://developers.google.com/youtube/data/reference/rest/v3/playlistItems/list).
- Un catálogo con permiso de consulta y reproducción musical para artistas, álbumes y pistas con audio directamente disponible.
- LRCLIB para letras, respetando los requisitos de identificación y tasa de peticiones. [Documentación](https://lrclib.net/docs).
- `youtubei.js` es la referencia técnica observada en Wimbi. Es un cliente de InnerTube, cuya interfaz es interna y puede cambiar. [Proyecto](https://github.com/LuanRT/YouTube.js).

Para proporcionar experiencias de música y vídeos diferenciadas, conservar una identidad de pista musical y otra de vídeo cuando ambas sean necesarias. Un vídeo musical puede ser una versión de una pista, con disponibilidad y duración propias.

## 5. Personalización, recomendaciones y descubrimiento

### 5.1 Activación del perfil de gustos

Wimbi tiene una regla de calibración concreta en `computeCalibration`:

```text
puntos = 2 × artistasGuardados + cancionesFavoritas
desbloqueado = puntos >= 10
progreso = min(1, puntos / 10)
artistasRestantes = ceil(max(0, 10 - puntos) / 2)
```

`useCalibration` cuenta entradas no marcadas como eliminadas en `saved_artists` y `liked_songs`. Ejemplos de activación:

| Artistas | Canciones favoritas | Puntos | Para ti |
|---:|---:|---:|---|
| 0 | 0 | 0 | Pendiente |
| 3 | 2 | 8 | Pendiente |
| 4 | 2 | 10 | Activado |
| 5 | 0 | 10 | Activado |
| 0 | 10 | 10 | Activado |

**Evidencia exacta:** JS:L897277–897316, L897339–897405. La constante de calibración en L897403 contiene `ARTIST_POINTS:2`, `SONG_POINTS:1`, `UNLOCK_POINTS:10`. `CalibrationCard` busca artistas por `searchAll`, exige ID y nombre y ofrece guardar el artista (JS:L929596, L929643, L929888–929933).

### 5.2 Perfil de gustos y clasificación personal

`buildTaste` incorpora señales de diferentes fuentes con pesos concretos:

| Señal | Peso por entrada observado |
|---|---:|
| Artista guardado | 3 |
| Artista de canción favorita | 1,5 |
| Artista escuchado recientemente | 0,5 |
| Artista de descubrimiento | 1 |

Los pesos aparecen en JS:L875984–876000 y forman parte de `buildTaste` (JS:L875923). El código también combina este perfil con otros valores de gusto ya existentes. Existen funciones adicionales como `getPersonalTaste`, `personalTasteFingerprint`, `rankTasteArtists` y `readLibraryTaste` (JS:L924555–924650, L940148, L940697). Por tanto, es importante evitar asumir que esos cuatro pesos son el único criterio de clasificación de las recomendaciones.

### 5.3 Construcción de los carriles de Para ti

- **Canciones:** `getPersonalizedHomeTracks` reúne favoritas, recientes y canciones populares de artistas guardados. Usa `getArtistTopTracks` y solicita radios de pistas por `getRadio` (JS:L909534–909679).
- **Artistas:** `getSuggestedArtists` solicita detalles de artistas guardados y extrae `relatedArtists`. También obtiene artistas de resultados relacionados con canciones (JS:L909210–909340).
- **Playlists:** `getPersonalizedPlaylistSuggestions` combina referencias derivadas de radios y búsqueda de playlists por artistas/consultas (JS:L909692–910012).
- **Daily mixes:** `buildDailyMixes` combina señales de la biblioteca, pistas de artistas, mezcla determinista por fecha y agrupaciones de pistas (JS:L910158–910400, particularmente L910192, L910231–910245).
- **Radios:** `buildSuggestedRadios` obtiene candidatos de estaciones a partir de pistas y artistas (JS:L910400–910720). El servicio de catálogo expone `getRadio` (JS:L340681).
- **Rotación y variedad:** se identifican `balanceTracksByArtist`, `pickPlaylistArtistSeeds`, `seededShuffle` y `rotateAlbums` (JS:L908607, L909033, L923685, L940780).
- **Cache local:** escribir y leer el feed permite presentar contenido previo y refrescarlo después (JS:L908173, L911774, L923257–923617).

### 5.4 Propuesta de mejora del recomendador

Puede implementarse en el dispositivo con reglas simples y crecer incrementalmente.

1. Guardar un historial de interacciones con tipo, referencia, duración escuchada y fecha.
2. Generar un perfil ponderado de intereses explícitos e implícitos. Partir de los pesos anteriores y medir la utilidad antes de modificarlos.
3. Obtener candidatos de artistas similares, pistas del catálogo, playlists y novedades permitidas por cada proveedor.
4. Puntuar los candidatos por afinidad, novedad, diversidad y relevancia reciente.
5. Eliminar duplicados, excluir canciones que el usuario ha marcado como no deseadas y limitar la repetición de un mismo artista.
6. Crear grupos de descubrimiento, mix diario, favoritos de siempre, estrenos y radios.
7. Guardar candidatos y la huella de gusto que los originó.
8. Actualizar las secciones cuando cambie significativamente el perfil o cuando vencería su caché.

Funciones adicionales propuestas para mejorar la personalización: botones de «más como esto» y «menos como esto», exclusión explícita de artistas, explicación breve de una recomendación, reset de perfil de gustos, modo sesión temporal e historial privado. Se pueden añadir posteriormente al recomendador local.

Un objetivo de calidad de la experiencia será que el usuario reciba contenido nuevo al cambiar su perfil, mantenga acceso rápido a sus favoritos y pueda modificar el rumbo de las recomendaciones.

## 6. Importación y resolución de playlists

### 6.1 Flujo observado

```mermaid
flowchart LR
    A[Enlace o archivo] --> B[Identificar proveedor]
    B --> C[Obtener metadatos de playlist]
    C --> D[Normalizar pistas]
    D --> E{Tiene referencia reproducible}
    E -->|Sí| F[Conservar referencia]
    E -->|Pendiente| G[Resolver coincidencia]
    G --> H{Coincidencia encontrada}
    H -->|Sí| F
    H -->|No| I[Conservar pendiente]
    F --> J[Guardar lista local]
    I --> J
```

Los importadores obtienen títulos, artistas, duración, portada y referencias externas. `MatchService.resolveToVideo` utiliza los metadatos de la pista. `searchAndMatch` y las funciones de normalización y concordancia de artistas permiten encontrar candidatos. Existe una caché de resultados de resolución que guarda el vídeo y fecha de resolución.

- Referencias de funciones: JS:L327702 (`normalize`), L327719 (`artistMatches`), L327863–327885 (`videoId`, `resolvedAt`, `successCount`), L327927–328325 (`searchAndMatch`, `resolveToVideo`).
- En `resolveTracks`, el código consulta la caché y pasa ID, título, artista y duración al resolver. JS:L1056080–1056120.
- Spotify puede dejar una pista pendiente hasta que el usuario la reproduzca: JS:L1056462–1056556 (`spotifyPendingTrack`), L589626, L698204.

### 6.2 Adaptadores identificados

| Proveedor | Implementación Wimbi | Alternativa documentada o estrategia de nueva app |
|---|---|---|
| YouTube | Obtiene playlists e IDs de vídeos y consulta oEmbed para metadatos asociados. JS:L1053919–1054070. | Usar Data API para listas y conservar la referencia de vídeo. |
| Spotify | Lee páginas embed y servicios internos del cliente web. JS:L1053082–1053360, L1061552–1062344. | Web API con OAuth y permisos de acceso a playlists o selección de archivo exportado por el usuario. [Referencia](https://developer.spotify.com/personal/documentation/web-api/reference/get-playlists-items). |
| Deezer | Lee información y pistas de listas mediante su API e interpreta redirecciones. JS:L1053361–1053889, L1057752. | Integración documentada cuando el proveedor otorgue acceso. [Portal](https://developers.deezer.com/api/playlist). |
| Musi | Interpreta enlaces, payload de lista y HTML. JS:L1054091–1054711, L1057051. | Importación de archivo compartido/exportado, conector autorizado si existe. |
| Demus / Youtify | Procesamiento de archivos de listas y extracción de pistas. JS:L1057223–1057470, L1057619. | Parser de formatos que el usuario puede exportar libremente. |
| Archivo | CSV/JSON y componentes de descompresión XZ en el parser. JS:L1057223–1057269, L1055424–1055685. | CSV y JSON versionados, selección mediante DocumentPicker y validación de datos. |

No se comprobó el funcionamiento remoto de ningún importador durante el análisis.

### 6.3 Propuesta de importador mejorado

Conviene tratar las referencias de una playlist y sus canciones originales como metadatos duraderos. Las coincidencias pueden cambiar o ser incompatibles con una fuente concreta.

- Importar título, artista, álbum, duración, ISRC si está disponible, identificador original y posición.
- Mantener el orden, incluso cuando no haya coincidencia.
- Gestionar duplicados según la configuración de la playlist.
- Clasificar coincidencias como exactas, probables, ambiguas, no encontradas y pendientes.
- Permitir corrección manual de canciones ambiguas.
- Guardar progreso por lotes y reanudar la tarea tras cierre de la app.
- Cuando la conexión falla, mostrar un error recuperable sin perder las pistas importadas.
- Separar la lectura de una lista externa de la disponibilidad de reproducción de su contenido.

Un algoritmo propuesto de matching puede normalizar mayúsculas, signos y espacios, comparar título y artista, utilizar duración como validación y detectar distintas versiones (en vivo, instrumental, remix o cover). Un identificador de grabación fiable tiene precedencia sobre la comparación textual cuando está disponible. Los umbrales de suficiente coincidencia deben calibrarse con un conjunto de datos de prueba.

## 7. Reproducción y streaming

### 7.1 Ruta técnica observada en Android

El reproductor tiene un store de estado global y un `PlaybackCoordinator` que toma decisiones sobre el backend activo y la intención más reciente del usuario. La ruta de reproducción remota queda reconstruida así:

```mermaid
sequenceDiagram
    participant UI as Pantalla
    participant Store as usePlayerStore
    participant C as PlaybackCoordinator
    participant W as WebViewProxyPlayerServiceAndroid
    participant I as Iframe de YouTube
    UI->>Store: Seleccionar pista
    Store->>C: Resolver y reproducir
    C->>W: playTrack
    W->>W: performLoad
    W->>I: loadVideo por ID
    I-->>W: Mensajes de estado y progreso
    W-->>Store: Actualización de reproducción
    Store-->>UI: Estado y posición
```

Referencias: JS:L700362, L705877, L706690–707090, L709331, L717856, L719998–720212, L723116, L724491–724511.

El servicio coordina carga de pista, cambios de intención, play/pause, recuperación ante errores y sincronización del progreso. El iframe se construye dentro de HTML que se comunica con React Native por mensajes. Los estados de buffering y de transición de audio permiten evitar actualizaciones engañosas. El WebView permanece vinculado al ciclo de vida global del reproductor.

En las dependencias se identifican `adaptive_formats`, `dash_manifest_url`, `hls_manifest_url`, generación de manifiestos DASH y métodos genéricos `download` (JS:L359219–359232, L374072, L374596–375226, L532400, L555107). El protocolo de medios real se decide dentro del reproductor remoto. El store visual merece una precisión: `defaultPlayerVisualMode` devuelve `video` y `setMode` también fija `video` (JS:L728243–728295). Por tanto, el cambio a audio-only no está habilitado por esa función en este artefacto Android. El análisis estático no permite confirmar qué segmentos, contenedor o bitrate descarga el iframe.

### 7.2 Arquitectura propuesta del reproductor

Para una aplicación nueva, resulta conveniente tener un coordinador independiente de las pantallas y del proveedor.

```ts
interface PlaybackEngine {
  load(source: PlaybackSource): Promise<void>;
  play(): Promise<void>;
  pause(): Promise<void>;
  seekTo(positionSeconds: number): Promise<void>;
  stop(): Promise<void>;
  subscribe(listener: (event: PlaybackEvent) => void): () => void;
}
```

Estados propuestos: idle, loading, ready, playing, paused, buffering, ended, error. Mantener posición, duración, pista actual, intención del usuario y capacidades del motor. Identificar cada operación de carga para ignorar eventos de reproducciones anteriores.

**Motores según origen:**

| Origen de medios | Motor sugerido | Capacidades |
|---|---|---|
| Video público de YouTube | IFrame Player API en una superficie visible y conforme a sus políticas | Reproducción de vídeo y controles documentados. |
| Archivo musical local, propio o licenciado | `expo-audio` | Reproducción de URI local, progreso, sesión y controles del sistema. |
| Audio remoto con permiso de reproducción | Motor de audio compatible con el origen | Streaming directo, controles de audio y reanudación autorizada. |
| Otros proveedores | SDK de reproducción autorizado por cada proveedor | Sus capacidades y condiciones propias. |

La documentación actual de Expo contempla reproducción de audio en segundo plano mediante configuración nativa de `expo-audio`, sesión de audio y controles de pantalla bloqueada. En Android requiere la configuración correspondiente del servicio multimedia. La versión del paquete debe seleccionarse según el SDK de Expo utilizado. [Documentación de expo-audio](https://docs.expo.dev/versions/latest/sdk/audio/).

La documentación de YouTube contempla condiciones del reproductor, su visibilidad y el uso de controles. Sus políticas limitan reproducción fuera de una superficie visible, separación y descargas de contenido audiovisual. [IFrame API](https://developers.google.com/youtube/iframe_api_reference) · [Políticas de YouTube](https://developers.google.com/youtube/terms/developer-policies-guide).

### 7.3 Cola y transiciones

Conservar los siguientes estados de reproducción independientemente del motor:

- Contexto de origen de la pista actual (playlist, álbum, artista, radio, historial o búsqueda).
- Cola manual del usuario.
- Próximas pistas automáticas del contexto.
- Historial de pistas anteriores.
- Shuffle, repetición y autoplay.
- Snapshot del identificador actual, posición y orden.

Wimbi incluye funciones para conservar origen e insertar elementos de cola manual, evitar duplicados y aplicar repetición (JS:L697223, L697576, L697745, L698597–698626, L701505). Una nueva app puede preservar esa experiencia con reglas claras sobre la prioridad de la cola manual, salto de pistas y restauración.

Casos de aceptación: cambiar de canción varias veces seguidas, pausar durante una carga, recibir un evento tardío, reconectar internet, terminar pista en repeat-one, reordenar una canción durante playback, quitar la pista actual y cambiar de salida Bluetooth.

## 8. Audio local, descargas autorizadas y offline

### 8.1 Observación de Wimbi

La aplicación contiene funciones genéricas de descarga como parte de `youtubei.js` y Expo FileSystem, pero la ruta de reproducción estudiada entrega referencias de vídeo al iframe. La importación de audio local Android está deshabilitada. Esta conclusión se confirma con `canImportLocalAudio` (ASM:#22298) y el retorno `unsupported` del importador (ASM:#22320). `createWimbiAudioClient` condiciona la disponibilidad nativa a iOS (ASM:#22251).

En cuanto al catálogo remoto, una advertencia explica que la canción empezará cuando vuelva la conexión (JS:L270405–270417, L730762–730817).

### 8.2 Propuesta de función de audio offline

El producto nuevo puede ofrecer importación de archivos MP3, AAC/M4A, WAV u otros formatos que el motor permita, y descarga cuando el origen facilite un archivo autorizado o su SDK contemple uso offline. Esto permite crear un reproductor musical nativo para fuentes de audio disponibles como archivos o streams directos.

Utilizar un gestor de transferencias que mantenga:

| Estado | Significado |
|---|---|
| queued | Transferencia pendiente |
| downloading | Descarga en progreso |
| paused | Transferencia suspendida |
| validating | Comprobación de integridad y metadatos |
| ready | Archivo persistido y apto para reproducción |
| failed | Error recuperable o permanente |
| missing | El archivo ya no existe |
| cancelled | Cancelado por usuario o aplicación |

Secuencia propuesta: obtener un origen autorizado, comprobar espacio, transferir a un archivo parcial, verificar tipo, tamaño e integridad, mover al directorio persistente y registrar el activo en la base de datos. Si se elimina el archivo, actualizar la referencia; si la app se cierra, reconciliar transferencias en el siguiente arranque.

`expo-file-system` proporciona manejo de archivos, descarga, cancelación y operaciones de almacenamiento. Las APIs disponibles varían entre versiones del SDK. [Documentación Expo FileSystem](https://docs.expo.dev/versions/latest/sdk/filesystem/).

Integrar `expo-document-picker` para seleccionar archivos del usuario. Extraer duración y metadatos cuando sean compatibles, usar una miniatura propia o por defecto y conservar la URI persistente del archivo. Compartir o exportar los archivos conforme a los derechos de ese origen.

La existencia de una API privada o una función de descarga en una biblioteca de código abierto no concede permiso sobre los medios. YouTube limita la descarga y almacenamiento de su contenido fuera de los mecanismos concedidos por el proveedor. Spotify y Deezer también tienen mecanismos oficiales de escucha offline. Consulte los detalles en [ANALYSIS.md](ANALYSIS.md#9-apis-p%C3%BAblicas-servicios-internos-y-opciones-autorizadas). Para el reproductor de archivos propios o licenciados, esta arquitectura permite funcionamiento offline real.

### 8.3 Mejoras que aporta un motor nativo para fuentes compatibles

- Reducción de la dependencia del puente WebView.
- Gestión más directa de la duración, posición, pausa y seek.
- Recuperación de la pista local sin solicitar una nueva referencia remota.
- Integración de notificaciones y controles de bloqueo mediante APIs de audio.
- Organización de archivos descargados por estado, espacio utilizado y disponibilidad.
- Reproducción sin conexión de activos disponibles localmente.

El motor de audio y el motor de vídeo pueden convivir dentro del mismo coordinador, compartiendo la cola cuando las capacidades de cada fuente sean compatibles.

## 9. Letras sincronizadas

### 9.1 Implementación identificada

Wimbi tiene un parser LRC y una integración LRCLIB que utiliza artista, título y duración de canción. Si la consulta específica no es suficiente, dispone de una búsqueda textual. El bundle también contiene el método de letras del servicio de catálogo.

En la interfaz, `LyricsScreen` consume `playbackPosition`, recibe datos sincronizados, ofrece una función de seek y carga un offset específico de pista desde `useLyricsOffsetStore`. El código contiene `LyricsPanel` para mostrar la letra con la posición del reproductor.

Evidencia: JS:L330156, L330272–330510, L349261, L892403, L1001206–1002127.

### 9.2 Diseño propuesto

Modelo de letra:

```ts
interface Lyrics {
  trackId: string;
  plainText?: string;
  timedLines?: { startMs: number; text: string }[];
  provider?: string;
  offsetMs: number;
}
```

Resolver letra por identidad y duración, convertir marcas de tiempo a una lista ordenada, encontrar la línea activa según posición y offset, y desplazar la lista de manera suave. El toque sobre una línea temporal puede solicitar seek si el origen de reproducción lo admite. Cachear el resultado según las condiciones de acceso a la letra y conservar el ajuste personal.

Mejoras: letra sin sincronización cuando falten tiempos, accesibilidad tipográfica, ajuste rápido de desfase y corrección manual de coincidencia de letra.

## 10. Biblioteca, datos y persistencia

### 10.1 Datos persistidos por Wimbi

`useLocalLibraryStore` usa Zustand persist con clave `@tunamusic/local-library` y versión 5. Guarda `local_owner_user_id`, `liked_songs`, `playlists`, `playlist_tracks`, `history`, `local_audio_assets`, `quarantined`, `saved_artists`, `saved_albums`, `saved_external_playlists` y `user_settings`. JS:L286520–286585.

Las pistas de listas se almacenan por chunks con manifiesto. La base de Android es SQLite `RKStorage` de AsyncStorage, cuya tabla contiene claves y valores de texto ([Z4/h.java](decompiled/sources/Z4/h.java):L52–69; JS:L300621–301138).

Claves adicionales identificadas:

| Clave | Contenido |
|---|---|
| `tunamusic.recent_searches` | Historial de búsquedas |
| `@tunamusic/video-library` | Biblioteca de vídeos |
| `@tunamusic/track-metadata/v1` | Caché de metadatos |
| `@tunamusic/spotify-nomatch:` | Resoluciones de Spotify sin coincidencia |
| `@tunamusic/lyrics-offsets` | Ajuste temporal de letras |
| `@tunamusic/profile-name` | Nombre de perfil |
| `@tunamusic/profile-photo` | Imagen de perfil |
| `@tunamusic_theme_mode` | Tema/modo visual |
| `@tunamusic_locale_override` | Idioma |
| `@tunamusic/playlist-cover/` | Portadas de playlists |
| `@tunamusic/yt-cache-stamps/v1` | Marcas temporales de caché del catálogo |

Referencias de las claves en JS:L936969, L877232, L586632, L589574, L895784, L924798, L981865, L981550, L689556, L263974, L974865, L1079023.

### 10.2 Modelo de dominio recomendado

La arquitectura propuesta utiliza una identidad interna para pistas musicales y referencias de uno o más proveedores. Un registro de biblioteca puede conservar su identidad incluso si pierde disponibilidad remota.

```ts
type ProviderRef = {
  provider: string;
  id: string;
};

type Track = {
  id: string;
  title: string;
  artists: ArtistRef[];
  album?: AlbumRef;
  durationMs?: number;
  artworkUri?: string;
  isrc?: string;
  references: ProviderRef[];
};

type PlaybackSource =
  | { kind: 'youtube-embed'; videoId: string }
  | { kind: 'local-file'; assetId: string; uri: string }
  | { kind: 'authorized-stream'; provider: string; uri: string }
  | { kind: 'provider-sdk'; reference: ProviderRef };

type Playlist = {
  id: string;
  title: string;
  description?: string;
  coverUri?: string;
  createdAt: string;
  updatedAt: string;
  origin?: ProviderRef;
};

type PlaylistEntry = {
  id: string;
  playlistId: string;
  trackId: string;
  position: number;
  resolutionStatus: 'ready' | 'pending' | 'unmatched';
};
```

Son modelos de diseño, no transcripciones de tipos originales. `ArtistRef` y `AlbumRef` se definirían como referencias internas al catálogo de la nueva aplicación. Los metadatos de autorización, origen y vigencia se modelarán según el proveedor cuando corresponda.

### 10.3 Persistencia recomendada

Se puede comenzar con Zustand y AsyncStorage para configuración y una biblioteca pequeña. Si el objetivo incluye importaciones masivas, historial extensivo y descargas de audio, usar una base relacional local desde el inicio facilita búsquedas, migraciones y escrituras transaccionales.

| Tabla propuesta | Información |
|---|---|
| tracks | Identidad de canción y metadatos |
| track_sources | Referencias externas por proveedor; estado de resolución |
| artists, albums | Identidad y metadatos de catálogo |
| playlists | Nombre, descripción, portada, origen |
| playlist_entries | Orden y referencias de canciones |
| liked_tracks, saved_artists, saved_albums | Favoritos y biblioteca |
| saved_external_playlists | Referencias de listas externas |
| play_history | Fecha, pista, duración escuchada, estado |
| interaction_events | Eventos de recomendación y feed |
| audio_assets | URI persistente, formato, tamaño, huella y disponibilidad |
| transfer_jobs | Estado de descarga/importación y progreso |
| lyric_offsets | Desfase por pista |
| settings, saved_themes | Preferencias y temas |
| cache_entries | Resultado normalizado, origen, vencimiento |

Usar claves foráneas e índices en relaciones de playlists, títulos, fechas y referencias externas. Aplicar las modificaciones de una playlist mediante transacciones, incluyendo su orden. La cola restaurada puede conservarse como snapshot ligero. Es importante no sobrescribir el estado del usuario con una rehidratación tardía y no perder datos si el dispositivo se queda sin espacio.

## 11. Copias de seguridad y portabilidad

Wimbi implementa copias JSON mediante `serializeBackup`, `buildLibraryBackup`, `buildPlaylistBackup`, `exportBackup` y `parseLibraryBackup` (JS:L307331, L309040, L309930, L310245, L310299). Los assets locales se serializan como metadatos: título, artista, nombre, formato, tamaño, huella y duración (JS:L307061–307093).

El módulo `WimbiDocumentSaver` abre el selector de creación de documentos de Android y escribe contenido textual. La interfaz también puede compartir un archivo JSON con `shareAsync` (JS:L995210–995304, L996150–996190; [WimbiDocumentSaverModule.java](decompiled/sources/com/wimbi/music/files/WimbiDocumentSaverModule.java):L112–143, L168–192).

Para replicar la portabilidad:

- Exportar un formato propio con `schemaVersion`, fecha de exportación, pistas, listas, favoritos y preferencias elegidas.
- Validar completamente el documento antes de aplicar cambios.
- Presentar resumen de cambios y detectar conflictos.
- Conservar IDs, orden y vínculos originales.
- Permitir combinar biblioteca o restaurar íntegramente mediante una operación recuperable.
- Mostrar activos o fuentes que deban volverse a vincular.
- Proporcionar exportación CSV de playlists y formato JSON completo para migración entre dispositivos.

Los archivos de audio propios pueden gestionarse como una exportación opcional cuando el usuario tenga derecho a copiarlos y la operación sea compatible con el origen.

## 12. Estadísticas de escucha

Wimbi registra transiciones y progreso mediante `recordPlaybackProgress` y `recordPlaybackTransition` (JS:L698025–698131). `computeListeningStats` procesa el historial y usa `played_at` y `duration_played_s` (JS:L986361–986791).

El objeto de salida contiene `hasHistory`, `totalPlays`, `recentPlays`, `recentMinutes`, `streakDays`, `topArtists` y `topSongs` (JS:L986767–986791). `ProfileStatsScreen` consume dicho cálculo (JS:L981991, L982100–982123).

En un producto propio, registrar eventos de inicio, pausas, cambios de canción y progreso efectivamente escuchado. Usar duración acumulada para evitar contar como escuchados los segundos saltados mediante seek. Derivar las estadísticas a partir del historial y agrupar por fechas locales. Permitir períodos recientes, personalización de la vista y borrado del historial.

Mejoras propuestas: estadísticas por semana, mes y año; evolución de géneros; descubrimientos nuevos; usuario capaz de exportar sus propias estadísticas; resumen anual generado localmente. No se observó un resumen anual equivalente a Wrapped en el código consultado.

## 13. Arquitectura visual, navegación y temas

### 13.1 Wimbi

La navegación se basa en React Navigation. La configuración de enlaces incluye `tunamusic://`, rutas para pista, álbum y artista, y rutas a letras, cola, temas y personalización (JS:L738223–738278). El stack declara las demás pantallas, tales como Playlist, ArtistTracks, ArtistAlbums, LibraryBackup, ImportPlaylist, ImportedFiles, Browse, DiscoverGenre, DiscoverVideoCategory, DiscoverChannel y ProfileStats (JS:L738350–738725).

`SkinProvider` y `useThemeControls` exponen selección de paquete, paleta, configuración global, cambios/overrides por pantalla y temas guardados. Se identificaron `parseThemeState` y migraciones de materiales (JS:L273271–273627, L275818, L278325). La aplicación utiliza animaciones Reanimated y renderizado gráfico Skia, además de componentes de navegación adaptativos. El tema persiste entre sesiones.

### 13.2 Sistema propio de diseño propuesto

Definir tokens visuales reutilizables: fondo general, superficies, texto principal/secundario, acento, borde, radios, tamaños tipográficos, separación, sombras y materiales. Cada paquete de tema proveerá valores por defecto y el usuario podrá modificar determinados tokens globalmente o por pantalla.

Los módulos centrales son:

- `ThemeProvider`: tokens activos, modo claro/oscuro y preferencias.
- `ThemeCatalog`: presets creados para el producto propio.
- `ThemeEditor`: edición de color, fondo, materiales y vista previa.
- `ThemeRepository`: guardar, aplicar y eliminar configuraciones del usuario.
- `UserMediaRepository`: gestión de fotos y portadas propias.
- Componentes de diseño con contraste, escalado y tamaño de objetivos táctiles.

El objetivo visual es desarrollar una identidad de producto original, capaz de ofrecer todas las funciones descritas y añadir nuevas opciones de diseño.

## 14. Red, fiabilidad, rendimiento y seguridad de datos

Wimbi tiene una fábrica OkHttp que configura tiempos de conexión de 15 s y de E/S de 20 s; además existen un gobernador de peticiones, fetch limitado y clasificación de errores (JS:L581448, L587978, L588037, L953453; [BoundedOkHttpClientFactory.java](decompiled/sources/com/wimbi/music/network/BoundedOkHttpClientFactory.java):L15–49). El código incluye prioridad interactiva/de fondo y mantenimiento de caché (JS:L337181–337189, L1078731–1078997).

Para desarrollar una aplicación propia:

- Priorizar la búsqueda iniciada por el usuario frente a precargas de recomendaciones.
- Aplicar timeouts, cancelación y concurrencia limitada.
- Reintentar errores transitorios con espera incremental, respetando las respuestas de límite del proveedor.
- Mostrar caché válida inmediatamente cuando exista; actualizar de fondo.
- Evitar peticiones repetidas de metadatos del mismo artista, álbum o pista.
- Limitar memoria, retención de miniaturas, contenidos vistos y cachés.
- Validar respuestas externas y archivos antes de modificar datos locales.
- Persistir estado de transferencias y limpiar temporales huérfanos.
- Mantener los datos de perfil y gusto en el dispositivo.
- Para OAuth, utilizar almacenamiento seguro de credenciales y flujos oficiales adecuados. Un secreto de aplicación no debe incorporarse a un APK distribuido.

Los diagnósticos pueden almacenar fase, duración, causa de error y referencia interna, evitando exponer credenciales de acceso o datos privados del usuario. La opción de compartir un diagnóstico debe generar un resumen inspeccionable.

## 15. Arquitectura local y servicios externos

La plataforma móvil puede funcionar con una arquitectura local-first. Biblioteca, favoritos, recomendaciones, preferencias, temas, historial, estadísticas, colas y backups en archivos se gestionan en el dispositivo. La configuración Android observada usa `RUNTIME_MODE=local-only` (JS:L299707–299713).

El catálogo, las letras y la reproducción remota necesitan acceso a los servicios externos correspondientes. Centralizar sus adaptadores, sus reglas de acceso y la gestión de errores. Si algún proveedor autorizado requiere credenciales de aplicación que no puedan distribuirse en el móvil, usar un servicio mínimo para gestionar esa integración.

## 16. Estructura sugerida del proyecto nuevo

Una implementación propia podría organizar módulos por dominio. Cada uno incluiría componentes, lógica de negocio y almacenamiento de su área.

```text
src/
  app/
    navigation/
    providers/
  features/
    home/
    search/
    recommendations/
    player/
    library/
    playlists/
    imports/
    lyrics/
    downloads/
    profile/
    statistics/
    themes/
    settings/
    backup/
  services/
    catalog/
    playback/
    importers/
    matching/
    network/
  data/
    database/
    repositories/
    migrations/
  shared/
    ui/
    types/
    theme/
    utils/
  assets/
```

Las carpetas son una propuesta de arquitectura, no rutas encontradas en Wimbi. Para un MVP, iniciar por los módulos de catálogo, reproductor, biblioteca y personalización; separar nuevos módulos cuando exista la funcionalidad correspondiente.

El motor de estado debería exponer operaciones de dominio comprensibles y documentadas por tipo. Evitar que los componentes visuales escriban directamente en archivos o gestionen el protocolo de un proveedor.

## 17. Hoja de ruta de desarrollo

La siguiente priorización es una propuesta para conseguir una aplicación funcional con incrementos verificables.

| Fase | Alcance | Criterio de entrega |
|---|---|---|
| 1. Base de producto | Expo, navegación, tema original, modelos y persistencia | Inicio, búsqueda, biblioteca y perfil montados; estado conservado tras cierre. |
| 2. Catálogo y reproductor | Adaptador autorizado, búsqueda, detalle, motor elegido y minirreproductor | Buscar y reproducir una pista; pausar, seek y cambiar de canción sin estados atrasados. |
| 3. Biblioteca y cola | Favoritos, artistas/álbumes guardados, playlists y orden, cola, shuffle, repeat | Crear/reordenar listas y cola; restaurar datos después de reiniciar. |
| 4. Personalización | Selección de artistas, perfil de gustos, Para ti, radios y mix diario | Cinco artistas guardados activan el feed propuesto; cambios de gustos afectan recomendaciones. |
| 5. Importación | CSV/JSON, adaptadores permitidos y matching | Importar sin perder orden; revisar pendientes; retomar una importación interrumpida. |
| 6. Letras y estadísticas | Consulta de letras, sincronización y offset; historial y métricas | Letra sigue progreso y conserva offset; estadísticas se actualizan sin duplicar sesiones. |
| 7. Archivos y offline | Importación de audio propio/licenciado, transferencias y motor nativo | Archivo disponible localmente se reproduce sin internet; transferencias fallidas no corrompen biblioteca. |
| 8. Descubrimiento avanzado | Géneros, artistas similares y novedades | Carga incremental, variedad de contenidos y navegación a artistas y canciones. |
| 9. Personalización visual | Presets, editor, temas guardados, portadas, imágenes | Diseño original configurable; se restaura al reiniciar y funciona con texto escalable. |
| 10. Portabilidad y calidad | Backup, restauración, accesibilidad, internacionalización y diagnóstico | Restauración correcta, pruebas de errores de red, funcionamiento estable y control de espacio. |
| 11. Opcional | CarPlay o integraciones nativas de plataforma | Controles y navegación compatibles con la plataforma y el origen de reproducción. |

## 18. Mejoras sobre la aplicación analizada

| Oportunidad | Implementación propuesta |
|---|---|
| Audio local real en Android | Importar y reproducir archivos que el usuario posea o pueda descargar con autorización. |
| Resiliencia de catálogo | Adaptadores de proveedores con disponibilidad explícita, caché coherente y degradación controlada. |
| Matching de playlists | Mantener confianza de coincidencia y permitir revisión manual de versiones equivocadas. |
| Recomendador ajustable | Interacciones de rechazo/afinidad, diversidad y explicación de cada recomendación. |
| Portabilidad | Formato documentado y versionado, exportación CSV, restauración transaccional. |
| Biblioteca grande | Esquema relacional, índices y búsquedas locales consistentes. |
| Rendimiento | Precarga limitada, lista virtualizada, miniaturas con caché, único motor activo por contexto. |
| Estadísticas precisas | Duración efectiva, deduplicación de sesiones y períodos seleccionables. |
| Offline y reconexión | Señalar medios realmente disponibles, continuar transferencias recuperables y restaurar cola/posición. |
| Temas | Editor con vista previa, accesibilidad, temas propios originales y control de consumo gráfico. |
| Privacidad | Datos locales por defecto, control de borrado/exportación, credenciales seguras según origen. |
| Consistencia de funciones | Comprobar las capacidades del motor/proveedor antes de mostrar controles como descargar, calidad, seek u offline. |

## 19. Evaluación del resultado

La app nueva estará lista para su uso básico cuando pueda buscar en un catálogo permitido, reproducir fuentes compatibles, gestionar biblioteca y personalizar recomendaciones, manteniendo datos y estado tras reinicio. Las importaciones deben ser recuperables y conservar el orden de las listas. La experiencia offline se comprobará con archivos realmente disponibles de un origen autorizado.

Pruebas funcionales y de integración especialmente relevantes:

- Búsquedas consecutivas rápidas y respuesta de una consulta obsoleta.
- Importación de lista grande, duplicados y canción sin coincidencia.
- Reproducción de pistas consecutivas, cola manual y repeat-one.
- Interrupción por una llamada, bloqueo de pantalla y cambio de salida.
- Pérdida de conexión durante búsqueda, importación y playback.
- Archivo local ausente, transferencia cancelada y espacio agotado.
- Copia dañada, versión anterior del esquema y restauración repetida.
- Cambio de artistas favoritos, reset de gustos y diversidad de recomendaciones.
- Desfase de letras, seek y canción sin letra sincronizada.
- Navegación con texto grande y tema personalizado.

Los detalles de plataforma deberán validarse en dispositivos reales y con medios de prueba propios o autorizados. La evidencia estática entregada describe la implementación identificable de referencia y proporciona la base de requisitos para construir el producto. No se han ejecutado los APK ni se han realizado llamadas a servicios privados en este trabajo.

## Referencias complementarias

- [ANALYSIS.md](ANALYSIS.md) — informe de análisis estático original, protocolos, proveedores, funciones y hashes SHA-256.
- [Documentación YouTube Data API](https://developers.google.com/youtube/data/getting-started) y [YouTube IFrame Player API](https://developers.google.com/youtube/iframe_api_reference).
- [Políticas del desarrollador de YouTube](https://developers.google.com/youtube/terms/developer-policies/).
- [YouTube.js](https://github.com/LuanRT/YouTube.js) — dependencia identificada en el bundle.
- [Spotify Web API](https://developer.spotify.com/personal/documentation/web-api/reference/get-playlists-items).
- [LRCLIB API](https://lrclib.net/docs).
- [Expo Audio](https://docs.expo.dev/versions/latest/sdk/audio/) y [Expo FileSystem](https://docs.expo.dev/versions/latest/sdk/filesystem/).
