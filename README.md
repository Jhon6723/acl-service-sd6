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
npm run test:ci # política de pipeline, publicación y smoke con Docker simulado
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
| ACL_JWT_ISSUER | Cuando hay JWKS | — | Issuer del realm Keycloak que firma los tokens entrantes (ADR-0012). |
| ACL_JWT_AUDIENCE | No | acl-api | Audience exigida en los tokens entrantes. |
| ACL_JWT_JWKS_URL | Una de las dos | — | Endpoint JWKS remoto para validar la firma (Keycloak en compose o producción). |
| ACL_JWT_JWKS_JSON | Una de las dos | — | Documento JWKS embebido para el modo local de pruebas; la validación de firma, issuer, audience, expiración y scope sigue siendo real. |
| OCR_OAUTH_TOKEN_URL | Para OAuth2 | — | Endpoint de tokens OAuth2 para las llamadas salientes a la API OCR; exige client id y secret. |
| OCR_OAUTH_CLIENT_ID / OCR_OAUTH_CLIENT_SECRET | Para OAuth2 | — | Credenciales del cliente confidencial acl-service (scope ocr). |
| OCR_OAUTH_SCOPE | No | ocr | Scope solicitado en los tokens salientes. |
| OCR_OAUTH_REFRESH_MARGIN_MS | No | 15000 | Antelación al vencimiento con la que se renueva el token cacheado. |
| OCR_BEARER_TOKEN | Fallback local | — | Token estático de salida solo cuando OAuth2 no está configurado; no es un camino de producción. |
| S3_ENDPOINT | Para storage | — | Endpoint S3-compatible del claim check (ADR-0009); exige bucket y credenciales. Sin él el placeholder responde ENGINE_UNAVAILABLE. |
| S3_BUCKET | Para storage | — | Bucket compartido; el compose de ocr-service lo crea como `ocr-artifacts`. |
| S3_ACCESS_KEY / S3_SECRET_KEY | Para storage | — | Credenciales del almacenamiento. |
| S3_REGION | No | us-east-1 | Región de firma; MinIO la ignora. |
| S3_FORCE_PATH_STYLE | No | true | Path-style para almacenes autoalojados; `false` con S3 gestionado virtual-hosted. |

La suite `test/keycloak.e2e-spec.ts` corre contra un IdP real solo cuando se exportan `KEYCLOAK_ISSUER`, `KEYCLOAK_PLUGIN_CLIENT_ID`, `KEYCLOAK_PLUGIN_CLIENT_SECRET`, `KEYCLOAK_ACL_CLIENT_ID` y `KEYCLOAK_ACL_CLIENT_SECRET`; sin ellas se omite.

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
| metadata | object | No | Bloque opaco de metadatos documentales y permisos de lectura (ADR-0015). La ACL lo reenvía intacto al job OCR sin interpretarlo. |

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

### Compatibilidad HTTP OCR v1 (#52)

La API OCR publica errores con statusCode, error_code y message; la superficie del plugin conserva su sobre error con code y message. El cliente traduce ambos modelos sin imponer el envelope de la ACL al OCR. Se mantiene compatibilidad con el sobre anidado utilizado por los dobles HTTP anteriores.

La creación exige HTTP 202 e identificador no vacío. El polling admite PENDING además de QUEUED/PROCESSING y verifica que estado y resultado pertenezcan al job solicitado. Un payload nulo o un resultado de otro job se rechaza como respuesta remota inválida.

Las regresiones del cliente en `src/adapters/ocr-api/ocr-api.http-client.spec.ts` usan fetch simulado; no se presentan como prueba de dos aplicaciones desplegadas ni sustituyen el ensayo integral.

### Correlación y seguridad

- La cabecera x-correlation-id tiene precedencia sobre correlation_id del body; si difieren, gana la cabecera y la discrepancia se registra. Si falta, se genera un UUID.
- Autenticación JWT/JWKS mediante Keycloak (ADR-0012): valida tokens entrantes con audience acl-api y scope acl, y obtiene tokens salientes OAuth2 Client Credentials con scope ocr para la API OCR. Conserva bearer estático (ACL_BEARER_TOKEN y OCR_BEARER_TOKEN) únicamente como fallback local de desarrollo. Sin autenticación configurada el servidor rechaza las llamadas: no hay bypass.
- Claim check (ADR-0009): el binario se sube a object storage y el contrato OCR solo transporta artifact_ref; el resultado vuelve por referencia y la ACL lo resuelve antes de responder al plugin.
- El polling vive dentro del presupuesto ACL_TIMEOUT_MS incluyendo las llamadas HTTP; agotado, devuelve OCR_TIMEOUT. La creación del job no se reintenta automáticamente sin garantía de idempotencia publicada.

## Health checks

| Endpoint | Semántica |
| --- | --- |
| GET /health/live | El proceso está vivo. Nunca consulta dependencias remotas: una API OCR caída no marca el contenedor como muerto. Siempre 200. |
| GET /health/ready | Las dependencias requeridas están disponibles. Ejecuta los probes registrados (hoy: conectividad TCP/HTTP con OCR_API_URL). Devuelve 200 con el detalle por probe, o 503 si alguno falla. |

Nuevas dependencias externas registran su probe con el token multi-proveedor READINESS_PROBES definido en `src/health/readiness.ts`.

## Imagen y pipeline independientes

