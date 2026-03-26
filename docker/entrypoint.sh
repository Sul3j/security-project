#!/bin/sh
# Tworzy katalogi w tmpfs przed uruchomieniem nginx
# (tmpfs jest pusty przy starcie - podkatalogi nie istnieja)
mkdir -p /var/lib/nginx/logs
mkdir -p /var/lib/nginx/tmp
mkdir -p /var/cache/nginx/client_temp
exec "$@"
