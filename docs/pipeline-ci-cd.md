# Pipeline e imagen independiente de la ACL

Implementación local de acl-service#3. Adapta la construcción de candidatas y promoción por digest del repositorio paperless-legacy a un servicio NestJS. No requiere sus fuentes ni las del servicio OCR.

## Construcción y transferencia entre jobs

build_image construye una imagen Linux amd64 con el Dockerfile del repositorio. Las dependencias se instalan mediante npm ci y el lockfile versionado. La base node:22-bookworm-slim está acotada a la versión mayor requerida por el paquete; su tag recibe actualizaciones y no está fijado por digest. Dos builds del mismo commit pueden producir digests distintos. El digest emitido por cada pipeline identifica el artefacto exacto que verifica y publica.

La etapa de ejecución contiene dist/, dependencias de producción, package.json y el comprobador de liveness. No contiene compilador, Jest, ESLint, fuentes TypeScript, credenciales, Scribe.js ni código de otros repositorios. El proceso se ejecuta con el usuario node y la configuración se valida al arrancar, como en el servicio existente.

La candidata se sube a la ruta auxiliar ci con tag compuesto por CI_PIPELINE_ID y CI_JOB_ID. candidate.env transporta CANDIDATE_IMAGE como referencia con digest. Los jobs posteriores usan esa referencia inmutable, sin transferir la imagen como artifact. El contexto de construcción está restringido por `.dockerignore`.

## Verificaciones bloqueantes

verify_code instala con el lockfile y ejecuta build, lint con verificación de fronteras, npm run test:ci y npm test con cobertura. Las pruebas existentes de la fachada usan dobles HTTP y proveedores simulados; no consultan un OCR de producción.

npm run test:ci usa el runner nativo de Node.js, sin agregar dependencias al paquete:

- `ci/pipeline.test.cjs`: casos de ramas, MRs propios, forks, tags, duplicados y barreras entre stages. Interpreta únicamente el subconjunto de condiciones presente en workflow; no sustituye al validador de GitLab.
- `ci/image-scripts.test.cjs`: ejecuta los scripts reales de shell con Docker simulado. Comprueba promoción por digest, alcance de alias, fallos de Registry, discrepancias de digest, arranque aislado, espera acotada y limpieza del contenedor.
- `ci/healthcheck.test.cjs`: comprueba el endpoint local, puerto, timeout y rechazo de respuestas inválidas o fallos de conexión.

smoke_image descarga la candidata por digest y arranca su comando de producción en un contenedor con red none. Solo dispone de loopback; OCR_API_URL apunta a un puerto sin servidor. Se exige que el proceso siga activo y que el comprobador incluido en la imagen reciba 200 con status up de /health/live. Hay hasta 30 intentos, con un segundo entre ellos y timeout HTTP de dos segundos por intento. En error se muestran los logs; siempre se intenta retirar el contenedor.

El smoke utiliza el mismo comprobador que HEALTHCHECK. No consulta /health/ready ni valida OCR, autenticación, almacenamiento o ingesta de documentos. El readiness existente conserva su semántica para la integración del entorno.

Ambos jobs están en test y carecen de allow_failure. publish_image está en deploy sin needs que evite la barrera del stage: el fallo de cualquier verificación impide publicar tags de consumo, aunque la candidata interna ya pueda existir.

## Promoción y referencias

`ci/publish.sh` exige una candidata por digest SHA-256 de la ruta ci del propio proyecto. Promueve ese manifiesto mediante Buildx imagetools con prefer-index=false y verifica que el digest publicado coincida con el probado. No recompila la aplicación ni reconstruye capas.

| Referencia | Política |
| --- | --- |
| Ruta ci con tag de pipeline y job | Candidata interna; no consumir como release. |
| Tag con SHA completo del commit | Todo pipeline exitoso de rama o MR propio. |
| Alias develop | Solo rama develop, nunca eventos de MR. |
| Alias latest | Solo rama main, nunca eventos de MR. |
| Referencia con digest | Artefacto exacto, preferido para desplegar. |

Se verifica el digest tanto del tag por commit como del alias, si corresponde. Una discrepancia detiene el script y no produce publication.env; el tag cuya comprobación falló puede haber sido escrito antes del fallo. No se promete una publicación transaccional entre múltiples tags.

