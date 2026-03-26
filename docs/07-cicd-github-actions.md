# 07 — CI/CD z GitHub Actions

## Czym jest CI/CD?

**CI (Continuous Integration)** — każdy commit automatycznie uruchamia testy, linting i skanowanie bezpieczeństwa. Błędy wyłapywane są zanim kod trafi do głównej gałęzi.

**CD (Continuous Deployment)** — jeśli CI przejdzie, obraz Docker jest automatycznie budowany i publikowany do rejestru. Nikt nie musi nic robić ręcznie.

W tym projekcie GitHub Actions pełni rolę **bramki bezpieczeństwa** — kod nie może trafić do produkcji bez przejścia przez 4 niezależne kontrole.

---

## Architektura pipeline'u

```
Push / PR
    │
    ▼
┌─────────────────────────────────────┐
│  JOB 1: lint                        │
│  • hadolint (Dockerfile)            │
│  • ansible-lint (playbooki)         │
│  • nginx -t (nginx.conf)            │
└──────────────┬──────────────────────┘
               │ (parallel, depends on lint)
       ┌───────┼───────────┐
       ▼       ▼           ▼
  build-    validate-   iac-scan
  and-scan    k8s
  (Trivy)  (kubesec)   (Checkov)
       └───────┴───────────┘
               │ (wszystkie muszą przejść)
               ▼
          CD: push na ghcr.io
```

Jobs `build-and-scan`, `validate-k8s` i `iac-scan` działają **równolegle** — skraca to czas wykonania pipeline'u.

---

## Plik: ci.yml

### Job 1 — lint

**Hadolint** sprawdza `docker/Dockerfile` pod kątem:
- Użycia konkretnych tagów obrazów (nie `latest`)
- `--no-cache` przy `apk add`
- Kolejności komend (zmienianie `USER` na końcu)
- Best practices (np. łączenie `RUN` w jeden layer)

**Ansible-lint** sprawdza playbooki pod kątem:
- Używania modułów zamiast `shell`/`command`
- Idempotentności zadań
- Stylu (YAML formatting)

**nginx -t** uruchamia oficjalny obraz nginx i waliduje składnię konfiguracji:

```bash
docker run --rm \
  -v "$WORKSPACE/docker/nginx.conf:/etc/nginx/nginx.conf:ro" \
  nginx:alpine nginx -t
```

### Job 2 — build-and-scan

**Docker Buildx** z cache GHA (GitHub Actions) — kolejne buildy są szybsze dzięki cache warstw.

**Trivy** skanuje obraz pod kątem CVE (Common Vulnerabilities and Exposures):

```yaml
- name: Scan image (Trivy)
  uses: aquasecurity/trivy-action@master
  with:
    image-ref: security-project-webapp:ci
    format: sarif
    severity: CRITICAL,HIGH
    exit-code: "1"         # fail pipeline na CRITICAL
    ignore-unfixed: true   # pomiń CVE bez dostępnego patcha
```

Format **SARIF** (Static Analysis Results Interchange Format) jest uploadowany do zakładki **Security → Code scanning alerts** na GitHubie — wyniki są widoczne bezpośrednio w PR.

**Weryfikacja runtime** — kontener jest uruchamiany i sprawdzany:

```bash
# Czy użytkownik to appuser?
USER=$(docker exec test-webapp whoami)
test "$USER" = "appuser" || exit 1

# Czy nagłówki HTTP są obecne?
curl -si http://localhost:8080 | grep -q "X-Frame-Options"
```

### Job 3 — validate-k8s

**kubectl dry-run** — sprawdza czy manifesty są poprawne bez kontaktu z klastrem:

```bash
kubectl apply --dry-run=client -f k8s/deployment.yaml
```

**kubesec** analizuje deployment pod kątem security score. Sprawdza m.in.:
- Czy `securityContext.runAsNonRoot: true`
- Czy `readOnlyRootFilesystem: true`
- Czy `allowPrivilegeEscalation: false`
- Czy `capabilities.drop: [ALL]`

Każda z tych kontrolek dodaje punkty. Niska ocena = słabe zabezpieczenia.

### Job 4 — iac-scan (Checkov)

**Checkov** skanuje pliki konfiguracyjne pod kątem błędnych ustawień. Wspiera frameworki: `dockerfile`, `kubernetes`, `ansible`.

