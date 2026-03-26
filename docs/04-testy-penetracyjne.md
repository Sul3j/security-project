# Testy penetracyjne: Weryfikacja zabezpieczeń

## Cel i metodologia

Testy penetracyjne (pentest) służą do **weryfikacji skuteczności zabezpieczeń** przez symulowanie rzeczywistego ataku. W tym projekcie testujesz swój własny system — to tzw. **white-box testing** (znasz architekturę).

### Metodologia PTES (Penetration Testing Execution Standard)

```
1. Pre-engagement    → Określenie zakresu (co testujemy)
2. Intelligence Gathering → Zbieranie informacji
3. Threat Modeling   → Identyfikacja zagrożeń
4. Vulnerability Analysis → Analiza podatności
5. Exploitation      → Próba wykorzystania
6. Post Exploitation → Co możemy zrobić po wejściu
7. Reporting         → Dokumentacja wyników
```

### Zakres testów w tym projekcie

| Cel | Techniki |
|-----|---------|
| Kontener Docker | Container escape, privilege escalation |
| Aplikacja webowa | Skanowanie, OWASP Top 10 |
| Konfiguracja | docker-bench, kube-bench |
| Sieć | Port scan, skanowanie serwisów |

> **Ważne:** Testujesz TYLKO swoje środowisko. Nigdy nie testuj systemów bez pisemnej zgody właściciela.

---

## Faza 1: Reconnaissance (Zbieranie informacji)

### 1.1 Identyfikacja uruchomionych kontenerów

```bash
# Sprawdź jakie kontenery są uruchomione
docker ps

# Sprawdź szczegóły kontenera (metadane, zmienne środowiskowe, montowania)
docker inspect secure-webapp

# Szukaj potencjalnie wrażliwych informacji w inspect
docker inspect secure-webapp | grep -i "env\|secret\|pass\|key\|token"
```

### 1.2 Skanowanie portów — Nmap

```bash
# Zainstaluj Nmap (Kali Linux, lub WSL)
sudo apt install nmap

# Podstawowe skanowanie hosta
nmap -sV localhost

# Skanowanie z detekcją usług i skryptami
nmap -sV -sC -p 8080 localhost

# Agresywne skanowanie (generuje dużo ruchu - tylko na własnym hoście!)
nmap -A -p 8080 localhost
```

**Co sprawdzić w wynikach:**
- Czy port 8080 jest otwarty? (powinien być)
- Czy Nmap wykrył wersję Nginx? (czy `server_tokens off` działa?)
- Czy są otwarte inne porty? (powinny nie być)

### 1.3 Fingerprinting aplikacji webowej

```bash
# Sprawdź nagłówki HTTP
curl -I http://localhost:8080

# Sprawdź nagłówki bezpieczeństwa
curl -I http://localhost:8080 | grep -E "X-Frame|X-Content|Strict|CSP|Content-Security"

# Sprawdź czy serwer ujawnia wersję
curl -I http://localhost:8080 | grep Server
# Dobry wynik: "Server: nginx" (bez wersji)
# Zły wynik: "Server: nginx/1.25.3"
```

---

## Faza 2: Skanowanie podatności

### 2.1 Nikto — skaner webowy

```bash
# Instalacja
sudo apt install nikto

# Skanowanie aplikacji
nikto -h http://localhost:8080

# Skanowanie z dodatkowymi testami
nikto -h http://localhost:8080 -C all
```

**Co wykrywa Nikto:**
- Brakujące nagłówki bezpieczeństwa
- Dostępne pliki konfiguracyjne (.git, .env)
- Stare i podatne wersje oprogramowania
- Typowe błędy konfiguracji

### 2.2 OWASP ZAP — automatyczny skaner

OWASP ZAP (Zed Attack Proxy) to kompleksowe narzędzie do testów bezpieczeństwa aplikacji webowych.

```bash
# Instalacja (Linux/WSL)
sudo apt install zaproxy

# Lub Docker:
docker pull ghcr.io/zaproxy/zaproxy:stable

# Baseline scan (pasywny, nie atakuje)
docker run -t ghcr.io/zaproxy/zaproxy:stable zap-baseline.py \
  -t http://host.docker.internal:8080 \
  -r zap-report.html

# Full scan (aktywny - testuje podatności)
docker run -t ghcr.io/zaproxy/zaproxy:stable zap-full-scan.py \
  -t http://host.docker.internal:8080 \
  -r zap-full-report.html
```

**Raport ZAP zawiera:**
- Risk level (High/Medium/Low/Informational)
- Opis podatności
- Rozwiązanie
- Referencje (CWE, CVE)

---

## Faza 3: Testy bezpieczeństwa kontenera

### 3.1 Test: Czy kontener działa jako root?

