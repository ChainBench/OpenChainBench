FROM golang:1.24-alpine AS builder

WORKDIR /app

COPY go.mod go.sum ./
RUN go mod download
COPY cmd ./cmd
RUN CGO_ENABLED=0 GOOS=linux go build -mod=readonly -o /app/harness ./cmd/script

FROM debian:bookworm-slim
WORKDIR /app
# hadolint ignore=DL3008
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/* \
    && useradd --system --uid 10001 --no-create-home harness
COPY --from=builder /app/harness /app/harness
USER 10001
EXPOSE 2112
CMD ["/app/harness"]
