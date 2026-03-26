# Kubernetes: Bezpieczne wdrożenie

## Dlaczego Kubernetes?

Kubernetes (K8s) to de facto standard orkiestracji kontenerów w środowiskach produkcyjnych. Dodaje dodatkową warstwę bezpieczeństwa ponad Dockerem, ale też nowe powierzchnie ataku.

**Co zyskujemy:**
- Automatyczne restarty po awarii
- Skalowanie poziome
- Deklaratywna konfiguracja bezpieczeństwa
- Izolacja sieciowa między serwisami
- Centralne zarządzanie sekretami

**Nowe zagrożenia:**
- API Server — centralny punkt ataku
- etcd — baza danych klastra (niezaszyfrowana = katastrofa)
- Lateral movement między podami
- Misconfigured RBAC

---

## Krok 1: Lokalny klaster Kubernetes

Do celów projektu użyj minikube lub kind:

```bash
# Opcja A: minikube (prostszy)
# Instalacja: https://minikube.sigs.k8s.io/docs/start/
minikube start --driver=docker

# Opcja B: kind (Kubernetes IN Docker)
# Instalacja: https://kind.sigs.k8s.io/
kind create cluster --name security-lab

# Sprawdź czy działa
kubectl cluster-info
kubectl get nodes
```

### Załaduj lokalny obraz do klastra

```bash
# Dla minikube
minikube image load security-project-webapp:latest

# Dla kind
kind load docker-image security-project-webapp:latest --name security-lab
```

---

## Krok 2: Namespace — izolacja logiczna

Namespace to logiczny podział klastra. Dobra praktyka: każda aplikacja w osobnym namespace.

Utwórz `k8s/namespace.yaml`:

```yaml
apiVersion: v1
kind: Namespace
metadata:
  name: webapp-prod
  labels:
    name: webapp-prod
    # Label potrzebny dla Network Policy
    environment: production
```

```bash
kubectl apply -f k8s/namespace.yaml
kubectl get namespaces
```

---

## Krok 3: Deployment z Security Context

Security Context definiuje uprawnienia bezpieczeństwa na poziomie poda i kontenera.

Utwórz `k8s/deployment.yaml`:

```yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: webapp
  namespace: webapp-prod
  labels:
    app: webapp
spec:
  replicas: 2  # dwie instancje dla dostępności
  selector:
    matchLabels:
      app: webapp
  template:
    metadata:
      labels:
        app: webapp
    spec:
      # ============================================
      # POD SECURITY CONTEXT
      # Dotyczy wszystkich kontenerów w podzie
      # ============================================
      securityContext:
        # Uruchamiaj wszystkie kontenery jako GID 1001
        runAsGroup: 1001
        # Uruchamiaj jako UID 1001 (nie root!)
        runAsUser: 1001
        # Zakaz uruchamiania jako root nawet jeśli obraz tego wymaga
        runAsNonRoot: true
        # Wszystkie pliki tworzone z GID grupy (nie procesu)
        fsGroup: 1001
        # Seccomp profile - RuntimeDefault używa domyślnego profilu runtimie
        seccompProfile:
          type: RuntimeDefault

      # Nie montuj tokena ServiceAccount jeśli nie jest potrzebny
      # Token daje dostęp do K8s API!
      automountServiceAccountToken: false

      containers:
      - name: webapp
        image: security-project-webapp:latest
        imagePullPolicy: Never  # używaj lokalnego obrazu (dla dev)
        # imagePullPolicy: Always  # dla produkcji z rejestrem

        ports:
        - containerPort: 8080
          protocol: TCP

        # ============================================
        # CONTAINER SECURITY CONTEXT
        # ============================================
        securityContext:
          # Zakaz eskalacji uprawnień (setuid bity, capabilities)
          allowPrivilegeEscalation: false
          # Read-only filesystem kontenera
          readOnlyRootFilesystem: true
          # Zakaz uruchamiania jako root
          runAsNonRoot: true
          runAsUser: 1001
          # Capabilities - zrzuć wszystkie
          capabilities:
            drop:
              - ALL

        # ============================================
        # ZASOBY - ochrona przed DoS
        # ============================================
        resources:
          requests:
            memory: "32Mi"   # gwarantowane minimum
            cpu: "50m"       # 50 milicores = 5% rdzenia
          limits:
            memory: "128Mi"  # maksimum
            cpu: "200m"      # 200 milicores = 20% rdzenia

        # ============================================
        # VOLUMES - dla read-only FS
        # ============================================
        volumeMounts:
        - name: tmp-volume
          mountPath: /tmp
        - name: nginx-cache
          mountPath: /var/cache/nginx
        - name: nginx-run
          mountPath: /var/run

        # ============================================
        # PROBES - sprawdzanie stanu poda
        # ============================================

        # Liveness: czy kontener żyje? (restart jeśli nie)
        livenessProbe:
          httpGet:
            path: /
            port: 8080
          initialDelaySeconds: 10
          periodSeconds: 30
          timeoutSeconds: 5
          failureThreshold: 3

        # Readiness: czy kontener jest gotowy na ruch? (ruch jeśli tak)
        readinessProbe:
          httpGet:
            path: /
            port: 8080
          initialDelaySeconds: 5
          periodSeconds: 10
          timeoutSeconds: 3
          failureThreshold: 3

      # Wolumeny tymczasowe (emptyDir = w pamięci klastra, nie na dysku)
      volumes:
      - name: tmp-volume
        emptyDir:
          medium: Memory
          sizeLimit: 10Mi
      - name: nginx-cache
        emptyDir:
          medium: Memory
          sizeLimit: 50Mi
      - name: nginx-run
        emptyDir:
          medium: Memory
          sizeLimit: 1Mi
```

