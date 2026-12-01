# Copias de seguridad automáticas (servicio `backup`). Misma versión de Postgres que la base + openssl para cifrar.
FROM postgres:16-alpine
RUN apk add --no-cache openssl
COPY backup.sh /usr/local/bin/backup.sh
RUN chmod 755 /usr/local/bin/backup.sh
ENTRYPOINT ["/usr/local/bin/backup.sh"]
CMD ["daemon"]
