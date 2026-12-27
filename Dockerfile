FROM node:22-alpine AS frontend
WORKDIR /build/web
COPY web/package*.json ./
RUN npm ci
COPY web/ ./
COPY server/receipt_issuers.json /build/server/receipt_issuers.json
RUN npm run build

FROM python:3.13-slim AS backend
WORKDIR /app
COPY server/requirements.txt /app/server/requirements.txt
RUN pip install --no-cache-dir -r /app/server/requirements.txt

FROM ghcr.io/yetone/magpie:stable@sha256:693052696c63e4792f5f26e68047c9ac476dce628787225b1492ad1a8d1d94bd
USER root
WORKDIR /app
# Keep Magpie's Node/uv/plugin runtime intact; put the ledger's Python separately.
COPY --from=backend /usr/local /opt/jianzhang-python
# Magpie auto-detects a sibling data/ directory as portable configuration.
# Keep its real executable away from the ledger's /data mount; retain CLI links.
RUN mkdir -p /opt/magpie \
    && mv /magpie /opt/magpie/magpie \
    && ln -s /opt/magpie/magpie /magpie \
    && apt-get update \
    && apt-get install -y --no-install-recommends libsqlite3-0 libexpat1 libbz2-1.0 liblzma5 libffi8 libreadline8t64 \
    && rm -rf /var/lib/apt/lists/* \
    && echo /opt/jianzhang-python/lib > /etc/ld.so.conf.d/jianzhang-python.conf \
    && ldconfig \
    && /opt/jianzhang-python/bin/python3 -c "import sqlite3, ssl, pyexpat, fastapi, uvicorn"
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 DATA_DIR=/data WEB_DIST=/app/web_dist TZ=Asia/Shanghai \
    MAGPIE_INTERNAL_URL=http://127.0.0.1:3425 MAGPIE_WEB_URL=http://127.0.0.1:3430
COPY server/ /app/server/
COPY runtime/ /app/runtime/
COPY --from=frontend /build/web/dist /app/web_dist
# A restricted build context can carry owner-only permissions into the image.
# Only change the application files. The supervisor manages the mounted data.
RUN chmod -R u=rwX,go=rX /app/server /app/web_dist
USER 1000:1000
RUN /opt/jianzhang-python/bin/python3 -c "from server.main import app; from pathlib import Path; Path('/app/web_dist/index.html').read_bytes()"
USER root
EXPOSE 8080
VOLUME ["/data", "/config"]
HEALTHCHECK --interval=30s --timeout=8s --start-period=30s CMD ["/opt/jianzhang-python/bin/python3", "/app/runtime/healthcheck.py"]
ENTRYPOINT ["/opt/jianzhang-python/bin/python3", "/app/runtime/supervisor.py"]
CMD []
