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
- `src/components/`: proveedores, colores y fuentes Montserrat.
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
