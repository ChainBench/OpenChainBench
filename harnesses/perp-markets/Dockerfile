# syntax=docker/dockerfile:1

FROM golang:1.27-alpine@sha256:5f45016684b61f62471a0fb44e9f5db16a4583df2cd2897c8e601123415c124d AS builder

WORKDIR /src
ENV CGO_ENABLED=0

COPY go.mod go.sum ./
RUN go mod download

COPY . .
RUN go build -trimpath -ldflags="-s -w" -o /out/perp-markets ./cmd/perp-markets

FROM alpine:3.25@sha256:deacde40308b959536d03736c06b3d40e090189155a25fe244ec5c606cf9dc2e

# hadolint ignore=DL3018
RUN apk add --no-cache ca-certificates && adduser -D -H -u 10001 perpmarkets \
    && mkdir -p /data/public && chown 10001 /data/public
USER 10001

COPY --from=builder /out/perp-markets /usr/local/bin/perp-markets

EXPOSE 2112
ENTRYPOINT ["/usr/local/bin/perp-markets"]
