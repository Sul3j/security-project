# Implementacja: Hartowany kontener Docker

## Cel

Zbudowanie kontenera z aplikacją webową (Nginx + statyczna strona lub prosta aplikacja), który spełnia zasady bezpieczeństwa omówione w teorii.

---

## Krok 1: Przygotowanie środowiska

### Sprawdź co masz zainstalowane

```bash
docker --version
docker compose version
```

Upewnij się, że masz Docker Desktop lub Docker Engine. Na Windowsie najwygodniej przez Docker Desktop z WSL2.

### Zainstaluj Trivy (skaner podatności)

```bash
# Windows (przez Scoop lub ręcznie)
# Pobierz z: https://github.com/aquasecurity/trivy/releases
# Lub przez winget:
winget install AquaSecurity.Trivy

# Linux/WSL
sudo apt-get install trivy
# lub
curl -sfL https://raw.githubusercontent.com/aquasecurity/trivy/main/contrib/install.sh | sh
```

### Zainstaluj docker-bench-security

```bash
git clone https://github.com/docker/docker-bench-security.git
cd docker-bench-security
```

Jest to oficjalny audytor bezpieczeństwa konfiguracji Dockera (sprawdza ~100 punktów z CIS Docker Benchmark).

---

## Krok 2: Niebezpieczny kontener — punkt startowy

Zanim zbudujesz bezpieczny kontener, zbuduj **celowo zły** — żebyś widział różnicę.

Utwórz plik `docker/Dockerfile.bad`:

```dockerfile
# NIEBEZPIECZNY - tylko do celów porównawczych
FROM ubuntu:latest

RUN apt-get update && apt-get install -y nginx

# Sekrety hardcoded w obrazie (ZŁE!)
ENV DB_PASSWORD=supersecret123
ENV API_KEY=sk-1234567890abcdef

EXPOSE 80

# Uruchomiony jako root (ZŁE!)
CMD ["nginx", "-g", "daemon off;"]
```

### Zbuduj i przeskanuj ten obraz

```bash
cd docker
docker build -f Dockerfile.bad -t webapp-insecure .

# Skanowanie Trivy
trivy image webapp-insecure

# Sprawdź rozmiar
docker image ls webapp-insecure
```

**Zapisz wyniki w sekcji "Twoje notatki" poniżej.**

Pytania do refleksji:
- Ile CVE znalazł Trivy?
- Ile z nich to Critical/High?
- Ile MB waży obraz?

---

## Krok 3: Hartowany Dockerfile

Teraz zbuduj właściwy, bezpieczny obraz. Utwórz `docker/Dockerfile`:

```dockerfile
# ============================================
# ETAP 1: Budowanie (builder stage)
# ============================================
# Używamy Alpine jako builder - ma narzędzia potrzebne do budowania
FROM alpine:3.19 AS builder

# Instalujemy tylko to co potrzebne do budowania
RUN apk add --no-cache nginx

# ============================================
# ETAP 2: Runtime (finalny obraz)
# ============================================
# Dlaczego alpine? - minimalna powierzchnia ataku, brak zbędnych narzędzi
FROM alpine:3.19

# Metadane obrazu (OCI standard)
LABEL maintainer="twoje.imie@email.com" \
      version="1.0" \
      description="Hartowany serwer webowy"

# Instalacja tylko niezbędnych pakietów
# --no-cache: nie zapisuj cache apt (mniejszy obraz)
# --virtual: grupuj pakiety tymczasowe (można usunąć po instalacji)
RUN apk add --no-cache nginx tini && \
    # Tworzenie niepriwilegowanego użytkownika
    addgroup -g 1001 -S appgroup && \
    adduser -u 1001 -S appuser -G appgroup && \
    # Katalogi potrzebne nginx z właściwymi uprawnieniami
    mkdir -p /var/cache/nginx/client_temp && \
    chown -R appuser:appgroup /var/cache/nginx && \
    chown -R appuser:appgroup /var/log/nginx && \
    chown -R appuser:appgroup /etc/nginx && \
    chown -R appuser:appgroup /usr/share/nginx

# Kopiowanie konfiguracji nginx
COPY --chown=appuser:appgroup nginx.conf /etc/nginx/nginx.conf

# Kopiowanie zawartości strony
COPY --chown=appuser:appgroup html/ /usr/share/nginx/html/

# Przełączenie na niepriwilegowanego użytkownika
USER appuser

# Port > 1024 (niepriwilegowany użytkownik nie może bindować 80)
EXPOSE 8080

# Health check - Kubernetes i Docker używają tego do sprawdzania stanu
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
    CMD wget -q --spider http://localhost:8080/ || exit 1

# tini jako init process - poprawne obsługiwanie sygnałów, brak zombie processes
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["nginx", "-g", "daemon off;"]
```

