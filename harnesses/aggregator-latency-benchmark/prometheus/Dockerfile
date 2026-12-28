FROM prom/prometheus:v2.49.1@sha256:beb5e30ffba08d9ae8a7961b9a2145fc8af6296ff2a4f463df7cd722fcbfc789

USER root

# Pick which prometheus.yml to bake in (prometheus.yml for prod, prometheus.staging.yml for staging).
ARG PROMETHEUS_CONFIG=prometheus.yml

COPY ${PROMETHEUS_CONFIG} /etc/prometheus/prometheus.yml
COPY alert_rules.yml /etc/prometheus/alert_rules.yml

EXPOSE 9090

# --enable-feature=expand-external-labels: lets global.external_labels read ${ENVIRONMENT} from env
CMD ["--config.file=/etc/prometheus/prometheus.yml", "--storage.tsdb.path=/prometheus", "--web.enable-lifecycle", "--web.enable-admin-api", "--enable-feature=expand-external-labels"]
