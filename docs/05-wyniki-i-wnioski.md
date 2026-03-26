# Wyniki i Wnioski

> Ten plik wypełniasz po zakończeniu implementacji i testów. To jest serce Twojej dokumentacji projektowej.

---

## 1. Podsumowanie projektu

### Cel
*[Opisz własnymi słowami co chciałeś osiągnąć]*

### Zakres
*[Co zostało zaimplementowane, co przetestowane]*

### Środowisko testowe
- System operacyjny hosta:
- Wersja Docker:
- Wersja Kubernetes (minikube/kind):
- Narzędzia do testów:

---

## 2. Porównanie: Przed i Po hartowaniu

### Rozmiar obrazu

| Obraz | Rozmiar | Liczba layers |
|-------|---------|---------------|
| ubuntu:latest (baseline) | ~80MB | |
| Dockerfile.bad | | |
| Dockerfile (hartowany) | | |

### Podatności (Trivy)

| Obraz | Critical | High | Medium | Low |
|-------|---------|------|--------|-----|
| Dockerfile.bad | | | | |
| Dockerfile (hartowany) | | | | |

### docker-bench-security

| | Niebezpieczna konfiguracja | Bezpieczna konfiguracja |
|-|---------------------------|------------------------|
| PASS | | |
| WARN | | |
| FAIL | | |

---

## 3. Zaimplementowane zabezpieczenia

### Docker
- [ ] Multi-stage build (minimalizacja obrazu)
- [ ] Alpine/Distroless jako baza
- [ ] Niepriwilegowany użytkownik (UID 1001)
- [ ] Read-only filesystem
- [ ] Zrzucone capabilities
- [ ] `no-new-privileges: true`
- [ ] Limity zasobów (CPU/RAM)
- [ ] Health check
- [ ] Brak sekretów w obrazie
- [ ] Nagłówki bezpieczeństwa HTTP
- [ ] Ukrycie wersji serwera

### Kubernetes
- [ ] Security Context (pod + kontener)
- [ ] `runAsNonRoot: true`
- [ ] `readOnlyRootFilesystem: true`
- [ ] `allowPrivilegeEscalation: false`
- [ ] `automountServiceAccountToken: false`
- [ ] Capabilities zrzucone
- [ ] Network Policy (domyślny deny)
- [ ] RBAC z minimalnym dostępem
- [ ] Resource Quota i Limit Range
- [ ] Pod Security Standards: restricted
- [ ] Proby liveness/readiness

---

## 4. Wyniki testów penetracyjnych

### Podatności znalezione (do naprawy)

| # | Podatność | Narzędzie | Severity | Naprawione |
|---|-----------|-----------|----------|-----------|
| | | | | |

### Podatności zaakceptowane (z uzasadnieniem)

| # | Podatność | Severity | Uzasadnienie |
|---|-----------|----------|-------------|
| | | | |

### Skuteczne zabezpieczenia (ataki zablokowane)

| Atak | Zabezpieczenie | Wynik |
|------|---------------|-------|
| Container escape (privileged) | Brak flagi --privileged | Zablokowany |
| Eskalacja przez Docker socket | Brak montowania socket | Zablokowany |
| Zapis do systemu plików | read_only: true | Zablokowany |
| Ruch między namespace (K8s) | Network Policy | Zablokowany |
| Eskalacja przez SUID | Capabilities zrzucone | Zablokowany |

---

## 5. Co mnie zaskoczyło / czego się nauczyłem

> *Tutaj ważna część — to co rozumiesz będzie widoczne podczas prezentacji*

### Koncepcje, które były nowe
*[Np. "Nie wiedziałem że Docker nie jest pełną wirtualizacją..."]*

### Najtrudniejsze do zaimplementowania
*[Co sprawiło problemy i jak to rozwiązałeś]*

### Co bym zrobił inaczej
*[Gdybyś zaczynał od nowa]*

---

## 6. Architektura końcowa

```
                    Internet
                        │
                   Port 8080
                        │
              ┌─────────▼──────────┐
              │   Docker Host /    │
              │   Kubernetes Node  │
              │                   │
              │  ┌──────────────┐  │
              │  │  Namespace:  │  │
              │  │  webapp-prod │  │
              │  │              │  │
              │  │  Pod: webapp │  │
              │  │  ┌────────┐  │  │
              │  │  │ Nginx  │  │  │
              │  │  │ UID:   │  │  │
              │  │  │  1001  │  │  │
              │  │  │ RO FS  │  │  │
              │  │  └────────┘  │  │
              │  │              │  │
              │  │ Network Policy│  │
              │  │  (deny-all)  │  │
              │  └──────────────┘  │
              └────────────────────┘

Zabezpieczenia:
• Niepriwilegowany użytkownik
• Read-only filesystem
• Brak capabilities
• Izolacja sieciowa
• Resource limits
• Pod Security: restricted
```

---

## 7. Rekomendacje dla środowiska produkcyjnego

Gdyby to był prawdziwy system produkcyjny, dodatkowo warto wdrożyć:

### Wysokie priorytety
1. **TLS/HTTPS** — szyfrowanie ruchu (Let's Encrypt + Cert Manager w K8s)
2. **Secrets management** — HashiCorp Vault lub K8s Sealed Secrets zamiast zmiennych środowiskowych
3. **Image signing** — Cosign/Notary do weryfikacji podpisów obrazów
4. **Runtime security** — Falco do wykrywania anomalii w czasie rzeczywistym

### Średnie priorytety
5. **Vulnerability scanning w CI/CD** — Trivy w pipeline przed deploymentem
6. **Centralne logowanie** — ELK/Loki zamiast logów w kontenerze
7. **mTLS między serwisami** — Istio/Linkerd service mesh
8. **OPA/Gatekeeper** — policy engine dla K8s (blokowanie non-compliant deploymentów)

### Monitoring i Alerting
9. **Prometheus + Grafana** — metryki i dashboardy
10. **Falco** — runtime threat detection
11. **Auditd** — audyt wywołań systemowych

---

## 8. Użyte narzędzia — zestawienie

| Kategoria | Narzędzie | Zastosowanie |
|-----------|-----------|-------------|
| Skanowanie obrazów | Trivy | CVE w obrazach Docker |
| Audyt Dockera | docker-bench-security | CIS Docker Benchmark |
| Audyt K8s | kube-bench | CIS Kubernetes Benchmark |
| Walidacja K8s | Polaris | Best practices manifesty |
| Skaner webowy | Nikto | Podatności HTTP |
| Proxy DAST | OWASP ZAP | Automatyczne testy webowe |
| Skanowanie portów | Nmap | Rekonesans sieciowy |
| Testy bezpieczeństwa | docker exec + ręczne | Container escape tests |

---

## 9. Źródła i literatura

- [CIS Docker Benchmark](https://www.cisecurity.org/benchmark/docker)
- [CIS Kubernetes Benchmark](https://www.cisecurity.org/benchmark/kubernetes)
- [OWASP Top 10](https://owasp.org/Top10/)
- [Kubernetes Security Best Practices](https://kubernetes.io/docs/concepts/security/)
- [Docker Security](https://docs.docker.com/engine/security/)
- [NIST SP 800-190 Application Container Security Guide](https://nvlpubs.nist.gov/nistpubs/SpecialPublications/NIST.SP.800-190.pdf)
- [PTES - Penetration Testing Execution Standard](http://www.pentest-standard.org/)