### Dlaczego multi-stage build?
Multi-stage build pozwala na oddzielenie środowiska budowania od środowiska runtime. W środowisku runtime nie ma kompilatorów, menedżerów pakietów, itp. — zmniejsza to obraz i powierzchnię ataku.

### Dlaczego tini?
`tini` to minimalny proces init. Docker domyślnie uruchamia aplikację jako PID 1, ale aplikacje nie są zaprojektowane do bycia PID 1 (nie obsługują sygnałów poprawnie, tworzą procesy zombie). `tini` rozwiązuje ten problem.

---

## Krok 4: Konfiguracja Nginx

Utwórz `docker/nginx.conf`:

```nginx
# Nginx z zabezpieczeniami bezpieczeństwa

# Ukrycie wersji Nginx (nie ułatwiaj atakującemu)
server_tokens off;

# Konfiguracja dla niepriwilegowanego użytkownika
pid /tmp/nginx.pid;

events {
    worker_connections 1024;
}

http {
    # Typy MIME
    include       /etc/nginx/mime.types;
    default_type  application/octet-stream;

    # Format logów z IP klienta
    log_format main '$remote_addr - $remote_user [$time_local] "$request" '
                    '$status $body_bytes_sent "$http_referer" '
                    '"$http_user_agent"';

    access_log /var/log/nginx/access.log main;
    error_log  /var/log/nginx/error.log warn;

    # Wydajność i bezpieczeństwo
    sendfile        on;
    tcp_nopush      on;
    tcp_nodelay     on;
    keepalive_timeout 65;
    client_max_body_size 1m;  # limit rozmiaru requestu

    # Tymczasowe pliki w /tmp (read-only filesystem)
    client_body_temp_path /tmp/nginx_client_temp;
    proxy_temp_path       /tmp/nginx_proxy_temp;
    fastcgi_temp_path     /tmp/nginx_fastcgi_temp;

    server {
        listen 8080;
        server_name _;

        root /usr/share/nginx/html;
        index index.html;

        # ============================================
        # NAGŁÓWKI BEZPIECZEŃSTWA HTTP
        # ============================================

        # Zapobiega clickjackingowi (osadzanie w iframe)
        add_header X-Frame-Options "DENY" always;

        # Zapobiega MIME type sniffing
        add_header X-Content-Type-Options "nosniff" always;

        # Wymusza HTTPS (jeśli za proxy z SSL)
        add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;

        # Content Security Policy - ogranicza skąd mogą być ładowane zasoby
        # Dostosuj do potrzeb swojej strony
        add_header Content-Security-Policy "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:;" always;

        # Referrer Policy - kontrola informacji wysyłanych w nagłówku Referer
        add_header Referrer-Policy "strict-origin-when-cross-origin" always;

        # Permissions Policy - wyłącza niebezpieczne API przeglądarki
        add_header Permissions-Policy "camera=(), microphone=(), geolocation=(), payment=()" always;

        # ============================================
        # LOKALIZACJE
        # ============================================

        location / {
            try_files $uri $uri/ =404;
        }

        # Blokowanie dostępu do ukrytych plików (.git, .env, itp.)
        location ~ /\. {
            deny all;
            return 404;
        }

        # Blokowanie dostępu do plików konfiguracyjnych
        location ~* \.(conf|log|bak|sql|sh)$ {
            deny all;
            return 404;
        }

        # Strona błędu
        error_page 404 /404.html;
        error_page 500 502 503 504 /50x.html;
    }
}
```

---

## Krok 5: Minimalna strona HTML

Utwórz `docker/html/index.html`:

```html
<!DOCTYPE html>
<html lang="pl">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Bezpieczna aplikacja webowa</title>
    <style>
        body { font-family: Arial, sans-serif; max-width: 800px; margin: 50px auto; padding: 20px; }
        h1 { color: #333; }
        .status { background: #e8f5e9; padding: 10px; border-radius: 4px; }
    </style>
</head>
<body>
    <h1>Bezpieczna aplikacja webowa</h1>
    <div class="status">
        <p>Status: <strong>Online</strong></p>
        <p>Kontener: hartowany, niepriwilegowany, read-only</p>
    </div>
</body>
</html>
```

---

## Krok 6: Docker Compose z zabezpieczeniami

Utwórz `docker/docker-compose.yml`:

