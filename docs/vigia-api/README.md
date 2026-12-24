# Vigía API HTTPS + JWT — Guía rápida de despliegue (`AMPM74-SRV`)

Esta guía documenta la arquitectura recomendada para exponer datos de solo lectura del inventario de SQL Server (`192.168.1.49:1574` en `AMPM74-SRV`) hacia la app Android y web de Vigía mediante una API HTTPS + JWT, evitando conexiones directas a SQL Server desde el móvil y sin incrustar credenciales SQL en los clientes.

## Arquitectura

- **SQL Server (`AMPM74-SRV`)**: escucha en `192.168.1.49:1574` (TCP restringido a `127.0.0.1` y `192.168.1.0/24`).
- **API de Vigía (HTTPS)**: escucha en el puerto `8443` dentro de la LAN usando un certificado TLS interno válido.
- **Clientes (Android / Web)**: se conectan únicamente por `https://` usando un token JWT (`Authorization: Bearer <token>`).

## Pasos de despliegue

### 1. Crear login de solo lectura en SQL Server

Ejecute `sql-least-privilege.sql` en la base de datos correspondiente en `AMPM74-SRV` reemplazando la contraseña de ejemplo por un secreto seguro gestionado en el servidor de la API:

- Login: `vigia_api_ro`
- Permisos: únicamente `SELECT` sobre `Store`, `Item`, `Alias`, `TransactionHold` y `TransactionHoldEntry`.

### 2. Aplicar reglas de Firewall en Windows Server (`AMPM74-SRV`)

Ejecute PowerShell como Administrador y corra `firewall-1574.ps1`:

```powershell
Set-ExecutionPolicy -Scope Process Bypass
.\firewall-1574.ps1
```

Esto:
- Restringe el tráfico entrante TCP `1574` (SQL Server) exclusivamente a `127.0.0.1` y `192.168.1.0/24`.
- Permite tráfico entrante TCP `8443` (API HTTPS) dentro de la LAN (`192.168.1.0/24`).

### 3. Configurar TLS y variables de entorno de la API

Configure el certificado TLS y las variables de entorno de la API (sin subir secretos al repositorio):

- `SQL_HOST=127.0.0.1` (o `192.168.1.49`)
- `SQL_PORT=1574`
- `SQL_USER=vigia_api_ro`
- `SQL_PASSWORD=<secreto_seguro>`
- `JWT_SECRET=<clave_aleatoria_larga>`
- `API_PORT=8443`

### 4. Endpoints consumidos por los clientes

- `POST /api/v1/auth/login`
- `GET /api/v1/store`
- `GET /api/v1/items/search?q=<texto>&limit=<n>`
- `GET /api/v1/items/{code}`
- `GET /api/v1/holds?status=<estado>&limit=<n>`
- `GET /api/v1/holds/{id}`

### 5. Integración en clientes

- **Android (`android-vigia`)**:
  - `app.vigia.android.api.VigiaApiService`
  - `app.vigia.android.api.VigiaApiClient` (exige `https://`, timeouts `6s` connect / `10s` read, interceptor `Authorization: Bearer <token>`, almacenamiento cifrado con `EncryptedSharedPreferences`).
- **Web (`src/lib/vigia-api-client.ts`)**:
  - `VigiaApiClient` / `createVigiaApiClient({ baseUrl: "https://...", storageMode: "memory" | "localStorage" })`.