```bash
# Sprawdź użytkownika wewnątrz kontenera
docker exec secure-webapp id
# Oczekiwany wynik: uid=1001(appuser) gid=1001(appgroup)
# Zły wynik: uid=0(root)

# Sprawdź UID procesu nginx z perspektywy hosta
docker top secure-webapp
# W kolumnie UID powinno być 1001, nie 0
```

### 3.2 Test: Read-only filesystem

```bash
# Próba zapisu w różne miejsca
docker exec secure-webapp touch /pwned.txt
docker exec secure-webapp touch /etc/passwd
docker exec secure-webapp touch /usr/bin/malware
# Wszystkie powinny zwrócić: "Read-only file system"

# Sprawdź /tmp (powinien być zapisywalny)
docker exec secure-webapp touch /tmp/test.txt
docker exec secure-webapp ls /tmp/
```

### 3.3 Test: Eskalacja uprawnień

```bash
# Próba stania się rootem (sudo)
docker exec secure-webapp sudo whoami
# Oczekiwany wynik: "sudo: command not found" lub "permission denied"

# Próba przez su
docker exec secure-webapp su -
# Oczekiwany wynik: "su: command not found"

# Sprawdź dostępne SUID bity (pliki które działają jako root)
docker exec secure-webapp find / -perm -4000 2>/dev/null
# Minimalna lista (najlepiej pusta lub tylko niezbędne)
```

### 3.4 Test: Capabilities

```bash
# Sprawdź capabilities procesu
docker exec secure-webapp cat /proc/1/status | grep -E "^Cap"

# Wynik powinien wyglądać tak (wszystkie zera = brak capabilities):
# CapInh: 0000000000000000
# CapPrm: 0000000000000000
# CapEff: 0000000000000000
# CapBnd: 0000000000000000
# CapAmb: 0000000000000000

# Dekodowanie wartości (jeśli nie zero)
capsh --decode=<wartość_hex>
```

### 3.5 Test: Dostęp do zasobów hosta

```bash
# Sprawdź czy zamontowane są wrażliwe zasoby hosta
docker inspect secure-webapp | grep -A5 "Mounts"
# Nie powinno być: /var/run/docker.sock, /etc, /proc, /sys

# Sprawdź czy kontener widzi procesy hosta
docker exec secure-webapp ps aux
# Powinien widzieć TYLKO własne procesy

# Sprawdź interfejsy sieciowe
docker exec secure-webapp ip addr
# Powinien widzieć tylko eth0 i lo (nie interfejsy hosta)
```

### 3.6 Test: Docker socket

```bash
# Sprawdź czy Docker socket nie jest zamontowany
docker exec secure-webapp ls -la /var/run/docker.sock
# Oczekiwany wynik: "No such file or directory"

# Dlaczego to krytyczne?
# Jeśli socket jest dostępny, możesz zrobić:
# docker exec secure-webapp docker run -v /:/host ubuntu chroot /host
# = pełny dostęp do systemu hosta!
```

---

## Faza 4: Test symulacji Container Escape

Ten test weryfikuje czy zabezpieczenia faktycznie blokują ucieczkę z kontenera.

### 4.1 Symulacja: privileged container escape

```bash
# NAJPIERW: uruchom NIEBEZPIECZNY kontener (do testu!)
docker run -d --name test-escape --privileged nginx

# Wejdź do kontenera i próbuj ucieczki
docker exec -it test-escape bash

# Wewnątrz uprzywilejowanego kontenera:
# (NIE rób tego na systemie produkcyjnym!)
fdisk -l    # widzi dyski hosta!
mkdir /host-root
mount /dev/sda1 /host-root  # montuje dysk hosta!
ls /host-root/etc/passwd    # dostęp do plików hosta!

# Wyjdź i usuń testowy kontener
exit
docker stop test-escape && docker rm test-escape
```

```bash
# TERAZ: spróbuj tego samego na BEZPIECZNYM kontenerze
docker exec -it secure-webapp sh

# Wewnątrz:
fdisk -l    # powinno: "Permission denied"
mount       # powinno: "Permission denied" lub brak polecenia

exit
```

**Różnica:** Uprzywilejowany kontener to praktycznie root na hoście. Hartowany kontener blokuje te operacje.

### 4.2 CVE-2019-5736 (runc vulnerability) — koncept

To jest historyczna podatność (już załatana) pozwalająca na container escape przez nadpisanie binarnego runc. Warto wiedzieć że takie podatności istnieją — dlatego:
- Regularnie aktualizuj Docker Engine
- Skanuj obrazy pod kątem CVE
- Używaj seccomp do blokowania syscalli

---

## Faza 5: Testy sieciowe w Kubernetes

### 5.1 Test Network Policy

```bash
# Uruchom testowy pod w domyślnym namespace
kubectl run attacker --image=alpine -n default -it --rm -- sh

# Wewnątrz poda-atakującego, spróbuj:
wget -q --timeout=5 http://webapp-service.webapp-prod/ -O -
# Oczekiwany wynik: timeout (Network Policy blokuje)

# Wyjdź
exit
```