El Dockerfile utiliza Node.js 22 sobre Debian bookworm-slim y etapas separadas de compilación, instalación de dependencias de producción y ejecución. La imagen final ejecuta dist/main.js con el usuario node, incluye solo dependencias de producción y recibe su configuración al arrancar. `.dockerignore` limita el contexto a los archivos de este servicio; no incorpora secretos, tests, node_modules local ni archivos de otros repositorios.

El HEALTHCHECK y el smoke check consultan únicamente GET /health/live y exigen HTTP 200 con status up. El smoke arranca la candidata con red deshabilitada y una OCR_API_URL sintácticamente válida pero sin servidor. No consulta readiness, no inicia un OCR simulado y no necesita credenciales. Las pruebas de contrato sí usan dobles HTTP locales de OCR.

El pipeline de `.gitlab-ci.yml` adapta el concepto utilizado en paperless-legacy:

| Stage | Job | Resultado |
| --- | --- | --- |
| build | build_image | Construye y sube una candidata interna a la ruta ci; entrega su digest mediante candidate.env. |
| test | verify_code | Ejecuta npm ci, build, lint, pruebas de política CI y las pruebas unitarias/de contrato con cobertura. |
| test | smoke_image | Arranca la imagen real por digest y comprueba su liveness interno sin acceso a red externa. |
| deploy | publish_image | Promueve el mismo digest, sin reconstrucción, después de que ambas verificaciones pasen. |

La publicación genera un tag con el SHA completo del commit. El alias develop solo se actualiza desde develop y latest solo desde main; las features y los MRs publican únicamente el tag por SHA. Se admiten ramas y MRs del mismo proyecto, se evitan pipelines duplicados de push/MR y se rechazan los pipelines de MR desde forks. Deploy significa publicación en el Registry, sin despliegue en Azure.

Se necesitan runners Linux amd64 con Docker-in-Docker privilegiado, Buildx y volumen TLS compartido en /certs/client. La configuración usa la etiqueta saas-linux-small-amd64 y las imágenes docker:27.5.1-cli y docker:27.5.1-dind, igual que el legado. El Registry debe estar habilitado; cada job usa CI_REGISTRY_USER y CI_REGISTRY_PASSWORD sin tokens personales. La ruta CI_REGISTRY_IMAGE se normaliza a minúsculas.

En Build > Pipelines se encuentran los logs de los comandos y los artifacts: candidate.env en build_image, cobertura HTML/LCOV y reporte Cobertura en verify_code, y publication.env en publish_image con PUBLISHED_IMAGE y PUBLISHED_IMAGE_DIGEST. El reporte Cobertura alimenta las anotaciones de cobertura de GitLab; los resultados de pruebas están en el log del job. Los artifacts se conservan una semana. Una candidata en la ruta ci todavía no es un artefacto validado para consumo.

### Consumo de la imagen privada

Usar un deploy token del proyecto con alcance read_registry, proporcionado por quien administra GitLab. No se crea ni se incluye un token en este repositorio. Docker solicita su secreto de manera interactiva:

```bash
docker login registry.gitlab.com --username usuario_del_deploy_token

# Copiar PUBLISHED_IMAGE_DIGEST del artifact publication.env.
# La ruta y el digest siguientes son un ejemplo; sustituir el digest completo.
export ACL_IMAGE='registry.gitlab.com/jala-university1/cohort-3/es.cssd-365.ga.t2.26.m2/se/group-01/acl-service@sha256:DIGEST_PUBLICADO'
docker pull "$ACL_IMAGE"
cp .env.example .env
```

Completar `.env` con OCR_API_URL=http://ocr-api:3001 y las variables de autenticación JWT/OAuth2 de Keycloak (o el fallback local ACL_BEARER_TOKEN y OCR_BEARER_TOKEN en desarrollo) cuando se vaya a usar el endpoint parse. Mantener PORT=3000 para los ejemplos. No incorporar `.env` a Git ni a la imagen.

`compose.image.yml` consume exclusivamente la imagen publicada, sin compilar ni montar código. Usa la misma red externa que el stack legado:

```bash
# Crear una sola vez si todavía no existe.
docker network create capstone-network
docker compose -f compose.image.yml up -d
docker compose -f compose.image.yml exec acl node healthcheck.cjs
```

Los stacks de Paperless y de la API OCR deben unirse a capstone-network. Paperless accede a la ACL mediante PAPERLESS_ACL_URL=http://acl:3000; configurar explícitamente ese valor porque el Compose actual del legado propone el puerto 3010. La API OCR debe resolver como ocr-api en el puerto configurado en OCR_API_URL. PAPERLESS_ACL_TOKEN debe coincidir con ACL_BEARER_TOKEN y PAPERLESS_ACL_TIMEOUT debe superar el presupuesto ACL_TIMEOUT_MS expresado en segundos, por ejemplo 150 frente a 120. El Compose de la ACL no publica puertos del host ni exige que OCR esté disponible para arrancar.

La integración completa incluye validación JWT/JWKS y OAuth2 Client Credentials, almacenamiento de artefactos S3 (claim check), Circuit Breaker, propagación de metadatos y observabilidad OpenTelemetry y Prometheus. El procedimiento detallado del pipeline y los límites de verificación están en [docs/pipeline-ci-cd.md](docs/pipeline-ci-cd.md).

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
