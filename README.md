# acl-service

Capa Anticorrupción (ACL) entre el parser del monolito Paperless-ngx y la API HTTP v1 del servicio OCR. Capstone Desarrollo de Software 6, grupo 01.

La ACL expone el contrato síncrono que espera el plugin delgado del legado (POST /acl/v1/parse) y lo traduce al modelo asíncrono de trabajos del servicio OCR. Vive en su propio repositorio por decisión ADR-0007: proceso, imagen, dependencias y pipeline independientes.

## Frontera de responsabilidades

Qué hace:

- Recibe documentos del plugin en el contrato legado y devuelve texto, PDF con capa de texto y metadatos en el mismo contrato.
- Sube el documento de entrada a object storage S3-compatible y hacia la API OCR transporta solo referencias (claim check, ADR-0009); el binario nunca viaja en el contrato de jobs.
- Crea el trabajo en la API OCR y encapsula el polling acotado del estado.
- Traduce opciones del legado, códigos de error y referencias de trazabilidad entre ambos contratos.

Qué no hace:

- No importa código de ocr-service ni de paperless-legacy. Mantiene DTOs propios del contrato HTTP OCR v1 en `src/contracts/`; la comprobación automatizada `npm run check-boundaries` lo verifica.
- No tiene base de datos ni estado persistente propio; no accede a las bases del legado ni del OCR.
- No ejecuta el motor OCR ni publica en la cola de mensajería.

## Requisitos

- Node.js 22 LTS (ver `.nvmrc`) y npm 10 o superior.
- Sin dependencias externas para arrancar: ni bases de datos, ni colas, ni código de otros repositorios.

## Instalación y comandos

Desde un checkout aislado (sin clonar ocr-service ni paperless-legacy):

```bash
npm ci          # instala dependencias fijadas por el lockfile
npm run build   # compila a dist/
npm test        # pruebas unitarias y e2e
npm run lint    # eslint + verificación de frontera entre repositorios
npm start       # arranca dist/main.js
```

## Configuración

Toda la configuración llega por variables de entorno y se valida al arrancar; un valor inválido detiene el proceso con un diagnóstico que lista todos los problemas sin exponer secretos. Referencia completa en `.env.example`.

| Variable | Requerida | Defecto | Descripción |
| --- | --- | --- | --- |
| OCR_API_URL | Sí | — | URL base de la API HTTP v1 del servicio OCR (http o https). |
| PORT | No | 3000 | Puerto del servidor HTTP de la ACL (1-65535). |
| ACL_TIMEOUT_MS | No | 120000 | Presupuesto total de una llamada parse: creación del job, polling y obtención del resultado. |
| ACL_POLL_INTERVAL_MS | No | 2000 | Intervalo entre consultas de estado del job; debe ser menor que ACL_TIMEOUT_MS. |
| OCR_MAX_FILE_BYTES | No | 20971520 | Tamaño máximo del documento decodificado en bytes; el exceso se rechaza con FILE_TOO_LARGE antes de llamar a la API. |

Las credenciales client-credentials del alcance ocr y la configuración de object storage se integrarán con las issues ocr-service#42 y ocr-service#45; `.env.example` reserva sus nombres como comentarios.

## Contrato del plugin: POST /acl/v1/parse

Único endpoint público. Llamada síncrona del plugin delgado de paperless-legacy; la ACL encapsula el ciclo asíncrono del job OCR.

### Request

| Campo | Tipo | Requerido | Descripción |
| --- | --- | --- | --- |
| filename | string | Sí | Nombre del documento. |
| mime_type | string | Sí | Tipo/subtipo del documento. |
| document_base64 | string | Sí | Documento completo en base64. |
| options | object | No | ocr_mode, language, produce_archive y opciones extra passthrough. |
| external_reference | string | No | Referencia de trazabilidad del legado; no es una identidad autenticada. |
| correlation_id | string | No | Correlación de extremo a extremo. |

### Response 200

| Campo | Tipo | Descripción |
| --- | --- | --- |
| job_id | string | Identificador del job OCR. |
| text | string | Texto extraído. |
| archive_base64 | string o null | PDF buscable en base64, o null si no se produjo. |
| page_count | number o null | Páginas procesadas. |
| warnings | string[] | Advertencias del motor. |

### Errores

Sobre estable { error: { code, message } }. Códigos: INVALID_REQUEST (400), FILE_TOO_LARGE (413), UNSUPPORTED_MEDIA_TYPE, ENCRYPTED_PDF, INTERNAL (502), ENGINE_UNAVAILABLE (503), OCR_TIMEOUT (504), UNAUTHORIZED (401). Un timeout siempre es OCR_TIMEOUT; una respuesta remota inválida o un fallo no clasificado es un error explícito, nunca un éxito vacío.

### Correlación y seguridad

- La cabecera x-correlation-id tiene precedencia sobre correlation_id del body; si difieren, gana la cabecera y la discrepancia se registra. Si falta, se genera un UUID.
- Autenticación interina con bearer estático (scope acl entrante: ACL_BEARER_TOKEN; scope ocr saliente: OCR_BEARER_TOKEN) hasta que ocr-service#42 entregue JWT/JWKS. Sin token configurado el servidor rechaza las llamadas: no hay bypass de autenticación.
- Claim check (ADR-0009): el binario se sube a object storage y el contrato OCR solo transporta artifact_ref; el resultado vuelve por referencia y la ACL lo resuelve antes de responder al plugin.
- El polling vive dentro del presupuesto ACL_TIMEOUT_MS incluyendo las llamadas HTTP; agotado, devuelve OCR_TIMEOUT. La creación del job no se reintenta automáticamente sin garantía de idempotencia publicada.

## Health checks

| Endpoint | Semántica |
| --- | --- |
| GET /health/live | El proceso está vivo. Nunca consulta dependencias remotas: una API OCR caída no marca el contenedor como muerto. Siempre 200. |
| GET /health/ready | Las dependencias requeridas están disponibles. Ejecuta los probes registrados (hoy: conectividad TCP/HTTP con OCR_API_URL). Devuelve 200 con el detalle por probe, o 503 si alguno falla. |

Nuevas dependencias externas registran su probe con el token multi-proveedor READINESS_PROBES definido en `src/health/readiness.ts`.

## Independencia del repositorio

npm run check-boundaries (`scripts/check-boundaries.js`) falla si:

- algún import en `src/`, `test/` o `scripts/` sale de la raíz del repositorio o referencia ocr-service, paperless-legacy o las PoCs;
- package.json declara dependencias con especificadores file, link, workspace, rutas o URLs en lugar de rangos de registro.

La verificación forma parte de npm run lint y corre también como prueba unitaria.

## Ramas

Git Flow (ADR-0004): main recibe merges de release, develop es la rama de integración y el trabajo nuevo va en feature/<nombre> con Merge Request hacia develop.

## Referencias

- ADR-0007 y diseño C3-1: ocr-service/docs/adr/0007-acl-servicio-repositorio-independiente.md y ocr-service/docs/arquitectura-c3-fase1.md (repositorio ocr-service).
- Contrato del plugin: paperless-legacy/src/paperless_acl_parser/parser.py.
