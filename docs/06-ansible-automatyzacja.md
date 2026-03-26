# Ansible: Automatyzacja i Infrastructure as Code

## Dlaczego Ansible w projekcie bezpieczeństwa?

Ansible to narzędzie do **Configuration Management** i **Infrastructure as Code (IaC)**. W kontekście bezpieczeństwa ma kilka kluczowych zalet:

| Właściwość | Znaczenie dla bezpieczeństwa |
|------------|------------------------------|
| **Idempotentność** | Możesz uruchomić playbook wielokrotnie — wynik jest zawsze taki sam. Konfiguracja nie "dryfuje" |
| **Deklaratywność** | Opisujesz *stan docelowy*, nie kroki. Łatwiej auditować |
| **Wersjonowanie** | Playbooki w git = pełna historia zmian konfiguracji |
| **Powtarzalność** | To samo środowisko na dev, staging i prod |
| **Audit trail** | Logi Ansible pokazują co było zmienione i kiedy |

### Infrastructure as Code vs ręczna konfiguracja

```
Ręczna konfiguracja:
- Ktoś wchodzi na serwer i zmienia pliki
- Brak historii zmian
- "Snowflake servers" - każdy serwer trochę inny
- Trudne do odtworzenia po awarii

Infrastructure as Code (Ansible):
- Zmiany tylko przez kod (playbooks w git)
- Każda zmiana ma commit, autora, datę
- Identyczne środowiska (dev = prod)
- Odtworzenie w minuty: ansible-playbook deploy.yml
```

---

## Instalacja Ansible (WSL2 na Windows)

**Dlaczego WSL2?** Ansible jest narzędziem Linuksowym i najlepiej działa w środowisku Linux. Na Windowsie używamy WSL2 (Windows Subsystem for Linux).

```bash
# 1. Otwórz terminal WSL2 (Ubuntu)

# 2. Zainstaluj Ansible
sudo apt update
sudo apt install -y python3-pip
pip3 install ansible

# Sprawdź instalację
ansible --version

# 3. Zainstaluj wymagane kolekcje
ansible-galaxy collection install ansible.posix
ansible-galaxy collection install community.docker
ansible-galaxy collection install kubernetes.core

# 4. Sprawdź dostępne kolekcje
ansible-galaxy collection list
```

**Ważne:** Upewnij się że projekt jest dostępny ze WSL2:
```bash
# Projekt na Windowsie jest dostępny pod:
ls /mnt/c/Users/Szymon\ Sulejczak.4-00/Documents/security-project/

# Zaktualizuj group_vars/all.yml:
# project_root: "/mnt/c/Users/Szymon Sulejczak.4-00/Documents/security-project"
```

---

## Struktura projektu Ansible

```
ansible/
├── inventory/
│   └── hosts.ini        ← kto jest targetem (localhost dev, vps prod)
├── group_vars/
│   └── all.yml          ← zmienne wspólne dla wszystkich hostów
├── playbooks/
│   ├── 01-host-hardening.yml     ← hartowanie OS hosta
│   ├── 02-docker-hardening.yml   ← konfiguracja daemon.json
│   ├── 03-deploy-app.yml         ← wdrożenie kontenera
│   ├── 04-deploy-kubernetes.yml  ← wdrożenie K8s
│   ├── 05-security-audit.yml     ← automatyczny audyt
│   └── 06-deploy-vps.yml         ← wdrożenie na VPS z SSL
└── roles/
    ├── host_hardening/    ← zadania hartowania hosta
    ├── docker_hardening/  ← zadania konfiguracji Docker
    └── security_audit/    ← zadania audytu
```

### Rola (Role) vs Playbook — różnica

- **Playbook** = recepta na cały proces (np. "wdróż aplikację")
- **Rola (Role)** = zestaw powiązanych zadań (np. "skonfiguruj nginx")

Role pozwalają na **reużycie kodu** — tę samą rolę `docker_hardening` możesz użyć w różnych playbookach lub projektach.

