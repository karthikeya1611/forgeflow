# ForgeFlow Full-Stack (Frontend + Express Backend + Python ML + Semgrep) Production Container
# Multi-runtime image: Node.js 20 LTS + Python 3.12 + scikit-learn/Tree-sitter + Semgrep CLI

FROM node:20-bookworm-slim AS node_runtime

# 0. Build React/Vite production frontend (defaults to same-origin /api)
FROM node_runtime AS client_builder
WORKDIR /app/client
COPY client/package.json client/package-lock.json ./
RUN npm ci
COPY client/index.html client/vite.config.js ./
COPY client/public ./public
COPY client/src ./src
RUN npm run build

FROM python:3.12-slim-bookworm

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PYTHONUTF8=1 \
    PYTHONIOENCODING=utf-8 \
    NODE_ENV=production \
    PORT=5000 \
    SEMGREP_SEND_METRICS=off \
    ML_PYTHON_BIN=/app/ml/.venv/bin/python \
    SEMGREP_BIN=/app/ml/.venv/bin/semgrep \
    PATH="/app/ml/.venv/bin:/usr/local/bin:${PATH}"

# Install minimal runtime OS packages required by Node/Python wheels, healthcheck, and Semgrep
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    curl \
    git \
    libgomp1 \
    && rm -rf /var/lib/apt/lists/*

# Copy Node.js 20 LTS + npm binaries from official Node image
COPY --from=node_runtime /usr/local/bin/node /usr/local/bin/node
COPY --from=node_runtime /usr/local/lib/node_modules /usr/local/lib/node_modules
RUN ln -sf /usr/local/lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm \
    && ln -sf /usr/local/lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx \
    && node --version \
    && python3 --version

WORKDIR /app

# 1. Install Python ML dependencies (v1.2.0 + Tree-sitter C/C++) and Semgrep CLI into /app/ml/.venv
COPY ml/requirements.txt /app/ml/requirements.txt
RUN python3 -m venv /app/ml/.venv \
    && /app/ml/.venv/bin/pip install --no-cache-dir --upgrade pip \
    && /app/ml/.venv/bin/pip install --no-cache-dir -r /app/ml/requirements.txt semgrep

# 2. Install Node.js production dependencies for Express backend
COPY server/package.json server/package-lock.json /app/server/
WORKDIR /app/server
RUN npm ci --omit=dev

# 3. Copy built frontend bundle, backend source, and production ML inference scripts + v1.2.0 artifacts
COPY --from=client_builder /app/client/dist /app/client/dist
COPY server/src /app/server/src
COPY ml/src /app/ml/src
COPY ml/artifacts/code_risk_pipeline.joblib /app/ml/artifacts/code_risk_pipeline.joblib
COPY ml/artifacts/model_metadata.json /app/ml/artifacts/model_metadata.json

# 4. Prepare writable upload/temp storage directories (compatible with non-root container UIDs)
RUN mkdir -p /app/server/storage/uploads /app/server/tmp/uploads \
    && chmod -R a+rwX /app/server/storage /app/server/tmp

# Pre-warm Semgrep/Python paths cleanly without network telemetry
RUN /app/ml/.venv/bin/semgrep --version

EXPOSE 5000

HEALTHCHECK --interval=30s --timeout=10s --start-period=20s --retries=3 \
  CMD curl -fsS "http://127.0.0.1:${PORT:-5000}/api/health" || exit 1

CMD ["npm", "start"]
