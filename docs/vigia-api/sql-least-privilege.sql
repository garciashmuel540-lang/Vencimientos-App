-- Vigía API: usuario SQL Server de privilegio mínimo (solo lectura)
-- Ejecutar en AMPM74-SRV (192.168.1.49:1574) reemplazando:
--   1) <NOMBRE_BASE_DE_DATOS> por la base de datos de inventario (ej. StoreOperations / RMH)
--   2) <CONTRASENA_SEGURA_AQUI> por un secreto fuerte almacenado solo en el servidor de la API

USE [master];
GO

IF NOT EXISTS (SELECT 1 FROM sys.server_principals WHERE name = N'vigia_api_ro')
BEGIN
    CREATE LOGIN [vigia_api_ro]
        WITH PASSWORD = N'<CONTRASENA_SEGURA_AQUI>',
             CHECK_POLICY = ON,
             CHECK_EXPIRATION = OFF;
END
GO

USE [<NOMBRE_BASE_DE_DATOS>];
GO

IF NOT EXISTS (SELECT 1 FROM sys.database_principals WHERE name = N'vigia_api_ro')
BEGIN
    CREATE USER [vigia_api_ro] FOR LOGIN [vigia_api_ro];
END
GO

-- Revocar escritura y otorgar únicamente SELECT en las 5 tablas necesarias
DENY INSERT, UPDATE, DELETE, ALTER ON SCHEMA::[dbo] TO [vigia_api_ro];
GO

GRANT SELECT ON OBJECT::[dbo].[Store] TO [vigia_api_ro];
GRANT SELECT ON OBJECT::[dbo].[Item] TO [vigia_api_ro];
GRANT SELECT ON OBJECT::[dbo].[Alias] TO [vigia_api_ro];
GRANT SELECT ON OBJECT::[dbo].[TransactionHold] TO [vigia_api_ro];
GRANT SELECT ON OBJECT::[dbo].[TransactionHoldEntry] TO [vigia_api_ro];
GO
