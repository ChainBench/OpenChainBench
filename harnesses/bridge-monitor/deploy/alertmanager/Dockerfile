FROM prom/alertmanager:latest@sha256:4e3d029e69c7f61dd53a2b31a3dc427a2b81736cffca185c0854075e07969e36

USER root

# Newer prom/alertmanager images are busybox-based (no apk). We use plain sed in
# entrypoint.sh to substitute SLACK_WEBHOOK_URL — no envsubst dependency needed.

COPY alertmanager.yml.tmpl /etc/alertmanager/alertmanager.yml.tmpl
COPY templates.tmpl        /etc/alertmanager/templates.tmpl
COPY entrypoint.sh         /entrypoint.sh
RUN chmod +x /entrypoint.sh

EXPOSE 9093

ENTRYPOINT ["/entrypoint.sh"]
