# Build stage
FROM golang:1.24-alpine AS builder

WORKDIR /app

# Install dependencies
RUN unset HTTP_PROXY HTTPS_PROXY http_proxy https_proxy && apk add --no-cache git

# Copy go mod files
COPY go.mod go.sum ./
RUN unset HTTP_PROXY HTTPS_PROXY http_proxy https_proxy && go mod download

# Copy source code
COPY . .

# Build the binary
RUN CGO_ENABLED=0 GOOS=linux go build -o /app/monitor ./cmd/script

# Runtime stage
FROM debian:bookworm-slim

WORKDIR /app

COPY --from=builder /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt

# Copy binary from builder
COPY --from=builder /app/monitor /app/monitor

# Expose metrics port
EXPOSE 2112

# Run the monitor
CMD ["/app/monitor"]