---

## Omówienie każdego playbooka

### 01-host-hardening.yml — Hartowanie hosta

Co robi? Aplikuje ustawienia bezpieczeństwa na poziomie systemu operacyjnego.

**Kluczowe zadania i uzasadnienie:**

```yaml
# Wyłączenie IP forwarding
net.ipv4.ip_forward = 0
```
→ Host nie jest routerem. Włączone IP forwarding pozwalałoby na przekazywanie pakietów między interfejsami sieciowymi — niepotrzebne i potencjalnie niebezpieczne.

```yaml
# ASLR - Address Space Layout Randomization
kernel.randomize_va_space = 2
```
→ Randomizacja adresów pamięci utrudnia exploitację. Bez ASLR atakujący zna dokładne adresy funkcji i może przeskoczyć do kodu wykonywalnego (return-oriented programming).

```yaml
# Ochrona pliku /etc/shadow (hasła!)
mode: '0640'
```
→ `/etc/shadow` zawiera zahashowane hasła użytkowników. Zbyt szerokie uprawnienia = każdy może pobrać plik i bruteforce'ować offline.

**Jak uruchomić:**
```bash
# Symulacja (bez zmian)
ansible-playbook -i ansible/inventory/hosts.ini \
  ansible/playbooks/01-host-hardening.yml --check

# Prawdziwe uruchomienie (wymaga sudo)
ansible-playbook -i ansible/inventory/hosts.ini \
  ansible/playbooks/01-host-hardening.yml -K
# -K = pyta o hasło sudo
```

---

### 02-docker-hardening.yml — Konfiguracja daemona Docker

Co robi? Konfiguruje `/etc/docker/daemon.json` — globalne ustawienia bezpieczeństwa dla wszystkich kontenerów.

**Kluczowe opcje:**

| Opcja | Wartość | Dlaczego |
|-------|---------|---------|
| `icc` | `false` | Brak komunikacji między kontenerami przez domyślny bridge |
| `no-new-privileges` | `true` | Żaden kontener nie może uzyskać nowych uprawnień |
| `live-restore` | `true` | Kontenery przeżywają restart daemona (dostępność) |
| `userland-proxy` | `false` | Mniejsza powierzchnia ataku, lepsza wydajność |

**icc (inter-container communication)** jest szczególnie ważne:
```
Domyślnie Docker tworzy sieć bridge gdzie WSZYSTKIE kontenery
mogą się ze sobą komunikować. To oznacza że skompromitowany
kontener może atakować inne kontenery na tym samym hoście.

icc: false = kontenery w domyślnej sieci są od siebie izolowane.
Komunikacja tylko przez jawnie zdefiniowane sieci (jak w docker-compose).
```

**Jak uruchomić:**
```bash
ansible-playbook -i ansible/inventory/hosts.ini \
  ansible/playbooks/02-docker-hardening.yml -K

# UWAGA: Restartuje daemon Docker = zatrzymuje wszystkie kontenery!
```

---

### 03-deploy-app.yml — Wdrożenie aplikacji

Co robi? Automatyzuje: zatrzymanie starego kontenera → build → uruchomienie → weryfikacja.

**Walidacje po wdrożeniu:**
1. Sprawdza czy kontener działa (`docker inspect`)
2. Weryfikuje użytkownika (`docker exec whoami`)
3. Testuje read-only filesystem (próba zapisu)
4. Sprawdza dostępność HTTP (port 8080)
5. Weryfikuje nagłówki bezpieczeństwa HTTP

To jest przykład **automated security testing w pipeline** — każde wdrożenie automatycznie weryfikuje zabezpieczenia.

```bash
ansible-playbook -i ansible/inventory/hosts.ini \
  ansible/playbooks/03-deploy-app.yml
```

---

### 04-deploy-kubernetes.yml — Wdrożenie K8s

