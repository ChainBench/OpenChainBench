# syntax=docker/dockerfile:1

FROM golang:1.24-alpine AS builder

WORKDIR /src
ENV CGO_ENABLED=0

COPY go.mod go.sum ./
RUN go mod download

COPY . .
RUN go build -trimpath -ldflags="-s -w" -o /out/perp-markets ./cmd/perp-markets

FROM alpine:3.20

# hadolint ignore=DL3018
RUN apk add --no-cache ca-certificates && adduser -D -H -u 10001 perpmarkets \
    && mkdir -p /data/public && chown 10001 /data/public
USER 10001

COPY --from=builder /out/perp-markets /usr/local/bin/perp-markets

EXPOSE 2112
ENTRYPOINT ["/usr/local/bin/perp-markets"]
