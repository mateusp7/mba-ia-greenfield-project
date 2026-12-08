# phase-03-videos — Progress

**Status:** in_progress
**SIs:** 5/7 completed

### SI-03.1 — Preparar dependências, configuração e serviços locais

- **Status:** completed
- **Tests:** Compose subiu com PostgreSQL, Redis e MinIO saudáveis. Smoke test no MinIO real confirmou dois buckets privados, bootstrap repetível com preservação de objetos, assinatura com host público, preflight CORS para PUT/GET/HEAD, exposição dos cabeçalhos e resposta 206 com Range. Build, TypeScript, lint dos arquivos alterados, 5 testes focados e 52 testes E2E passaram.
- **Observations:**
  - O registry do MinIO retornou 401. O Compose agora compila o MinIO e o cliente `mc` a partir de tags oficiais fixadas. A edição comunitária aplica CORS globalmente via `MINIO_API_CORS_ALLOW_ORIGIN`.
  - A suíte completa ficou com 143 testes aprovados e uma falha no teste de migrations existente. A limpeza do teste deixa o enum `verification_tokens_type_enum` no banco, o que faz a migration de autenticação falhar ao recriá-lo. Nessa etapa, apenas o E2E usou o banco isolado `streamtube_phase03_test`, pois o helper de integração ainda lia `DB_DATABASE` separadamente.
  - O lint global reportou 150 erros e 40 avisos em arquivos preexistentes. O lint do SI passou. A Definition of Done da fase segue pendente.

### SI-03.2 — Persistir vídeos e eventos de processamento

- **Status:** completed
- **Tests:** 14 testes do SI passaram. As suítes completas do backend passaram no PostgreSQL isolado com 156 testes unitários/de integração e 52 E2E. Build, TypeScript e lint da implementação passaram. O TypeORM confirmou que o schema migrado coincide com as entidades.
- **Observations:**
  - A suíte de migrations agora cria um banco descartável para aplicar e reverter as migrations. O helper usa `DB_NAME` como o aplicativo, com fallback para `DB_DATABASE`. A role de teste precisa ter permissão para criar esse banco.
  - O lint global continua com os 150 erros e 40 avisos já identificados no SI-03.1.

### SI-03.3 — Iniciar e retomar uploads multipart

- **Status:** completed
- **Tests:** 21 testes focados passaram, com MinIO real e PostgreSQL isolado. As suítes completas passaram com 168 testes unitários/de integração e 60 E2E. Build e TypeScript passaram.
- **Observations:**
  - O lint global continua com os 150 erros e 40 avisos registrados no SI-03.1. Os arquivos novos do SI passaram no lint e a alteração em `ChannelsService` não acrescentou ocorrências.
  - O spec moderno define `test/videos-uploads.e2e-spec.ts`. A tabela do SI também pede `test/videos.e2e-spec.ts`, que cobre autenticação, status do vídeo e erros do contrato.
  - A decisão TD-05 exige um conflito ao esgotar as tentativas de ID público. O código HTTP 409 usa `VIDEO_PUBLIC_ID_CONFLICT`.

### SI-03.4 — Completar upload e publicar evento pelo outbox

- **Status:** completed
- **Tests:** 28 testes focados passaram com PostgreSQL isolado, MinIO e Redis. As suítes completas passaram com 175 testes unitários/de integração e 66 E2E. Build, TypeScript e lint dos arquivos do SI passaram.
- **Observations:**
  - Foi adicionado `ioredis@5.11.1`, driver que o BullMQ instalado declara como dependência opcional. A versão 5.x atende também ao intervalo de peer dependency do TypeORM.
  - Jobs concluídos são retidos por até 24 horas ou 1.000 registros. Jobs com falha são retidos por até 7 dias ou 5.000 registros.
  - O lint global continua com os 150 erros e 40 avisos registrados no SI-03.1.

### SI-03.5 — Processar vídeos em worker isolado

- **Status:** completed
- **Tests:** 18 testes focados passaram com PostgreSQL isolado, Redis, MinIO e FFmpeg. As suítes completas passaram com 193 testes unitários/de integração e 66 E2E. TypeScript, build do backend e build da imagem do worker passaram. Um worker em contêiner separado consumiu um job, gravou `ready`, publicou o JPEG e removeu o diretório temporário.
- **Observations:**
  - O worker gera JPEG de até 640 px no maior lado. O FFmpeg também foi incluído na imagem de desenvolvimento para a suíte de integração.
  - A varredura executa na inicialização e a cada hora. Considera a última emissão de URLs e o horário da última parte no MinIO para determinar a inatividade do draft.
  - O lint global continua com os 150 erros e 40 avisos registrados no SI-03.1. Os arquivos deste SI passaram no lint.

### SI-03.6 — Entregar playback e download por URL assinada

- **Status:** pending
- **Tests:** pendentes
- **Observations:** none

### SI-03.7 — Fechar documentação e Definition of Done

- **Status:** pending
- **Tests:** pendentes
- **Observations:** none