Co robi? Aplikuje wszystkie manifesty K8s w odpowiedniej kolejności (kolejność ma znaczenie!).

**Dlaczego kolejność jest ważna:**
```
1. Namespace    → musi istnieć zanim cokolwiek do niego wdrożysz
2. RBAC         → ServiceAccount musi być przed Deploymentem
3. Quota        → Quotas blokują pody bez limitów (deadlock!)
4. Deployment   → Teraz możemy wdrożyć aplikację
5. Service      → Eksponowanie aplikacji
6. NetworkPolicy → Na końcu, żeby health checki działały podczas rollout
```

```bash
# Wymagane: uruchomiony klaster K8s
minikube start

ansible-playbook -i ansible/inventory/hosts.ini \
  ansible/playbooks/04-deploy-kubernetes.yml
```

---

### 05-security-audit.yml — Automatyczny audyt

Co robi? Orchestruje uruchomienie skanerów i zbiera wyniki do `pentest/`.

**Uruchamia:**
- **Trivy** → skanuje obraz pod kątem CVE (Critical + High)
- **docker-bench-security** → audyt wg CIS Docker Benchmark
- **Nikto** → skanuje aplikację webową

Wyniki zapisuje do plików, generuje podsumowanie:

```bash
ansible-playbook -i ansible/inventory/hosts.ini \
  ansible/playbooks/05-security-audit.yml

# Sprawdź wyniki:
ls pentest/
cat pentest/audit-index.md
```

---

## Przydatne flagi Ansible

```bash
# Symulacja bez zmian (zawsze zrób to najpierw!)
ansible-playbook playbook.yml --check

# Verbose - więcej szczegółów
ansible-playbook playbook.yml -v     # poziom 1
ansible-playbook playbook.yml -vvv   # poziom 3 (debug)

# Uruchom tylko wybrane tagi
ansible-playbook playbook.yml --tags "sysctl"

# Pomiń wybrane tagi
ansible-playbook playbook.yml --skip-tags "services"

# Hasło sudo interaktywnie
ansible-playbook playbook.yml -K

# Sprawdź składnię bez uruchamiania
ansible-playbook playbook.yml --syntax-check

# Wylistuj zadania bez uruchamiania
ansible-playbook playbook.yml --list-tasks
```

---

## Twoje notatki

### Instalacja
> *Opisz jak przebiegła instalacja Ansible w WSL2. Jakie błędy napotkałeś?*

### Uruchomienie playbooków
> *Które playbooki uruchomiłeś? Co zmieniły w systemie?*

### Wyniki audytu (05-security-audit.yml)
> *Wklej podsumowanie z uruchomienia playbooka audytu*

### Co Cię zaskoczyło w Ansible?
> *Np. co znaczy idempotentność w praktyce? Uruchom ten sam playbook dwa razy i opisz różnicę*

---

### 06-deploy-vps.yml — Wdrożenie na VPS

Pełna automatyzacja wdrożenia na świeży serwer (Ubuntu/Debian):
- Instalacja Docker Engine
- Konfiguracja firewall (UFW: 22/80/443)
- Klonowanie repozytorium do `/opt/security-project`
- Uruchomienie stacku produkcyjnego (Traefik + webapp)
- Weryfikacja odpowiedzi HTTPS

```bash
ansible-playbook -i ansible/inventory/hosts.ini \
  ansible/playbooks/06-deploy-vps.yml \
  -e "acme_email=twoj@email.com" \
  --ask-become-pass
```

Przed uruchomieniem uzupełnij IP serwera w `ansible/inventory/hosts.ini`:

```ini
[vps]
secure-box.szymonsulejczak.pl ansible_host=<IP_SERWERA> ansible_user=ubuntu
```

---

**Poprzedni krok ←** [04-testy-penetracyjne.md](04-testy-penetracyjne.md)
**Wyniki →** [05-wyniki-i-wnioski.md](05-wyniki-i-wnioski.md)
