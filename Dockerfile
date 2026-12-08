# Farscape as a container: builds the site (scripts/build-hosted.sh) and serves it with
# scripts/serve-hosted.py, for a reverse proxy that gives visitors HTTPS. See INSTALL.md.
#   docker compose up -d --build

# ---- Build: the companion service in WebAssembly, and the page
FROM rust:1-bookworm AS build
RUN apt-get update && apt-get install -y --no-install-recommends python3 && rm -rf /var/lib/apt/lists/* \
 && rustup target add wasm32-unknown-unknown
WORKDIR /src
COPY . .
RUN --mount=type=cache,target=/usr/local/cargo/registry \
    --mount=type=cache,target=/src/hosted/target \
    scripts/build-hosted.sh

# ---- Run: static files and a small Python file server, as an unprivileged user
FROM python:3.13-alpine
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
COPY --from=build /src/dist/hosted /srv/farscape
COPY scripts/serve-hosted.py /usr/local/bin/serve-hosted.py
USER 65534:65534
EXPOSE 8877
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s \
  CMD wget -q -O /dev/null http://127.0.0.1:8877/ || exit 1
CMD ["python3", "/usr/local/bin/serve-hosted.py", "--dir", "/srv/farscape", "--bind", "0.0.0.0:8877"]
