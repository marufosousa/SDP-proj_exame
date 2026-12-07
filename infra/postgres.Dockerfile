FROM postgres:16-alpine
COPY infra/postgres-entrypoint.sh /usr/local/bin/gss-entrypoint.sh
RUN chmod +x /usr/local/bin/gss-entrypoint.sh
ENTRYPOINT ["/usr/local/bin/gss-entrypoint.sh"]
CMD ["postgres"]
