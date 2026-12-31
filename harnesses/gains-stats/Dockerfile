# syntax=docker/dockerfile:1

FROM golang:1.27-alpine AS builder

WORKDIR /src
ENV CGO_ENABLED=0

COPY go.mod go.sum ./
RUN go mod download

COPY . .
RUN go build -trimpath -ldflags="-s -w" -o /out/gains-stats ./cmd/gains-stats

FROM alpine:3.25

# hadolint ignore=DL3018
RUN apk add --no-cache ca-certificates && adduser -D -H -u 10001 gainsstats \
    && mkdir -p /data/public /data/state && chown 10001 /data/public /data/state
USER 10001

COPY --from=builder /out/gains-stats /usr/local/bin/gains-stats

EXPOSE 2112
ENTRYPOINT ["/usr/local/bin/gains-stats"]
