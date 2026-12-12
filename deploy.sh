#!/bin/bash
# Multi Divulgadora — deploy manual na VPS Linux (HostGator)
# Uso: ./deploy.sh   (rode dentro da pasta do projeto, já com o .env criado)
set -e
cd "$(dirname "$0")"
if [ ! -f .env ]; then echo "Crie o .env a partir do .env.example antes de rodar."; exit 1; fi
docker-compose pull || true
docker-compose up -d --build
sleep 5
docker-compose ps
curl -fsS http://127.0.0.1:3001/api/health || true
echo "Deploy concluído."
