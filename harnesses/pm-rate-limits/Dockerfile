FROM golang:1.24-alpine AS builder

WORKDIR /app
RUN unset HTTP_PROXY HTTPS_PROXY http_proxy https_proxy && apk add --no-cache git

COPY go.mod go.sum ./
RUN unset HTTP_PROXY HTTPS_PROXY http_proxy https_proxy && go mod download

COPY . .

RUN CGO_ENABLED=0 GOOS=linux go build -o /app/monitor ./cmd/script

FROM debian:bookworm-slim

WORKDIR /app
COPY --from=builder /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt

COPY --from=builder /app/monitor /app/monitor

EXPOSE 2112

CMD ["/app/monitor"]