```yaml
version: '3.8'

services:
  webapp:
    build:
      context: .
      dockerfile: Dockerfile
    container_name: secure-webapp

    # ============================================
    # ZABEZPIECZENIA RUNTIME
    # ============================================

    # Read-only filesystem - kontener nie może modyfikować systemu plików
    read_only: true

    # Tymczasowe katalogi zapisywalne (wymagane przez nginx)
    tmpfs:
      - /tmp:size=10m,mode=1777
      - /var/cache/nginx:size=50m
      - /var/run:size=1m

    # Zakaz eskalacji uprawnień (execve nie może dawać więcej uprawnień)
    security_opt:
      - no-new-privileges:true
      # Seccomp profile - odkomentuj po stworzeniu profilu
      # - seccomp:seccomp-profile.json

    # Capabilities - zrzuć wszystkie, dodaj tylko potrzebne
    cap_drop:
      - ALL
    # cap_add:
    #   - NET_BIND_SERVICE  # tylko jeśli używasz portów < 1024

    # Limity zasobów - ochrona przed DoS i resource exhaustion
    deploy:
      resources:
        limits:
          cpus: '0.5'        # max 50% jednego rdzenia
          memory: 128M       # max 128MB RAM
        reservations:
          cpus: '0.1'
          memory: 32M

    # Mapowanie portów - host:kontener
    ports:
      - "8080:8080"

    # Sieć izolowana
    networks:
      - webnet

    # Restart policy
    restart: unless-stopped

    # Logi - ograniczenie rozmiaru
    logging:
      driver: "json-file"
      options:
        max-size: "10m"
        max-file: "3"

networks:
  webnet:
    driver: bridge
    # Izolacja sieci - brak komunikacji między kontenerami z innych sieci
    internal: false  # ustaw true jeśli brak dostępu do internetu
```

---

## Krok 7: Budowanie i testowanie

### Zbuduj bezpieczny obraz

```bash
cd docker
docker compose build
```

### Uruchom kontener

```bash
docker compose up -d
```

### Podstawowe testy bezpieczeństwa

```bash
# 1. Sprawdź jako jaki użytkownik działa kontener
docker exec secure-webapp whoami
# Oczekiwany wynik: appuser (NIE root!)

# 2. Sprawdź czy filesystem jest read-only
docker exec secure-webapp touch /test-file
# Oczekiwany wynik: błąd "Read-only file system"

# 3. Sprawdź capabilities kontenera
docker exec secure-webapp cat /proc/1/status | grep Cap
# Wszystkie wartości powinny być 0000000000000000

# 4. Sprawdź dostępne polecenia (brak narzędzi = dobry znak)
docker exec secure-webapp which curl wget python3 bash
# Oczekiwany wynik: nie znaleziono

# 5. Sprawdź rozmiar obrazu
docker image ls | grep webapp

# 6. Skanowanie Trivy
trivy image security-project-webapp:latest
```

### Sprawdź nagłówki HTTP

```bash
curl -I http://localhost:8080

# Powinieneś zobaczyć:
# X-Frame-Options: DENY
# X-Content-Type-Options: nosniff
# Strict-Transport-Security: ...
# Content-Security-Policy: ...
```

---

## Krok 8: Audyt docker-bench-security

```bash
cd docker-bench-security
sudo ./docker-bench-security.sh

# Wynik to lista testów z oceną:
# [PASS] - zaliczone
# [WARN] - ostrzeżenie
# [FAIL] - niezaliczone
# [INFO] - informacja
```

Sprawdź szczególnie sekcje:
- `2 - Docker daemon configuration`
- `4 - Container Images and Build File`
- `5 - Container Runtime`

---

## Porównanie: niebezpieczny vs bezpieczny obraz

| Kryterium | Dockerfile.bad | Dockerfile (dobry) |
|-----------|---------------|-------------------|
| Użytkownik | root | appuser (UID 1001) |
| Obraz bazowy | ubuntu:latest | alpine:3.19 |
| Rozmiar obrazu | ~180MB | ~20MB |
| Liczba CVE (Critical) | wiele | minimalna |
| Read-only FS | nie | tak |
| Capabilities | domyślne | zrzucone |
| Sekrety w obrazie | tak | nie |
| Health check | nie | tak |

---

## Twoje notatki

### Wyniki skanowania Trivy (niebezpieczny obraz)
```
Tutaj wklej wynik trivy image webapp-insecure
```

### Wyniki skanowania Trivy (bezpieczny obraz)
```
Tutaj wklej wynik trivy image security-project-webapp
```

### Wyniki docker-bench-security
```
Tutaj wklej podsumowanie (PASS/WARN/FAIL count)
```

### Napotkane problemy i rozwiązania
> *Opisz co nie działało i jak to naprawiłeś*

---

**Następny krok →** [03-kubernetes-security.md](03-kubernetes-security.md)
