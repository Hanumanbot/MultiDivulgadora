#!/bin/sh
# Renovação do certificado SSL (Let's Encrypt) da Multi Divulgadora.
# Uso manual na VPS: ./scripts/renew-ssl.sh
# Automático (cron semanal, domingo às 3h): rode `crontab -e` na VPS e adicione:
#   0 3 * * 0 cd /opt/multidivulgadora && ./scripts/renew-ssl.sh >> /var/log/multidivulgadora-renew.log 2>&1
# O certbot só renova quando faltam menos de 30 dias; o reload do nginx é
# necessário para o novo certificado passar a valer.
set -eu
cd "$(dirname "$0")/.."
docker-compose run --rm certbot renew
docker-compose exec nginx nginx -s reload
echo "SSL renovado (ou ainda válido) e nginx recarregado em $(date -Is)"
