# ============================================
# ETAP 1: Builder
# ============================================
FROM alpine:3.19 AS builder

RUN apk add --no-cache nginx

# ============================================
# ETAP 2: Runtime (finalny obraz)
# ============================================
FROM alpine:3.19

LABEL maintainer="student@projekt.edu" \
      version="1.0" \
      description="Hartowany serwer webowy - projekt bezpieczenstwa"

# Instalacja tylko niezbednych pakietow
RUN apk add --no-cache nginx tini && \
    # Niepriwilegowany uzytkownik
    addgroup -g 1001 -S appgroup && \
    adduser -u 1001 -S appuser -G appgroup && \
    # Katalogi nginx z wlasciwymi uprawnieniami
    mkdir -p /var/cache/nginx/client_temp && \
    mkdir -p /var/lib/nginx/logs && \
    mkdir -p /var/lib/nginx/tmp && \
    chown -R appuser:appgroup /var/cache/nginx && \
    chown -R appuser:appgroup /var/log/nginx && \
    chown -R appuser:appgroup /var/lib/nginx && \
    chown -R appuser:appgroup /etc/nginx && \
    chown -R appuser:appgroup /usr/share/nginx

COPY --chown=appuser:appgroup docker/nginx.conf /etc/nginx/nginx.conf
COPY --chown=appuser:appgroup docker/html/ /usr/share/nginx/html/
COPY --chown=appuser:appgroup docs/ /usr/share/nginx/html/docs/
COPY --chown=appuser:appgroup docker/entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh

USER appuser

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
    CMD wget -q --spider http://localhost:8080/ || exit 1

ENTRYPOINT ["/sbin/tini", "--", "/entrypoint.sh"]
CMD ["nginx", "-g", "daemon off;"]