```bash
kubectl apply -f k8s/deployment.yaml

# Sprawdź status
kubectl get pods -n webapp-prod
kubectl describe pod -n webapp-prod <nazwa-poda>
```

---

## Krok 4: Service

Utwórz `k8s/service.yaml`:

```yaml
apiVersion: v1
kind: Service
metadata:
  name: webapp-service
  namespace: webapp-prod
spec:
  selector:
    app: webapp
  ports:
  - protocol: TCP
    port: 80          # port Service
    targetPort: 8080  # port kontenera
  type: ClusterIP     # tylko wewnętrzna komunikacja (bezpieczniej niż NodePort)
```

```bash
kubectl apply -f k8s/service.yaml

# Dostęp do serwisu (port-forward do testów)
kubectl port-forward svc/webapp-service 8080:80 -n webapp-prod
# Teraz możesz wejść na http://localhost:8080
```

---

## Krok 5: Network Policy — izolacja sieciowa

Domyślnie wszystkie pody w klastrze mogą się ze sobą komunikować. Network Policy to ogranicza.

Utwórz `k8s/network-policy.yaml`:

```yaml
# ============================================
# POLITYKA DOMYŚLNA: zablokuj wszystko
# ============================================
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: default-deny-all
  namespace: webapp-prod
spec:
  podSelector: {}  # dotyczy wszystkich podów w namespace
  policyTypes:
  - Ingress
  - Egress
---
# ============================================
# ZEZWÓL: ruch HTTP do webapp z zewnątrz
# ============================================
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: allow-webapp-ingress
  namespace: webapp-prod
spec:
  podSelector:
    matchLabels:
      app: webapp
  policyTypes:
  - Ingress
  ingress:
  - ports:
    - protocol: TCP
      port: 8080
---
# ============================================
# ZEZWÓL: ruch wychodzący DNS (potrzebny do działania)
# ============================================
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: allow-dns-egress
  namespace: webapp-prod
spec:
  podSelector:
    matchLabels:
      app: webapp
  policyTypes:
  - Egress
  egress:
  - ports:
    - protocol: UDP
      port: 53   # DNS
    - protocol: TCP
      port: 53
```

```bash
kubectl apply -f k8s/network-policy.yaml

# Sprawdź polityki
kubectl get networkpolicies -n webapp-prod

# Test izolacji - uruchom testowy pod i spróbuj pingować webapp
kubectl run test-pod --image=alpine -n default -it --rm -- sh
# W środku: wget http://webapp-service.webapp-prod (powinno nie działać z innego namespace)
```

---

## Krok 6: RBAC — kontrola dostępu

RBAC (Role-Based Access Control) określa kto może robić co w klastrze.

Utwórz `k8s/rbac.yaml`:

```yaml
# ServiceAccount dla aplikacji
apiVersion: v1
kind: ServiceAccount
metadata:
  name: webapp-sa
  namespace: webapp-prod
automountServiceAccountToken: false
---
# Role - co można robić w namespace webapp-prod
apiVersion: rbac.authorization.k8s.io/v1
kind: Role
metadata:
  name: webapp-reader
  namespace: webapp-prod
rules:
# Aplikacja webowa nie potrzebuje dostępu do K8s API
# Ta rola jest przykładem minimalnych uprawnień dla operatora CI/CD
- apiGroups: [""]
  resources: ["pods"]
  verbs: ["get", "list"]  # tylko odczyt, bez tworzenia/usuwania
---
# RoleBinding - przypisanie roli do ServiceAccount
apiVersion: rbac.authorization.k8s.io/v1
kind: RoleBinding
metadata:
  name: webapp-reader-binding
  namespace: webapp-prod
subjects:
- kind: ServiceAccount
  name: webapp-sa
  namespace: webapp-prod
roleRef:
  kind: Role
  apiRef: webapp-reader
  apiGroup: rbac.authorization.k8s.io
```

### Dlaczego RBAC jest krytyczny?

