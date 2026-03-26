# Bezpieczny kontener Docker z aplikacją webową

[![CI — Build, Scan & Validate](https://github.com/Sul3j/security-project/actions/workflows/ci.yml/badge.svg)](https://github.com/Sul3j/security-project/actions/workflows/ci.yml)
[![CD — Build & Push](https://github.com/Sul3j/security-project/actions/workflows/cd.yml/badge.svg)](https://github.com/Sul3j/security-project/actions/workflows/cd.yml)
[![Security Scan](https://github.com/Sul3j/security-project/actions/workflows/security-scan.yml/badge.svg)](https://github.com/Sul3j/security-project/actions/workflows/security-scan.yml)

> Projekt na przedmiot: Zespołowy projekt bezpiecznych systemów teleinformatycznych

## Cel projektu

Zbudowanie i przetestowanie bezpiecznego środowiska uruchomieniowego dla aplikacji webowej z wykorzystaniem Dockera i Kubernetesa, z automatyzacją przez Ansible i testami penetracyjnymi weryfikującymi skuteczność zabezpieczeń.

## Pięć warstw bezpieczeństwa

```
┌─────────────────────────────────────────────┐
│  5. CI/CD (GitHub Actions)                  │  ← automatyczna kontrola jakości
│     Trivy, Checkov, kubesec, SARIF          │
├─────────────────────────────────────────────┤
│  4. TESTY PENETRACYJNE                      │  ← weryfikacja skuteczności
│     Nikto, OWASP ZAP, Nmap, docker-bench   │
├─────────────────────────────────────────────┤
│  3. ANSIBLE (IaC / automatyzacja)           │  ← powtarzalność, audit trail
│     Host hardening, deployment, audyt       │
├─────────────────────────────────────────────┤
│  2. KUBERNETES                              │  ← orkiestracja z izolacją
│     RBAC, Network Policy, Pod Security      │
├─────────────────────────────────────────────┤
│  1. DOCKER (kontener)                       │  ← minimalna powierzchnia ataku
│     Alpine, non-root, read-only FS, caps    │
└─────────────────────────────────────────────┘
```

## Status projektu

| Komponent | Status |
|-----------|--------|
| Kontener Docker (hartowany) | Gotowy, uruchomiony na porcie 8080 |
| Kubernetes manifesty | Gotowe (namespace, RBAC, NetworkPolicy, Quota) |
| Ansible playbooki | Gotowe (6 playbooków + 3 role) |
| GitHub Actions CI/CD | Gotowe (3 workflow: ci, cd, security-scan) |
| Dokumentacja | Gotowa (7 plików docs/ + checklist + szablon raportu) |
| Testy penetracyjne | Do przeprowadzenia (narzędzia opisane w docs/04) |

## Struktura projektu

```
security-project/
├── README.md
├── .gitignore
├── docker/
│   ├── Dockerfile            ← hartowany obraz (Alpine, UID 1001, read-only)
│   ├── Dockerfile.bad        ← celowo niebezpieczny (do porównania)
│   ├── docker-compose.yml    ← read-only FS, cap_drop ALL, resource limits
│   ├── docker-compose.prod.yml ← Traefik + Let's Encrypt (VPS)
│   ├── nginx.conf            ← bezpieczna konfiguracja + nagłówki HTTP
│   ├── entrypoint.sh         ← inicjalizacja katalogów w tmpfs
│   └── html/                 ← zawartość strony
├── k8s/
│   ├── namespace.yaml        ← namespace z Pod Security Standards: restricted
│   ├── deployment.yaml       ← Security Context, non-root, read-only FS
│   ├── service.yaml          ← ClusterIP (wewnętrzna komunikacja)
│   ├── network-policy.yaml   ← default deny-all + tylko port 8080
│   ├── rbac.yaml             ← ServiceAccount bez tokena, minimalne Role
│   └── resource-quota.yaml   ← Quota + LimitRange
├── ansible/
│   ├── inventory/hosts.ini   ← cel: localhost
│   ├── group_vars/all.yml    ← zmienne projektu
│   ├── playbooks/
│   │   ├── 01-host-hardening.yml    ← sysctl, uprawnienia, baner
│   │   ├── 02-docker-hardening.yml  ← daemon.json: icc=false, no-new-priv
│   │   ├── 03-deploy-app.yml        ← build + run + auto-weryfikacja
│   │   ├── 04-deploy-kubernetes.yml ← kubectl apply w kolejności
│   │   └── 05-security-audit.yml    ← Trivy + docker-bench + Nikto
│   └── roles/
│       ├── host_hardening/
│       ├── docker_hardening/
│       └── security_audit/
├── docs/
│   ├── 01-teoria-docker-security.md
│   ├── 02-implementacja-docker.md
│   ├── 03-kubernetes-security.md
│   ├── 04-testy-penetracyjne.md
│   ├── 05-wyniki-i-wnioski.md       ← wypełnij po testach
│   ├── 06-ansible-automatyzacja.md
│   ├── 07-cicd-github-actions.md    ← GitHub Actions: CI/CD pipeline
│   └── 08-deployment-vps.md         ← wdrożenie na VPS z Traefik + SSL
├── .github/
│   └── workflows/
│       ├── ci.yml                   ← lint + build + scan + validate K8s
│       ├── cd.yml                   ← push obrazu na ghcr.io
│       └── security-scan.yml        ← tygodniowy audit CVE
└── pentest/
    ├── checklist.md                  ← odhaczaj podczas testów
    └── raport-szablon.md             ← wypełnij i oddaj jako raport
```

## Szybki start

### Uruchom kontener (Docker)
```bash
cd docker
docker compose up -d

# Weryfikacja
curl -I http://localhost:8080
docker exec secure-webapp whoami   # → appuser
```

### Wdróż w Kubernetes
```bash
minikube start
minikube image load docker-webapp:latest
kubectl apply -f k8s/
kubectl port-forward svc/webapp-service 8080:80 -n webapp-prod
```

### Automatyzacja przez Ansible (z WSL2)
```bash
pip3 install ansible
ansible-galaxy collection install ansible.posix community.docker kubernetes.core

# Zaktualizuj ścieżkę w ansible/group_vars/all.yml
# project_root: "/mnt/c/Users/Szymon Sulejczak.4-00/Documents/security-project"

# Wdróż aplikację
ansible-playbook -i ansible/inventory/hosts.ini ansible/playbooks/03-deploy-app.yml

# Uruchom audyt
ansible-playbook -i ansible/inventory/hosts.ini ansible/playbooks/05-security-audit.yml
```

## Kolejność nauki i implementacji

1. **Przeczytaj teorię** → [docs/01-teoria-docker-security.md](docs/01-teoria-docker-security.md)
2. **Zbuduj kontener** → [docs/02-implementacja-docker.md](docs/02-implementacja-docker.md)
3. **Wdróż w Kubernetes** → [docs/03-kubernetes-security.md](docs/03-kubernetes-security.md)
4. **Ansible** → [docs/06-ansible-automatyzacja.md](docs/06-ansible-automatyzacja.md)
5. **Przetestuj** → [docs/04-testy-penetracyjne.md](docs/04-testy-penetracyjne.md) + [pentest/checklist.md](pentest/checklist.md)
6. **Udokumentuj** → [docs/05-wyniki-i-wnioski.md](docs/05-wyniki-i-wnioski.md) + [pentest/raport-szablon.md](pentest/raport-szablon.md)

## Kluczowe pojęcia

| Pojęcie | Wyjaśnienie |
|---------|-------------|
| **Attack surface** | Suma wszystkich punktów wejścia do systemu |
| **Principle of least privilege** | Tylko minimalne niezbędne uprawnienia |
| **Defense in depth** | Wiele niezależnych warstw zabezpieczeń |
| **Hardening** | Utwardzanie przez usunięcie zbędnych funkcji |
| **IaC** | Infrastructure as Code — infrastruktura jako kod (Ansible) |
| **Container escape** | Atak: wyjście z izolacji kontenera na hosta |
| **CVE** | Common Vulnerabilities and Exposures — baza podatności |
