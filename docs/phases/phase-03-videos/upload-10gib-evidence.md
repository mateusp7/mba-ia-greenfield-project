# Evidência de upload de vídeo de 10 GiB

Em 7 de dezembro de 2026, o StreamTube recebeu **10.737.418.240 bytes** em
160 partes, processou o vídeo até `ready` e serviu dois intervalos de bytes
diretamente do MinIO. O teste usou o commit `13b0754` em uma stack Docker
Compose isolada, com API, PostgreSQL, Redis, MinIO, Mailpit e worker separado.

| Etapa | Resultado observado |
| --- | --- |
| Rascunho | `201 Created`, status `draft` e 160 partes de 64 MiB |
| Envio multipart | 160 PUTs com `200 OK` diretamente em `minio:9000`, três envios concorrentes, 8,570 s no total |
| Conclusão | `202 Accepted` em 52 ms, status `queued` e evento do outbox publicado |
| Processamento | `ready` persistido 14,488 s depois da criação do evento, com duração de 3 s e metadados H.264 |
| Thumbnail | JPEG de 17.253 bytes entregue pelo MinIO |
| Playback | Dois GETs anônimos com `206 Partial Content`. Os 1.024 bytes de cada resposta coincidiram com o arquivo de origem |
| Download | `200 OK`, `Content-Length: 10737418240` e `Content-Disposition: attachment; filename="load-10gib.mp4"`. A verificação parou após receber os cabeçalhos |

O MinIO retornou `Content-Range: bytes 0-1023/10737418240` no primeiro
GET e `Content-Range: bytes 10737417216-10737418239/10737418240` no segundo. O tamanho
do objeto também aparece nos metadados extraídos pelo worker e persistidos
no PostgreSQL.

## Responsividade da API

Uma sondagem HTTP a `GET /` rodou no mesmo ambiente antes e durante a
transferência, com aproximadamente 250 ms entre amostras.

| Janela | Respostas HTTP 200 | p50 | p95 | Máximo |
| --- | ---: | ---: | ---: | ---: |
| Antes do upload | 20/20 | 3 ms | 5 ms | 5 ms |
| Durante o upload | 35/35 | 1 ms | 3 ms | 6 ms |

## Método e escopo

O arquivo era um MP4 sintético H.264 de três segundos e 640 × 360 pixels.
Um box MP4 `free` preencheu o arquivo até o tamanho exato. O `ffprobe`
confirmou o tamanho e a duração. As 160 partes foram realmente
transferidas e conferidas no MinIO. A duração curta limita esta evidência
ao transporte de 10 GiB, à leitura do objeto pelo worker e à geração da
thumbnail de um vídeo curto. As medições de latência se referem a essa
execução na rede local do Compose.

A sondagem inicial do status do vídeo atingiu o limite da API e recebeu
`429`. A validação retomou a consulta ao mesmo vídeo já enviado, confirmou
`ready` e concluiu as verificações de entrega. O tempo de processamento
foi calculado com os timestamps persistidos no banco.