Przykład ataku bez RBAC:
1. Atakujący uzyskuje RCE w kontenerze
2. Kontener ma domyślny token ServiceAccount z szerokimi uprawnieniami
3. Atakujący używa tokenu do komunikacji z K8s API
4. Tworzy nowy pod z uprawnieniami `cluster-admin`
5. Przejął cały klaster

---

## Krok 7: Pod Security Standards (PSS)

PSS to wbudowany mechanizm K8s definiujący trzy poziomy bezpieczeństwa podów:

| Poziom | Opis |
|--------|------|
| `privileged` | Brak ograniczeń |
| `baseline` | Minimalne ograniczenia (blokuje najbardziej niebezpieczne konfiguracje) |
| `restricted` | Najsurowsze ograniczenia (wymaga non-root, read-only FS, itd.) |

Włącz PSS dla namespace przez label:

```bash
kubectl label namespace webapp-prod \
  pod-security.kubernetes.io/enforce=restricted \
  pod-security.kubernetes.io/audit=restricted \
  pod-security.kubernetes.io/warn=restricted
```

Po ustawieniu `restricted`, K8s odrzuci pody niespełniające wymagań bezpieczeństwa.

```bash
# Test - spróbuj wdrożyć niebezpieczny pod:
kubectl run bad-pod \
  --image=nginx \
  --overrides='{"spec":{"containers":[{"name":"bad","image":"nginx","securityContext":{"privileged":true}}]}}' \
  -n webapp-prod
# Powinno zostać odrzucone!
```

---

## Krok 8: Resource Quota i Limit Range

Chroń klaster przed jednym serwisem zjadającym wszystkie zasoby:

Utwórz `k8s/resource-quota.yaml`:

```yaml
# Quota dla całego namespace
apiVersion: v1
kind: ResourceQuota
metadata:
  name: webapp-quota
  namespace: webapp-prod
spec:
  hard:
    requests.cpu: "500m"
    requests.memory: "256Mi"
    limits.cpu: "1"
    limits.memory: "512Mi"
    pods: "10"           # max 10 podów
    services: "5"
---
# Domyślne limity dla każdego kontenera
apiVersion: v1
kind: LimitRange
metadata:
  name: webapp-limits
  namespace: webapp-prod
spec:
  limits:
  - default:
      memory: "128Mi"
      cpu: "200m"
    defaultRequest:
      memory: "32Mi"
      cpu: "50m"
    type: Container
```

```bash
kubectl apply -f k8s/resource-quota.yaml
kubectl describe resourcequota webapp-quota -n webapp-prod
```

---

## Krok 9: Weryfikacja bezpieczeństwa klastra

### kube-bench — audyt K8s

```bash
# kube-bench sprawdza K8s pod kątem CIS Benchmark
# Dla minikube:
docker run --pid=host -v /etc:/etc:ro -v /var:/var:ro \
  -t aquasec/kube-bench:latest \
  --benchmark cis-1.8

# Lub jako pod w klastrze:
kubectl apply -f https://raw.githubusercontent.com/aquasecurity/kube-bench/main/job.yaml
kubectl logs job.batch/kube-bench
```

### Polaris — walidacja konfiguracji

```bash
# Polaris sprawdza manifesty K8s pod kątem best practices
# Instalacja:
brew install polaris  # lub pobierz binary

# Sprawdzenie lokalne
polaris audit --audit-path k8s/ --format pretty

# Sprawdzenie klastra
polaris audit --format pretty
```

---

## Podsumowanie: Warstwy bezpieczeństwa K8s

```
┌─────────────────────────────────────┐
│  Pod Security Standards (PSS)       │  ← K8s odrzuca złe pody
├─────────────────────────────────────┤
│  RBAC                               │  ← Kto co może robić
├─────────────────────────────────────┤
│  Network Policy                     │  ← Izolacja sieciowa
├─────────────────────────────────────┤
│  Security Context                   │  ← Uprawnienia kontenera
├─────────────────────────────────────┤
│  Resource Quota / Limit Range       │  ← Ochrona zasobów
├─────────────────────────────────────┤
│  Hartowany obraz Docker             │  ← Minimalna powierzchnia
└─────────────────────────────────────┘
```

---

## Twoje notatki

### Stan klastra po wdrożeniu
```bash
# Wklej output z:
kubectl get all -n webapp-prod
kubectl get networkpolicies -n webapp-prod
```

### Wyniki kube-bench / polaris
```
Tutaj wklej wyniki audytu
```

### Co zablokowało PSS restricted?
> *Opisz jakie zmiany musiałeś zrobić żeby pod był zgodny z restricted*

### Pytania do przemyślenia
- Co by się stało gdyby atakujący miał RCE i był w default namespace?
- Dlaczego `automountServiceAccountToken: false` jest ważne?
- Jakie byłyby konsekwencje braku Network Policy?

---

**Następny krok →** [04-testy-penetracyjne.md](04-testy-penetracyjne.md)