publication.env contiene PUBLISHED_IMAGE y PUBLISHED_IMAGE_DIGEST. Las publicaciones se serializan mediante el resource group registry-publication y no son interrumpibles. Los alias son mutables; la serialización no garantiza orden cronológico ante reintentos de pipelines anteriores. El digest del artifact permite fijar el resultado exacto incluso si luego cambia un tag.

## Runners, permisos y consumo

Se heredan del patrón del legado los runners saas-linux-small-amd64 y Docker-in-Docker 27.5.1 con TLS en el puerto 2376. El runner debe permitir servicios privilegiados y compartir /certs/client entre el daemon y el cliente. Los jobs necesitan acceso al Registry, Docker Hub y npm. No se modifican runners ni permisos desde este repositorio.

GitLab proporciona las credenciales efímeras CI_REGISTRY_USER y CI_REGISTRY_PASSWORD. El login usa password-stdin; la ruta del Registry se convierte a minúsculas. El workflow rechaza MRs de forks antes de ejecutar jobs con acceso de escritura al Registry del proyecto. No se deben lanzar pipelines de forks en el proyecto padre con credenciales de este proyecto.

El consumo externo requiere un deploy token read_registry. El README documenta login, pull por digest y `compose.image.yml`, que conecta la ACL a capstone-network sin build ni montajes. El ejemplo no despliega Paperless ni OCR ni configura sus secretos. La gestión de tokens y la retención de candidatas quedan fuera de esta issue; el pipeline no elimina imágenes.

## Verificación local y límites

Comandos de referencia para un entorno con dependencias y Docker disponibles:

```bash
npm ci
npm run build
npm run lint
npm run test:ci
npm test -- --ci --coverage
docker build --platform linux/amd64 --tag acl-service:local .
```

El smoke de CI se ejecuta contra la candidata publicada, mediante CANDIDATE_IMAGE y sh ci/smoke.sh. Ese script hace pull y no sirve para probar un tag que exista únicamente en el daemon local. Para comprobar una build local sin dependencias externas:

```bash
docker run --detach --name acl-local-smoke --network none \
  --env OCR_API_URL=http://127.0.0.1:1 acl-service:local

# Ejecutar cuando el proceso haya arrancado; el propio HEALTHCHECK lo repite.
docker exec acl-local-smoke node healthcheck.cjs
docker logs acl-local-smoke
docker rm --force acl-local-smoke
```

La validación de sintaxis YAML y las pruebas locales no acreditan un pipeline verde en GitLab ni una publicación real. La implementación no incluye push, MR, publicación manual, cambios a la issue ni despliegue. La aceptación que exige imagen publicada y pipeline verde queda pendiente de una ejecución remota autorizada.

Resultado de la verificación en esta sesión:

| Comprobación | Resultado |
| --- | --- |
| npm run test:ci | Correcto: 33 pruebas en los tres archivos; Docker y fetch simulados. |
| Sintaxis YAML, configuración de Compose y consistencia de manifiesto/lockfile | Correcto. |
| sh -n, comprobación de fronteras y git diff --check | Correcto. |
| npm ci | Bloqueado: resolución DNS de registry.npmjs.org con ENOTFOUND; no hay una caché completa. |
| npm run build, npm run lint y npm test -- --ci | No completados: tsc, eslint y jest no están instalados por el bloqueo anterior. |
| docker build y smoke dentro de la imagen real | Pendientes: acceso denegado al daemon en /var/run/docker.sock. |
| Pipeline y publicación en GitLab | Sin ejecutar; requieren autorización para publicar la rama. |

## Referencias técnicas

- [Workflow de GitLab CI](https://docs.gitlab.com/ci/yaml/workflow/).
- [Docker-in-Docker con GitLab CI](https://docs.gitlab.com/ci/docker/using_docker_build/).
- [Promoción de manifiestos con Buildx](https://docs.docker.com/reference/cli/docker/buildx/imagetools/create/).
- [HEALTHCHECK del Dockerfile](https://docs.docker.com/reference/dockerfile/#healthcheck).
