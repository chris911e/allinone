# One image: the FastAPI server also serves the page. Folder layout as in the repo, because the server
# finds the page relative to its own files (TOOL in config.py).

# The result is the same for every platform, so build it only once.
FROM --platform=$BUILDPLATFORM node:24-bookworm-slim AS page
WORKDIR /app
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci
COPY tsconfig.json ./
COPY src ./src
RUN npm run build


FROM python:3.14-slim-bookworm AS server
COPY --from=ghcr.io/astral-sh/uv:0.12.23 /uv /usr/local/bin/uv
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy UV_PYTHON_DOWNLOADS=never
WORKDIR /app/server
COPY server/pyproject.toml server/uv.lock ./
RUN --mount=type=cache,target=/root/.cache/uv uv sync --locked --no-dev --no-install-project
COPY server/src ./src
RUN --mount=type=cache,target=/root/.cache/uv uv sync --locked --no-dev


FROM python:3.14-slim-bookworm
# TZ: "today" and the streak follow the local day.
ENV PATH="/app/server/.venv/bin:$PATH" \
    PYTHONUNBUFFERED=1 \
    TZ=Europe/Zurich \
    BIND=0.0.0.0 \
    PORT=3000 \
    ADS_DB=/data/ads.db
RUN useradd --no-create-home --uid 1000 app && install -d -o app -g app /data
WORKDIR /app
COPY index.html ./
COPY styles ./styles
COPY fonts ./fonts
COPY icons ./icons
COPY --from=page /app/dist ./dist
COPY --from=server /app/server ./server

USER app
VOLUME /data
EXPOSE 3000
CMD ["ads-trainer"]
