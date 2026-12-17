# syntax=docker/dockerfile:1

FROM golang:1.24-alpine@sha256:8bee1901f1e530bfb4a7850aa7a479d17ae3a18beb6e09064ed54cfd245b7191 AS builder

WORKDIR /src

# -mod=mod lets the build materialize go.sum on first build if it is absent.
ENV CGO_ENABLED=0

COPY go.mod ./
RUN go mod download

COPY . .
RUN go build -trimpath -ldflags="-s -w" -o /out/perp-liq-rate ./cmd/script

FROM alpine:3.20@sha256:d9e853e87e55526f6b2917df91a2115c36dd7c696a35be12163d44e6e2a4b6bc

RUN apk add --no-cache ca-certificates && adduser -D -H perpliq
USER perpliq

COPY --from=builder /out/perp-liq-rate /usr/local/bin/perp-liq-rate

EXPOSE 2112
ENTRYPOINT ["/usr/local/bin/perp-liq-rate"]
