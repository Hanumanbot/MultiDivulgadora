#!/bin/sh
# Renovação do certificado SSL (Let's Encrypt) da Multi Divulgadora.
#
# ATENÇÃO: a Multi não tem nginx nem certbot próprios — quem expõe o
# domínio multidivulgadora.com.br é o nginx do 3D System (/opt/3dsystem),
# e o certificado mora lá. Por isso a renovação roda a partir do projeto
# do 3D System, com o Compose v2 (docker compose, com espaço).
# Uso manual na VPS: ./scripts/renew-ssl.sh
set -eu
cd /opt/3dsystem
docker compose run --rm certbot renew
docker compose exec nginx nginx -s reload
echo "SSL renovado (ou ainda válido) e nginx recarregado em $(date -Is)"
