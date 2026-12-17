FROM prom/alertmanager:latest@sha256:4e3d029e69c7f61dd53a2b31a3dc427a2b81736cffca185c0854075e07969e36

# Copy AlertManager configuration
COPY alertmanager.yml /etc/alertmanager/alertmanager.yml

# Expose AlertManager port
EXPOSE 9093

# Run AlertManager
CMD ["--config.file=/etc/alertmanager/alertmanager.yml", \
     "--storage.path=/alertmanager", \
     "--log.level=debug"]