```bash
# Dla porównania - test z dozwolonego namespace
kubectl run allowed-client --image=alpine -n webapp-prod -it --rm -- sh
# Wewnątrz:
wget -q http://webapp-service/ -O -
# Oczekiwany wynik: HTML strony
exit
```

### 5.2 Test RBAC — próba nieuprawnionego dostępu

```bash
# Spróbuj dostępu do API bez uprawnień
kubectl run unauth-pod --image=alpine -n webapp-prod -it --rm -- sh

# Wewnątrz poda:
# Token ServiceAccount jest automountowany domyślnie
# Sprawdź czy jest (nie powinien być jeśli automountServiceAccountToken: false)
ls /var/run/secrets/kubernetes.io/serviceaccount/

# Jeśli jest token, spróbuj zapytać API
TOKEN=$(cat /var/run/secrets/kubernetes.io/serviceaccount/token)
curl -H "Authorization: Bearer $TOKEN" \
  https://kubernetes.default.svc/api/v1/namespaces/kube-system/pods \
  --cacert /var/run/secrets/kubernetes.io/serviceaccount/ca.crt
# Oczekiwany wynik: "Forbidden" (403)

exit
```

---

## Faza 6: Testowanie nagłówków HTTP

### Securityheaders.com checklist (ręcznie)

```bash
# Sprawdź wszystkie nagłówki bezpieczeństwa
curl -I http://localhost:8080 2>/dev/null | sort

# Oczekiwane nagłówki:
# Content-Security-Policy: ...
# Permissions-Policy: ...
# Referrer-Policy: ...
# Strict-Transport-Security: ...
# X-Content-Type-Options: nosniff
# X-Frame-Options: DENY
```

### Testowanie Content Security Policy

```bash
# Sprawdź czy CSP blokuje inline scripts
# W przeglądarce otwórz http://localhost:8080
# Otwórz DevTools (F12) → Console
# Spróbuj wykonać:
# eval('alert("XSS")')
# Powinno być zablokowane przez CSP
```

---

## Faza 7: Automatyczne testy bezpieczeństwa

### docker-bench-security (pełny audyt)

```bash
cd docker-bench-security

# Uruchom audyt (wymaga sudo na Linuksie)
sudo sh docker-bench-security.sh 2>/dev/null | tee docker-bench-results.txt

# Podsumowanie
grep -E "\[PASS\]|\[WARN\]|\[FAIL\]" docker-bench-results.txt | \
  sort | uniq -c | sort -rn
```

### Trivy — kompleksowe skanowanie

```bash
# Skanowanie obrazu
trivy image security-project-webapp:latest --format table

# Skanowanie konfiguracji Docker
trivy config docker/

# Skanowanie manifestów Kubernetes
trivy config k8s/

# Skanowanie pod kątem secretów
trivy fs . --scanners secret
```

---

## Dokumentacja wyników

### Szablon dla każdej znalezionej podatności

```
PODATNOŚĆ: [nazwa]
─────────────────────────────────────────
Severity:    [ ] Critical  [ ] High  [ ] Medium  [ ] Low
CVSS Score:  ___
CVE:         CVE-XXXX-XXXXX (jeśli dotyczy)

Opis:
[Co to jest i dlaczego jest problemem]

Środowisko:
[Gdzie znaleziono: kontener, K8s, aplikacja]

Reprodukcja:
1. [krok]
2. [krok]
3. [efekt]

Ryzyko:
[Co może zrobić atakujący wykorzystując tę podatność]

Rekomendacja:
[Jak naprawić]

Status:
[ ] Znaleziona  [ ] Raportowana  [ ] Naprawiona  [ ] Zaakceptowane ryzyko
```

---

## Twoje wyniki testów

### Wyniki testów kontenera

| Test | Wynik | Uwagi |
|------|-------|-------|
| Uruchomiony jako non-root | ✓ / ✗ | |
| Read-only filesystem | ✓ / ✗ | |
| Brak Docker socket | ✓ / ✗ | |
| Capabilities zrzucone | ✓ / ✗ | |
| Brak narzędzi (bash, curl) | ✓ / ✗ | |
| Prawidłowe nagłówki HTTP | ✓ / ✗ | |

### Wyniki Nikto
```
Tutaj wklej podsumowanie wyników Nikto
```

### Wyniki OWASP ZAP
```
Tutaj wklej znalezione podatności (High/Medium)
```

### Wyniki Trivy (obraz)
```
CRITICAL: X
HIGH: X
MEDIUM: X
```

### Podsumowanie znalezionych podatności

| # | Podatność | Severity | Status |
|---|-----------|----------|--------|
| 1 | | | |
| 2 | | | |

---

**Następny krok →** [05-wyniki-i-wnioski.md](05-wyniki-i-wnioski.md)
