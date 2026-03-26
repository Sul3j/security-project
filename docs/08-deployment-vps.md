# 08 — Wdrożenie na VPS (secure-box.szymonsulejczak.pl)

## Architektura produkcyjna

W środowisku deweloperskim nginx nasłuchuje na porcie 8080. Na produkcji dodajemy **Traefik** jako reverse proxy, który:
- nasłuchuje na portach **80** i **443**
- automatycznie pobiera certyfikat SSL od **Let's Encrypt**
- przekierowuje cały ruch HTTP → HTTPS
- przekazuje ruch do kontenera aplikacji po sieci wewnętrznej (port 8080)

Kontener aplikacji **nie ma wystawionych portów na zewnątrz** — komunikuje się z Traefik wyłącznie przez prywatną sieć Docker.

```
Internet
    │
    ▼
[ Port 80/443 ]
    │
[ Traefik ] ─── Let's Encrypt (TLS)
    │
    │ sieć wewnętrzna Docker
    ▼
[ secure-webapp:8080 ]
    │
[ nginx → /usr/share/nginx/html ]
```

---

## Wymagania przed wdrożeniem

### 1. DNS

W panelu domeny dodaj rekord A:

```
secure-box.szymonsulejczak.pl  →  <IP serwera VPS>
```

Propagacja DNS może zająć do 24h. Sprawdź:

```bash
dig secure-box.szymonsulejczak.pl +short
```

### 2. Serwer

- Ubuntu 22.04 LTS (lub Debian 12)
- Minimum: 1 vCPU, 512 MB RAM, 10 GB dysk
- Otwarty SSH (port 22), HTTP (80), HTTPS (443)

### 3. Dostęp SSH

```bash
ssh-copy-id ubuntu@<IP_SERWERA>
```

---

## Opcja A — Ansible (zalecana)

### Krok 1 — Uzupełnij inventory

Otwórz `ansible/inventory/hosts.ini` i odkomentuj linię z VPS:

```ini
[vps]
secure-box.szymonsulejczak.pl ansible_host=<IP_SERWERA> ansible_user=ubuntu
```

### Krok 2 — Uruchom playbook

```bash
ansible-playbook -i ansible/inventory/hosts.ini \
  ansible/playbooks/06-deploy-vps.yml \
  -e "acme_email=twoj@email.com" \
  --ask-become-pass
```

Playbook wykona automatycznie:
- Instalację Docker Engine na serwerze
- Konfigurację firewall (UFW: 22/80/443)
- Sklonowanie repozytorium do `/opt/security-project`
- Uruchomienie stacku produkcyjnego (Traefik + webapp)
- Weryfikację odpowiedzi HTTPS

---

## Opcja B — Ręcznie

### Krok 1 — Przygotowanie serwera

```bash
# Instalacja Docker
curl -fsSL https://get.docker.com | sh

# Firewall
ufw allow 22/tcp
ufw allow 80/tcp
ufw allow 443/tcp
ufw enable
```

### Krok 2 — Klonowanie repozytorium

```bash
git clone https://github.com/Sul3j/security-project.git /opt/security-project
cd /opt/security-project
```

### Krok 3 — Plik .env

```bash
echo "ACME_EMAIL=twoj@email.com" > .env
```

### Krok 4 — Uruchomienie

```bash
docker compose -f docker/docker-compose.prod.yml up -d
```

---

## Weryfikacja po wdrożeniu

```bash
# Status kontenerów
docker compose -f docker/docker-compose.prod.yml ps

# Logi Traefik (obserwuj pobieranie certyfikatu)
docker logs traefik -f

# Test HTTPS
curl -I https://secure-box.szymonsulejczak.pl

# Sprawdź certyfikat
echo | openssl s_client -connect secure-box.szymonsulejczak.pl:443 2>/dev/null \
  | openssl x509 -noout -dates -issuer
```

Prawidłowe wyjście `curl -I`:

```
HTTP/2 200
x-frame-options: DENY
x-content-type-options: nosniff
strict-transport-security: max-age=31536000; includeSubDomains
content-security-policy: default-src 'self'; ...
```

---

## Aktualizacja aplikacji

Po każdym push na `main` GitHub Actions buduje nowy obraz. Aby wdrożyć go na VPS:

```bash
cd /opt/security-project
docker compose -f docker/docker-compose.prod.yml pull
docker compose -f docker/docker-compose.prod.yml up -d
```

Lub przez Ansible:

```bash
ansible-playbook -i ansible/inventory/hosts.ini \
  ansible/playbooks/06-deploy-vps.yml \
  -e "acme_email=twoj@email.com"
```

---

## Certyfikaty Let's Encrypt

Traefik przechowuje certyfikaty w wolumenie Docker `traefik-acme`. Certyfikat jest ważny **90 dni** — Traefik odnawia go automatycznie.

Ograniczenia Let's Encrypt:
- Max **5 certyfikatów** na domenę na tydzień
- Przed wdrożeniem upewnij się, że DNS wskazuje na serwer (inaczej weryfikacja się nie powiedzie)

Lokalizacja certyfikatów:

```bash
docker volume inspect security-project_traefik-acme
```

---

## Bezpieczeństwo Traefik

Traefik wymaga dostępu do **Docker socket** (`/var/run/docker.sock`). Jest to standardowy kompromis — socket jest mountowany jako **read-only** i tylko Traefik ma do niego dostęp.

```yaml
volumes:
  - /var/run/docker.sock:/var/run/docker.sock:ro
```

Panel administracyjny Traefik (`api.insecure`) jest **wyłączony** w konfiguracji produkcyjnej.

---

## Podsumowanie

| Element | Wartość |
|---------|---------|
| URL | `https://secure-box.szymonsulejczak.pl` |
| SSL | Let's Encrypt (auto-renewal) |
| Reverse proxy | Traefik v3 |
| Obraz | `ghcr.io/sul3j/security-project:latest` |
| Deploy | Ansible lub ręcznie |
| Aktualizacja | `docker compose pull && up -d` |