Przykładowe checks:
- `CKV_DOCKER_3` — Dockerfile musi zawierać `HEALTHCHECK`
- `CKV_K8S_8` — liveness probe musi być skonfigurowany
- `CKV_K8S_28` — `allowPrivilegeEscalation: false`
- `CKV_ANSIBLE_1` — nie używaj `become: yes` bez potrzeby

Ustawienie `soft_fail: true` oznacza, że Checkov nie blokuje pipeline — tylko raportuje wyniki do GitHub Security.

---

## Plik: cd.yml

### Jak działa publikacja obrazu?

```yaml
on:
  push:
    branches: ["main"]
```

CD uruchamia się **tylko na main** — nie na feature branchach ani PR.

### Tagi obrazu

```yaml
- name: Extract metadata
  uses: docker/metadata-action@v5
  with:
    images: ghcr.io/sul3j/security-project
    tags: |
      type=raw,value=latest
      type=sha,prefix=sha-,format=short
```

Generowane tagi:
- `latest` — zawsze wskazuje na ostatni build
- `sha-a1b2c3d` — konkretny commit, pozwala wróćić do poprzedniej wersji

### Login do ghcr.io

```yaml
- name: Log in to ghcr.io
  uses: docker/login-action@v3
  with:
    registry: ghcr.io
    username: ${{ github.actor }}
    password: ${{ secrets.GITHUB_TOKEN }}
```

`GITHUB_TOKEN` jest **automatycznie dostępny** w każdym repozytorium — nie trzeba konfigurować żadnych sekretów. Token ma uprawnienia `packages: write`, które są ustawione w sekcji `permissions` workflow.

### Jak pobrać opublikowany obraz?

```bash
docker pull ghcr.io/sul3j/security-project:latest
```

Lub konkretny commit:

```bash
docker pull ghcr.io/sul3j/security-project:sha-a1b2c3d
```

---

## Plik: security-scan.yml

### Cykliczny audit

```yaml
on:
  schedule:
    - cron: '0 6 * * 1'   # Poniedziałek, 6:00 UTC
  workflow_dispatch:        # Ręczne uruchomienie
```

Skan tygodniowy jest ważny, bo **nowe CVE są odkrywane codziennie**. Obraz zbudowany tydzień temu mógł być bezpieczny, ale dzisiaj może zawierać znane podatności.

Różnica od CI:
- Skanuje **opublikowany obraz z ghcr.io** (nie zbudowany lokalnie)
- Sprawdza **wszystkie severity** (nie tylko CRITICAL/HIGH)
- Nie blokuje pipeline (`exit-code: "0"`)
- Zapisuje raport jako **artifact** do ręcznego przeglądu

### Skan filesystem

Drugi job skanuje kod źródłowy i pliki konfiguracyjne, nie tylko obraz. Wykrywa sekrety zakodowane na twardo, niebezpieczne wzorce kodu, problemy z zależnościami.

---

## GitHub Security tab

Po uruchomieniu pipeline'u wyniki SARIF pojawiają się w zakładce **Security → Code scanning alerts**:

| Kategoria | Skaner | Co znajdzie |
|-----------|--------|-------------|
| `trivy-image` | Trivy (CI) | CVE w pakietach Alpine |
| `trivy-weekly` | Trivy (weekly) | CVE + nowe podatności |
| `trivy-fs` | Trivy (fs scan) | CVE w kodzie/zależnościach |
| `checkov-iac` | Checkov | Misconfig w Docker/K8s/Ansible |

---

## Weryfikacja po pierwszym push

1. **Zakładka Actions** — sprawdź czy wszystkie jobs są zielone
2. **Zakładka Security → Code scanning alerts** — wyniki Trivy i Checkov
3. **Zakładka Packages** — obraz `ghcr.io/sul3j/security-project`
4. **Badge w README** — status `passing` lub `failing`

### Uruchomienie weekly scan ręcznie

W zakładce Actions → "Security Scan — Weekly Audit" → "Run workflow" → wybierz branch `main` → "Run workflow".

---

## Podsumowanie

| Mechanizm | Cel |
|-----------|-----|
| CI — lint | Jakość kodu przed buildem |
| CI — build-and-scan | CVE w obrazie, fail na CRITICAL |
| CI — validate-k8s | Poprawność manifestów K8s |
| CI — iac-scan | Misconfiguracje w IaC |
| CD | Automatyczna publikacja obrazu |
| Weekly scan | Nowe CVE w opublikowanym obrazie |
| SARIF upload | Wyniki widoczne w GitHub Security |
| Artifact | Raport do ręcznego przeglądu |
