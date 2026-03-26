# Teoria: Bezpieczeństwo kontenerów Docker

## 1. Jak działa izolacja w Dockerze?

Docker **nie jest wirtualizacją** — kontenery współdzielą jądro systemu operacyjnego hosta. Izolacja opiera się na dwóch mechanizmach Linuksa:

### Linux Namespaces
Namespaces tworzą "bańki" izolacji dla różnych zasobów systemowych:

| Namespace | Co izoluje |
|-----------|-----------|
| `pid` | Procesy (kontener widzi tylko własne) |
| `net` | Interfejsy sieciowe, tablice routingu |
| `mnt` | System plików (punkty montowania) |
| `uts` | Nazwa hosta i domeny |
| `user` | UIDs i GIDs (mapowanie użytkowników) |
| `ipc` | Pamięć współdzielona, semafory |

### Control Groups (cgroups)
Cgroups **limitują zasoby** — bez nich kontener może zjeść całą pamięć/CPU hosta:
- Limit CPU
- Limit RAM
- Limit I/O dysku
- Limit połączeń sieciowych

### Dlaczego to ważne dla bezpieczeństwa?
Jeśli atakujący przełamie izolację namespace (tzw. **container escape**), ma dostęp do hosta. Dlatego minimalizujemy uprawnienia kontenera.

---

## 2. Zagrożenia specyficzne dla kontenerów

### 2.1 Ucieczka z kontenera (Container Escape)
Najpoważniejsze zagrożenie. Możliwe gdy:
- Kontener działa jako `root` z mapowaniem na root hosta
- Zamontowany jest `/var/run/docker.sock` (gniazdo Docker API)
- Kontener ma flagę `--privileged`
- Używane są niebezpieczne capabilities (np. `CAP_SYS_ADMIN`)

**Przykład ataku:** Jeśli w kontenerze jest dostęp do Docker socket, atakujący może uruchomić nowy kontener z zamontowanym rootfs hosta i stać się rootem na hoście.

### 2.2 Podatności w obrazie bazowym
Każdy layer w obrazie Docker może zawierać podatności (CVE). Obraz `ubuntu:latest` zawiera setki pakietów — większość zbędnych.

**Zasada:** Im mniejszy obraz, tym mniejsza powierzchnia ataku.

### 2.3 Sekrety w obrazie
Deweloperzy często przypadkowo zapisują w obrazie:
- Klucze API
- Hasła do bazy danych
- Certyfikaty prywatne

Nawet jeśli `RUN rm secret.txt` — w poprzednim layerze plik nadal istnieje i można go wyciągnąć przez `docker save`.

### 2.4 Atak na rejestr obrazów
Podmiana obrazu w rejestrze (supply chain attack). Rozwiązanie: weryfikacja podpisów obrazów (Docker Content Trust / Cosign).

---

## 3. Model zagrożeń dla projektu

```
Internet
    │
    ▼
[Load Balancer / Ingress]
    │
    ▼
[Kontener: Nginx + App]  ←── cel ataku
    │
    ▼
[Host Docker / Node K8s]  ←── eskalacja uprawnień
    │
    ▼
[Klaster / Sieć wewnętrzna]
```

**Pytania, które zadaje pentester:**
1. Czy mogę wykonać kod w kontenerze? (RCE w aplikacji webowej)
2. Czy mogę wyjść z kontenera? (container escape)
3. Czy mogę poruszyć się po sieci wewnętrznej? (lateral movement)
4. Czy mogę skalować uprawnienia? (privilege escalation)

---

## 4. Fundamenty hartowania kontenera

### Zasada 1: Minimalne uprawnienia (Least Privilege)

```
# ŹLE - kontener jako root
FROM ubuntu
RUN apt-get install nginx
CMD ["nginx"]

# DOBRZE - dedykowany użytkownik bez uprawnień
FROM ubuntu
RUN useradd -r -u 1001 appuser
USER appuser
CMD ["nginx"]
```

Dlaczego to ważne? Root w kontenerze to zazwyczaj root na hoście (jeśli nie ma user namespace remapping).

### Zasada 2: Minimalna powierzchnia ataku

```
# ŹLE - pełny system operacyjny
FROM ubuntu:22.04

# LEPIEJ - minimalny obraz
FROM alpine:3.19

# NAJLEPIEJ - brak powłoki, brak narzędzi
FROM gcr.io/distroless/static-debian12
```

Obraz `distroless` nie zawiera bash, sh, apt, curl — atakujący po RCE nie ma czym działać.

### Zasada 3: Niezmienność (Immutability)

Kontener produkcyjny nie powinien móc modyfikować własnego systemu plików:

```yaml
# docker-compose - read-only filesystem
security_opt:
  - no-new-privileges:true
read_only: true
tmpfs:
  - /tmp          # tylko /tmp jako zapisywalny
  - /var/run
```

### Zasada 4: Capabilities Linuksa

Zamiast "root albo nie-root", Linux ma ~40 capabilities. Docker domyślnie daje za dużo:

```
Domyślne capabilities Dockera (za dużo!):
CAP_CHOWN, CAP_DAC_OVERRIDE, CAP_FSETID, CAP_FOWNER,
CAP_NET_RAW, CAP_SETGID, CAP_SETUID, CAP_SETFCAP,
CAP_NET_BIND_SERVICE, CAP_SYS_CHROOT, CAP_KILL, CAP_AUDIT_WRITE
```

Hartowany kontener: zrzuć wszystkie, dodaj tylko potrzebne:

```yaml
cap_drop:
  - ALL
cap_add:
  - NET_BIND_SERVICE  # tylko jeśli port < 1024
```

---

## 5. Seccomp i AppArmor

### Seccomp (Secure Computing Mode)
Filtruje wywołania systemowe (syscalls). Docker ma domyślny profil blokujący ~44 syscalle, ale można zaostrzyć.

Przykładowe niebezpieczne syscalle, które warto zablokować:
- `ptrace` — debugowanie/wstrzykiwanie kodu
- `mount` — montowanie systemów plików
- `reboot` — restart hosta
- `kexec_load` — ładowanie nowego jądra

### AppArmor
System kontroli dostępu oparty na politykach (MAC - Mandatory Access Control). Docker ma wbudowany profil `docker-default`, który można rozszerzyć.

---

## 6. Skanowanie podatności

Przed wdrożeniem każdy obraz należy przeskanować:

```bash
# Trivy - najpopularniejszy skaner
trivy image nginx:latest

# Docker Scout (wbudowany w Docker Desktop)
docker scout cves nginx:latest

# Grype
grype nginx:latest
```

Wynik pokazuje CVE z oceną CVSS (0-10):
- **Critical (9-10):** natychmiastowa naprawa
- **High (7-8.9):** naprawa w ciągu tygodnia
- **Medium (4-6.9):** naprawa w planowym cyklu
- **Low (0-3.9):** monitorowanie

---

## Twoje notatki

> *Uzupełnij po przeczytaniu:*
> - Co najbardziej Cię zaskoczyło w modelu bezpieczeństwa Dockera?
> - Jakie zagrożenia uważasz za najpoważniejsze dla Twojego projektu?
> - Które mechanizmy zamierzasz zastosować?

---

**Następny krok →** [02-implementacja-docker.md](02-implementacja-docker.md)
